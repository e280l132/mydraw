import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMMANDS, DEFAULT_UI_STATE, NO_SELECTION, command, commandFor, isChecked, needMet, normalizeUiState, titleCase, toAccelerator, toggledSetting } from "../shared/commands";
import { MENU_BAR, menuCommandIds, missingMenuCommands } from "../shared/menuTree";
import { HELP_GROUPS, helpTopics } from "../shared/helpTopics";
import { SHORTCUTS, type ShortcutId } from "../shared/shortcuts";
import { DEFAULT_SETTINGS, mergeSettings } from "../shared/settings";
import { changelogFor, parseChangelog, splitItem } from "../shared/changelog";

describe("command registry", () => {
  it("has unique ids and titles", () => {
    const ids = COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const titles = COMMANDS.map((c) => c.title);
    const dup = titles.filter((t, i) => titles.indexOf(t) !== i);
    expect(dup).toEqual([]);
  });

  it("follows the naming rules", () => {
    for (const c of COMMANDS) {
      expect(c.title, c.id).not.toMatch(/\(on \/ off\)|show \/ hide|turn (on|off)|Recognise/i);
      expect(c.title[0], c.id).toBe(c.title[0].toUpperCase());
      expect(c.description.length, `${c.id} needs a description`).toBeGreaterThan(10);
      expect(c.description.endsWith("."), `${c.id} description ends with a full stop`).toBe(true);
    }
  });

  it("gives every shortcut a command (except keys that aren't one command)", () => {
    const notCommands = new Set<ShortcutId>(["switchTab", "palette", "align", "quickAdd", "quickAddCopy", "quickNext"]);
    for (const id of Object.keys(SHORTCUTS) as ShortcutId[]) {
      if (notCommands.has(id)) continue;
      expect(COMMANDS.some((c) => c.shortcut === id), `shortcut ${id} has no command`).toBe(true);
    }
  });

  it("finds commands by id and by what they run", () => {
    expect(command("arrange.tidy").command).toEqual({ type: "tidyLayout" });
    expect(() => command("nope")).toThrow();
    expect(commandFor({ type: "trace" })?.id).toBe("trace.dependencies");
  });

  it("checks needs against the selection", () => {
    expect(needMet(undefined, NO_SELECTION)).toBe(true);
    expect(needMet("selection", NO_SELECTION)).toBe(false);
    expect(needMet("pair", { ...NO_SELECTION, count: 2, nodes: 2 })).toBe(true);
    expect(needMet("zone", { ...NO_SELECTION, count: 1, zone: true })).toBe(true);
    expect(needMet("three", { ...NO_SELECTION, count: 2 })).toBe(false);
  });

  it("reads check marks from settings and the page", () => {
    expect(isChecked("autosave", DEFAULT_SETTINGS, DEFAULT_UI_STATE)).toBe(true);
    expect(isChecked("theme:system", DEFAULT_SETTINGS, DEFAULT_UI_STATE)).toBe(true);
    expect(isChecked("model:sonnet", DEFAULT_SETTINGS, DEFAULT_UI_STATE)).toBe(true);
    expect(isChecked("panel:pages", DEFAULT_SETTINGS, { ...DEFAULT_UI_STATE, checks: { "panel:pages": true } })).toBe(true);
    expect(toggledSetting("tips", DEFAULT_SETTINGS)).toEqual({ help: { ...DEFAULT_SETTINGS.help, tips: false } });
  });

  it("keeps only known, well-typed UI state from the page", () => {
    const s = normalizeUiState({ selection: { count: 3.7, zone: "yes", lane: true, evil: 1 }, checks: { "panel:pages": true, autosave: true, "x": true } });
    expect(s.selection.count).toBe(3);
    expect(s.selection.zone).toBe(false);
    expect(s.selection.lane).toBe(true);
    expect("evil" in s.selection).toBe(false);
    expect(s.checks).toEqual({ "panel:pages": true });
    expect(normalizeUiState(null)).toEqual(DEFAULT_UI_STATE);
  });
});

describe("menu tree", () => {
  it("refers only to registered commands", () => {
    expect(missingMenuCommands()).toEqual([]);
  });

  it("has the menus in order", () => {
    expect(MENU_BAR.map((m) => m.label)).toEqual(["File", "Edit", "Insert", "Format", "Arrange", "Diagram", "View", "Claude", "Help"]);
  });

  it("keeps menus short: at most 18 rows at any level", () => {
    const check = (label: string, nodes: readonly (typeof MENU_BAR)[number]["items"][number][]) => {
      expect(nodes.length, `${label} has ${nodes.length} rows`).toBeLessThanOrEqual(18);
      for (const n of nodes) if ("submenu" in n) check(`${label} ▸ ${n.submenu}`, n.items);
    };
    for (const m of MENU_BAR) check(m.label, m.items);
  });

  it("offers most commands somewhere in the menus", () => {
    const inMenus = new Set(menuCommandIds());
    // Palette-only on purpose: families with their own rows, tabs and templates. Zone, lane and table
    // commands act on the selected object: right-click and the palette's "For this selection" have them.
    const paletteOnly = (id: string) => /^(zone\.|lane\.|table\.|template\.|insert\.swimlanes\d|zone\.(draw|around)$|file\.(next|prev)Tab|view\.(arrangePanel|resetPanel)|settings\.|help\.checkUpdates|data\.)/.test(id);
    const missing = COMMANDS.filter((c) => !inMenus.has(c.id) && !paletteOnly(c.id)).map((c) => c.id);
    expect(missing).toEqual([]);
  });
});

describe("help topics", () => {
  const topics = helpTopics(true);
  it("has unique ids, a known group and runnable commands", () => {
    const ids = topics.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of topics) {
      expect(HELP_GROUPS).toContain(t.group);
      for (const id of t.commands ?? []) expect(() => command(id), `${t.id} → ${id}`).not.toThrow();
    }
  });

  it("covers every command's help id", () => {
    const ids = new Set(topics.map((t) => t.id));
    for (const c of COMMANDS) if (c.help) expect(ids.has(c.help), `${c.id} → help ${c.help}`).toBe(true);
  });
});

describe("menu bar text", () => {
  it("title-cases like the macOS menus", () => {
    expect(titleCase("Fit zone to contents")).toBe("Fit Zone to Contents");
    expect(titleCase("Copy as PNG")).toBe("Copy as PNG");
    expect(titleCase("Lay out as")).toBe("Lay Out As");
    expect(titleCase("Command line & Claude Code…")).toBe("Command Line & Claude Code…");
    expect(titleCase("Re-layout")).toBe("Re-layout");
  });

  it("turns shortcuts into Electron accelerators", () => {
    expect(toAccelerator("⇧⌥⌘P")).toBe("Shift+Alt+CmdOrCtrl+P");
    expect(toAccelerator("⌥⌘↵")).toBe("Alt+CmdOrCtrl+Enter");
    expect(toAccelerator("⌘'")).toBe("CmdOrCtrl+'");
    expect(toAccelerator("F1")).toBe("F1");
    expect(toAccelerator("⌘1–9")).toBeUndefined();
    expect(toAccelerator("⇧⌘←/→/↑/↓")).toBeUndefined();
  });
});

describe("help settings", () => {
  it("defaults to tips on and no tour yet, and keeps only valid values", () => {
    expect(DEFAULT_SETTINGS.help).toEqual({ tips: true, tourDone: false, seenTips: [], lastVersion: null });
    const s = mergeSettings(DEFAULT_SETTINGS, { help: { tips: false, tourDone: true, seenTips: ["quick-connect", "BAD ID", 3, "quick-connect"], lastVersion: "0.8.0" } });
    expect(s.help).toEqual({ tips: false, tourDone: true, seenTips: ["quick-connect"], lastVersion: "0.8.0" });
  });
});

describe("changelog", () => {
  const md = "# Changelog\n\nintro\n\n## 0.7\n\n- Master page: a title block\n  on every page.\n- Fix: a bug\n\n## 0.5.1\n\n- Fix: fonts\n";
  it("reads sections and items", () => {
    expect(parseChangelog(md)).toEqual([
      { version: "0.7", items: ["Master page: a title block on every page.", "Fix: a bug"] },
      { version: "0.5.1", items: ["Fix: fonts"] },
    ]);
  });
  it("finds the section for an app version", () => {
    expect(changelogFor(md, "0.7.0")?.version).toBe("0.7");
    expect(changelogFor(md, "v0.5.1")?.version).toBe("0.5.1");
    expect(changelogFor(md, "0.9.0")).toBeUndefined();
  });
  it("splits a lead title", () => {
    expect(splitItem("Master page: a title block")).toEqual({ title: "Master page", text: "a title block" });
    expect(splitItem("Shorter right-click menu without a lead")).toEqual({ text: "Shorter right-click menu without a lead" });
  });
  it("has a section for the current version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(changelogFor(readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8"), pkg.version)).toBeDefined();
  });
});

describe("tips", () => {
  it("picks the most specific unseen tip for the selection", async () => {
    const { pickTip, TIPS } = await import("../shared/tips");
    expect(new Set(TIPS.map((t) => t.id)).size).toBe(TIPS.length);
    for (const t of TIPS) expect(t.id).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(pickTip(NO_SELECTION, [])).toBeNull();
    expect(pickTip({ ...NO_SELECTION, count: 1, zone: true }, [])?.id).toBe("zone");
    expect(pickTip({ ...NO_SELECTION, count: 1, zone: true }, ["zone"])).toBeNull();
    expect(pickTip({ ...NO_SELECTION, count: 2, nodes: 2 }, [])?.id).toBe("pair");
    expect(pickTip({ ...NO_SELECTION, count: 4, nodes: 4 }, [])?.id).toBe("many");
  });
});

describe("help for Ask Claude", () => {
  it("finds topics for how-to questions only", async () => {
    const { helpForQuestion, isHowToQuestion } = await import("../shared/helpTopics");
    expect(isHowToQuestion("How do I add a swimlane?")).toBe(true);
    expect(isHowToQuestion("add a load balancer in front of the web tier")).toBe(false);
    expect(helpForQuestion("How do I add swimlanes?")).toMatch(/## Swimlanes/);
    expect(helpForQuestion("how do i")).toBe("");
  });
});
