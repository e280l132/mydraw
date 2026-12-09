import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatShortcut, SHORTCUTS, sc } from "../shared/shortcuts";

describe("formatShortcut", () => {
  it("keeps the Mac symbols on a Mac", () => {
    expect(formatShortcut("⌥⌘P", true)).toBe("⌥⌘P");
    expect(sc("export", true)).toBe("⇧⌘E");
  });

  it("writes Ctrl+Alt+Shift names elsewhere, in a fixed order", () => {
    expect(formatShortcut("⌘N", false)).toBe("Ctrl+N");
    expect(formatShortcut("⌥⌘P", false)).toBe("Ctrl+Alt+P");
    expect(formatShortcut("⇧⌘S", false)).toBe("Ctrl+Shift+S");
    expect(formatShortcut("⌥⌘↵", false)).toBe("Ctrl+Alt+Enter");
    expect(formatShortcut("⌘'", false)).toBe("Ctrl+'");
    expect(formatShortcut("⌘1–9", false)).toBe("Ctrl+1–9");
  });

  it("leaves text without modifier symbols alone", () => {
    expect(formatShortcut("F7", false)).toBe("F7");
  });

  it("has no two actions on the same keys", () => {
    const keys = Object.values(SHORTCUTS);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("README shortcut table", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const table = readme.split("## Keyboard shortcuts")[1]?.split("\n## ")[0] ?? "";
  // The keys in the first column of each row ("⇧⌘P, or ⌘K with nothing selected" -> ⇧⌘P, ⌘K).
  const keyColumn = table
    .split("\n")
    .filter((l) => l.startsWith("| ") && !l.startsWith("| Keys") && !l.startsWith("|---"))
    .flatMap((l) => l.split("|")[1].match(/[⌃⌥⇧⌘]+(?:,|[^\s,()]+)|F\d+|⇥/g) ?? []);
  // Not in SHORTCUTS: Excalidraw's own keys (find), and the reverse of Tab.
  const notOurs = new Set(["⌘F", "⇧Tab"]);

  it("lists the same keys as SHORTCUTS", () => {
    // Not in the README table: shown by the menu or Excalidraw, listed elsewhere in the README.
    const skip = new Set(["newDrawing", "openFile", "save", "saveAs", "closeTab", "switchTab", "palette", "quickSaveStencil", "align"]);
    for (const [id, keys] of Object.entries(SHORTCUTS)) {
      if (skip.has(id)) continue;
      expect(keyColumn, `README table is missing ${id} (${keys}) in its Keys column`).toContain(keys);
    }
  });

  it("has no keys that SHORTCUTS no longer has", () => {
    const ours = new Set<string>([...Object.values(SHORTCUTS), "⌘K"]);
    for (const k of keyColumn) {
      if (notOurs.has(k)) continue;
      expect(ours.has(k), `README table lists ${k}, which is not in shared/shortcuts.ts`).toBe(true);
    }
  });
});

describe("AltGr off the Mac", () => {
  const ev = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({ ctrlKey: true, altKey: true, metaKey: false, key, ...mods });
  it("treats AltGr characters as typing, Ctrl+Alt letters as shortcuts", async () => {
    const { typesCharacter } = await import("../shared/shortcuts");
    expect(typesCharacter(ev("€"), false)).toBe(true); // German AltGr+E
    expect(typesCharacter(ev("ł"), false)).toBe(true); // Polish AltGr+L
    expect(typesCharacter(ev("@"), false)).toBe(true); // German AltGr+Q
    expect(typesCharacter(ev("{"), false)).toBe(true);
    expect(typesCharacter(ev("e"), false)).toBe(false); // US Ctrl+Alt+E
    expect(typesCharacter(ev("P"), false)).toBe(false);
    expect(typesCharacter(ev("Enter"), false)).toBe(false);
    expect(typesCharacter(ev("€", { altKey: false }), false)).toBe(false);
    expect(typesCharacter(ev("€"), true)).toBe(false); // the Mac has no AltGr
  });
  it("keeps Ctrl+Alt accelerators out of the Windows menu", async () => {
    const { menuMayRegister } = await import("../shared/shortcuts");
    expect(menuMayRegister("Alt+CmdOrCtrl+S", false)).toBe(false);
    expect(menuMayRegister("CmdOrCtrl+S", false)).toBe(true);
    expect(menuMayRegister("Shift+CmdOrCtrl+Y", false)).toBe(true);
    expect(menuMayRegister("Alt+CmdOrCtrl+S", true)).toBe(true);
  });
});

describe("shortcutMatches", () => {
  const ev = (code: string, mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) => ({ code, metaKey: !!mods.meta, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift });
  it("matches by physical key with exact ⌥ / ⇧ and ⌘ = Command or Ctrl", async () => {
    const { shortcutMatches, SHORTCUTS } = await import("../shared/shortcuts");
    expect(shortcutMatches(ev("KeyP", { meta: true, alt: true, shift: true }), SHORTCUTS.pin)).toBe(true);
    expect(shortcutMatches(ev("KeyP", { ctrl: true, alt: true, shift: true }), SHORTCUTS.pin)).toBe(true);
    expect(shortcutMatches(ev("KeyP", { meta: true, alt: true }), SHORTCUTS.pin)).toBe(false);
    expect(shortcutMatches(ev("KeyP", { meta: true, alt: true }), SHORTCUTS.pages)).toBe(true);
    expect(shortcutMatches(ev("Quote", { meta: true }), SHORTCUTS.grid)).toBe(true);
    expect(shortcutMatches(ev("Enter", { meta: true, alt: true }), SHORTCUTS.present)).toBe(true);
    expect(shortcutMatches(ev("KeyJ", { alt: true }), SHORTCUTS.askClaude)).toBe(false);
    expect(shortcutMatches(ev("Digit1", { meta: true }), SHORTCUTS.switchTab)).toBe(false);
  });
});
