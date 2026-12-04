// Builds the list of things the command palette can run, from the current app state.
import { HIGHLIGHT_LABELS, HIGHLIGHTS } from "../../shared/askClaude";
import { COMMANDS } from "../../shared/commands";
import { helpTopics } from "../../shared/helpTopics";
import { EXTRA_FILLS } from "../../shared/fills";
import { DASH_IDS, DASH_STYLES } from "../../shared/dash";
import { GRADIENT_PRESET_IDS, GRADIENT_PRESETS } from "../../shared/gradient";
import { applyFill } from "./StyleMore";
import { applyDash } from "./dashOps";
import { applyGradient, gradientTargets } from "./gradientOps";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { MY_TEMPLATES, type LibraryIndex, type LibraryItem } from "../../shared/library";
import type { MenuCommand, Settings } from "../../shared/types";
import { sc } from "../../shared/shortcuts";
import type { PaletteItem } from "./CommandPalette";
import { FORMAT_LABEL } from "./ExportDialog";
import { EXPORT_FORMATS, listFrames, type ExportFormat } from "./exportImage";
import { allPresets, allThemes } from "./styleStore";
import { applyPresetTo, applyThemeTo, selectedIds } from "./uiActions";
import { applyShadow, shadowTargets, type ShadowChange } from "./shadowOps";
import { applyJump, jumpTargets } from "./jumpOps";
import { applyFlow, flowTargets } from "./flowOps";
import { FLOW_SPEEDS, FLOW_STYLES, FLOW_STYLE_LABEL, resolveFlowInput } from "../../shared/flow";
import { JUMP_SIZE_DEFAULT } from "../../shared/lineJumps";
import { ICON_STYLE_PRESET_IDS, ICON_STYLE_PRESETS, ICON_STYLE_SETTINGS, lookOfSetting, newSketchSeed, presetSketch, type CaptionFontMode, type IconSketch, type IconStylePreset } from "../../shared/iconSketch";
import { iconSketchOf, isSketchableIcon, restyleIcons, type IconPatchFor } from "./library/iconColor";
import { restyleCaptions } from "./library/captionFont";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { DEFAULT_SHADOW, SHADOW_PRESET_IDS, SHADOW_PRESETS, shadowAmount, withAmount } from "../../shared/shadow";

export interface PaletteContext {
  api: ExcalidrawImperativeAPI | undefined;
  settings: Settings | null;
  tabs: ReadonlyArray<{ id: string; title: string }>;
  activeId: string;
  library: LibraryIndex | null;
  command(cmd: MenuCommand): void;
  exportAs(format: ExportFormat): void;
  insertItem(item: LibraryItem): void;
  setActive(id: string): void;
  toast(text: string, error?: boolean): void;
  onSettings(patch: Partial<Settings>): void;
  linkSelection(): void;
  clearLinks(): void;
  toggleArrangePanel(): void;
}

/** Most elements offered as "Go to" entries (a big drawing would flood the list). */
const MAX_JUMP = 400;

export function buildPaletteItems(c: PaletteContext): PaletteItem[] {
  const items: PaletteItem[] = [];
  const add = (category: string, title: string, run: () => void | Promise<void>, extra: Partial<PaletteItem> = {}) =>
    items.push({ id: `${category}:${title}:${items.length}`, category, title, run, ...extra });

  // ----- every registered command (shared/commands.ts): one name, a description and its shortcut -----
  for (const d of COMMANDS) {
    if (d.noPalette) continue;
    items.push({
      id: d.id,
      cmdId: d.id,
      category: d.category,
      title: d.title,
      description: d.description,
      run: () => c.command(d.command),
      ...(d.shortcut ? { hint: sc(d.shortcut) } : {}),
      ...(d.keywords ? { keywords: d.keywords } : {}),
      ...(d.needs ? { needs: d.needs } : {}),
    });
  }
  // Help topics: "how do I fold a zone" finds the Zones topic.
  for (const t of helpTopics()) {
    add("Help", `How to: ${t.title}`, () => c.command({ type: "help", topic: t.id }), { keywords: `how do i help guide ${t.keywords ?? ""}`, description: t.summary });
  }
  for (const t of c.tabs) {
    if (t.id !== c.activeId) add("Tabs", `Switch to “${t.title}”`, () => c.setActive(t.id), { keywords: "tab go open" });
  }
  for (const f of EXPORT_FORMATS) add("File", `Export as ${FORMAT_LABEL[f]}…`, () => c.exportAs(f), { keywords: `save ${f}`, description: `Export the drawing as ${FORMAT_LABEL[f]}.` });

  // ----- preferences -----
  const s = c.settings;
  if (s) {
    for (const iconStyle of ICON_STYLE_SETTINGS) {
      const label = iconStyle === "auto" ? "follow drawing style" : iconStyle;
      if (s.iconStyle !== iconStyle) add("Settings", `New icons: ${label}`, () => c.onSettings({ iconStyle }), { keywords: "stencil icon insert sketch rough hand-drawn original" });
    }
    for (const [captionFont, label] of [["match", "match the icon"], ["hand", "handwritten"], ["drawing", "drawing font"]] as const) {
      if (s.captionFont !== captionFont) add("Settings", `New icon names: ${label}`, () => c.onSettings({ captionFont }), { keywords: "caption label font excalifont stencil" });
    }
    for (const h of HIGHLIGHTS) {
      if (s.askClaude.highlight !== h) add("Claude", `Highlight Claude's changes for: ${HIGHLIGHT_LABELS[h].toLowerCase()}`, () => c.onSettings({ askClaude: { ...s.askClaude, highlight: h } }), { keywords: "claude agent ai flash highlight outline activity duration time seconds" });
    }
  }

  // ----- drawing themes and style presets -----
  if (c.api) {
    const api = c.api;
    for (const t of allThemes()) {
      add(
        "Format",
        `Theme: ${t.title}`,
        () => {
          const scoped = selectedIds(api).length > 0;
          const n = applyThemeTo(api, t);
          c.toast(`Applied “${t.title}”${scoped ? " to the selection" : ""} (${n} restyled)`);
        },
        { keywords: `${t.category} ${t.description} style look` },
      );
    }
    for (const p of allPresets()) {
      add(
        "Format",
        `Style: ${p.title}`,
        () => {
          if (!selectedIds(api).length) return c.toast("Select something first, then apply a style preset.", true);
          applyPresetTo(api, p);
        },
        { keywords: `${p.category} ${p.description}` },
      );
    }
    // ----- shadows (the Shadow section of the style panel has the full controls) -----
    const shadowOn = (change: ShadowChange, what: string) => () => {
      const targets = shadowTargets(api, false);
      if (!targets.els.length) return c.toast(`Select shapes, text, lines or icons first, then ${what}.`, true);
      applyShadow(api, targets.els, change);
    };
    for (const id of SHADOW_PRESET_IDS) {
      const p = SHADOW_PRESETS[id];
      add("Format", `Shadow: ${p.label}`, shadowOn(() => ({ ...p.shadow }), "apply a shadow"), { keywords: `drop shadow glow depth ${p.hint}` });
    }
    add("Format", "Remove shadow", shadowOn(() => null, "remove their shadow"), { keywords: "drop shadow none clear" });
    add("Format", "Stronger shadow", shadowOn((cur) => withAmount(cur ?? DEFAULT_SHADOW, shadowAmount(cur ?? DEFAULT_SHADOW) + 10), "make the shadow stronger"), { keywords: "shadow amount more bigger" });
    add("Format", "Weaker shadow", shadowOn((cur) => (cur ? withAmount(cur, shadowAmount(cur) - 10) : null), "make the shadow weaker"), { keywords: "shadow amount less smaller" });
    // ----- line jumps (the Line jumps section of the style panel has the size) -----
    for (const style of ["arc", "gap", "none"] as const) {
      add(
        "Format",
        `Line jumps: ${style === "none" ? "off" : style}`,
        () => {
          const n = jumpTargets(api).length;
          applyJump(api, (cur) => (style === "none" ? null : { style, size: cur?.size ?? JUMP_SIZE_DEFAULT }));
          if (!n) c.toast(style === "none" ? "New arrows won't jump." : `New arrows and lines will ${style === "arc" ? "hop over" : "break at"} the ones below them.`);
        },
        { keywords: "line jump hop crossing crossover bridge arc gap arrows" },
      );
    }
    for (const style of ["arc", "gap", "none"] as const) {
      add(
        "Format",
        `Line jumps at every crossing: ${style === "none" ? "off" : style}`,
        () => c.command({ type: "jumpsEverywhere", style }),
        { keywords: "line jumps everywhere all arrows automatic crossing hop bridge drawing" },
      );
    }
    // ----- flow animation (the Flow animation section of the style panel has the same controls) -----
    add(
      "Format",
      "Animate arrows (flow)",
      () => {
        const els = flowTargets(api);
        if (!els.length) return c.toast("Select the arrows to animate first.");
        // On when any arrow is still: a second run stops them all.
        const anyOff = els.some((e) => !(e.customData as Record<string, unknown> | undefined)?.mydrawFlow);
        applyFlow(api, (cur) => (anyOff ? (cur ?? resolveFlowInput(true)) : null));
      },
      { keywords: "flow animate animation marching ants dashes move arrows data traffic" },
    );
    for (const style of FLOW_STYLES) {
      add(
        "Format",
        `Flow style: ${FLOW_STYLE_LABEL[style]}`,
        () => {
          if (!flowTargets(api).length) return c.toast("Select the arrows to animate first.");
          applyFlow(api, (cur) => resolveFlowInput({ style }, cur));
        },
        { keywords: `flow animate animation arrows style ${style} marching dashes packets pulse comet breathe draw reverse both` },
      );
    }
    for (const speed of FLOW_SPEEDS) {
      add(
        "Format",
        `Flow speed: ${speed}`,
        () => {
          if (!flowTargets(api).length) return c.toast("Select the arrows to animate first.");
          applyFlow(api, (cur) => resolveFlowInput({ speed }, cur));
        },
        { keywords: "flow animate animation arrows speed" },
      );
    }
    // ----- icon style (the Icon style section of the style panel has the full controls) -----
    const iconBase: IconSketch = { ...lookOfSetting(c.settings?.iconSketch), seed: 1 };
    const iconsDo = (patch: IconPatchFor, all: boolean, what: string) => async () => {
      const files = api.getFiles();
      const ids = all ? new Set(api.getSceneElements().filter((e) => isSketchableIcon(e, files)).map((e) => e.id)) : undefined;
      if (all && !ids!.size) return c.toast("This drawing has no icons.", true);
      const files0 = api.getFiles();
      const touched = ids ?? new Set(api.getSceneElements().filter((e) => api.getAppState().selectedElementIds[e.id] && isSketchableIcon(e, files0)).map((e) => e.id));
      const n = await restyleIcons(api, patch, false, ids);
      if (!n) return c.toast(all ? "Nothing to change." : `Select icons first, then ${what}.`, true);
      // Names under the icons follow their look (same undo step).
      if (c.settings?.captionFont === "match") restyleCaptions(api, touched, c.settings);
    };
    const captionsTo = (captionFont: CaptionFontMode) => () => {
      const files = api.getFiles();
      const sel = api.getAppState().selectedElementIds;
      const ids = api.getSceneElements().filter((e) => sel[e.id] && isSketchableIcon(e, files)).map((e) => e.id);
      if (!ids.length) return c.toast("Select icons first, then change the font of their names.", true);
      const n = restyleCaptions(api, ids, { captionFont, captionHandFont: c.settings?.captionHandFont }, CaptureUpdateAction.IMMEDIATELY);
      if (!n) c.toast("Their names already use that font (or they have none).");
    };
    add("Format", "Icon names: handwritten", captionsTo("hand"), { keywords: "caption label font excalifont hand-drawn" });
    add("Format", "Icon names: drawing font", captionsTo("drawing"), { keywords: "caption label font plain normal" });
    add("Format", "Icon names: match the icon", captionsTo("match"), { keywords: "caption label font hand-drawn" });
    const asPreset = (id: IconStylePreset) => (el: ExcalidrawElement) => ({ sketch: presetSketch(id, iconSketchOf(el)?.seed ?? 1) });
    for (const id of ICON_STYLE_PRESET_IDS) {
      const p = ICON_STYLE_PRESETS[id];
      add("Format", `Icons: ${p.label.toLowerCase()} look`, iconsDo(asPreset(id), false, `draw them as ${p.label.toLowerCase()}`), { keywords: `hand-drawn sketch rough stencil icon style ${p.hint}` });
    }
    add("Format", "Icons: original", iconsDo({ sketch: null }, false, "restore them"), { keywords: "crisp clean stencil icon style restore" });
    add("Format", "Icons: redraw sketch", iconsDo((el) => ({ sketch: { ...(iconSketchOf(el) ?? iconBase), seed: newSketchSeed() } }), false, "redraw them"), { keywords: "sketch again shuffle stencil icon" });
    add("Format", "Make all icons hand-drawn", iconsDo((el) => ({ sketch: { ...(iconSketchOf(el) ?? iconBase) } }), true, ""), { keywords: "sketch rough every whole drawing stencil" });
    add("Format", "Make all icons original", iconsDo({ sketch: null }, true, ""), { keywords: "crisp clean every whole drawing stencil restore" });
    // ----- fills, gradients and stroke styles (the Fill / Stroke style "more" popovers) -----
    for (const f of EXTRA_FILLS) {
      add("Format", `Fill: ${f.label}`, () => applyFill(api, f.id), { keywords: `fill pattern ${f.id} ${f.hint}` });
    }
    for (const id of GRADIENT_PRESET_IDS) {
      add("Format", `Gradient: ${GRADIENT_PRESETS[id].label}`, () => {
        const els = gradientTargets(api);
        if (!els.length) return c.toast("Select rectangles, diamonds or ellipses first, then pick a gradient.", true);
        applyGradient(api, els, () => ({ ...GRADIENT_PRESETS[id].gradient }));
      }, { keywords: `gradient fill ${GRADIENT_PRESETS[id].gradient.kind} ${id}` });
    }
    add("Format", "Remove gradient (flat fill)", () => {
      const els = gradientTargets(api);
      if (!els.length) return c.toast("Select shapes with a gradient first.", true);
      applyGradient(api, els, () => null);
    }, { keywords: "gradient flat solid fill" });
    for (const id of DASH_IDS) {
      add("Format", `Stroke: ${DASH_STYLES[id].label}`, () => applyDash(api, id), { keywords: `stroke style line dash dot ${id} ${DASH_STYLES[id].hint}` });
    }
    // ----- jump to an element by its text -----
    const scene = api.getSceneElements();
    const byId = new Map(scene.map((e) => [e.id, e]));
    const seen = new Set<string>();
    for (const t of scene) {
      if (t.type !== "text") continue;
      const target = (t.containerId && byId.get(t.containerId)) || t;
      const label = (t.originalText || t.text).replace(/\s+/g, " ").trim();
      if (!label || seen.has(target.id) || seen.size >= MAX_JUMP) continue;
      seen.add(target.id);
      add(
        "Go to",
        `Go to: ${label.length > 60 ? `${label.slice(0, 57)}…` : label}`,
        () => {
          api.updateScene({ appState: { selectedElementIds: { [target.id]: true } } as never, captureUpdate: "NEVER" as never });
          api.scrollToContent(target, { animate: true });
        },
        { keywords: "jump find element select" },
      );
    }
    // ----- frames (pages) -----
    for (const f of listFrames(api)) {
      add(
        "Go to",
        `Go to frame: ${f.name}`,
        () => {
          const el = api.getSceneElements().find((e) => e.id === f.id);
          if (el) api.scrollToContent(el, { fitToContent: true, animate: true });
        },
        { keywords: "page slide" },
      );
    }
  }

  // ----- stencils -----
  for (const item of c.library?.items ?? []) {
    // Your templates sit with the built-in ones ("Template: " in the palette, New from template).
    if (item.collection === MY_TEMPLATES) {
      add("Insert", `Template: ${item.name}`, () => c.insertItem(item), {
        keywords: `my template yours saved starter ${item.tags.join(" ")}`,
        hint: "yours",
        description: "Your template (File → Save as template…). Delete or rename it in the stencils panel, My Templates.",
      });
      continue;
    }
    add(item.collection, `Insert ${item.name}`, () => c.insertItem(item), {
      keywords: `stencil icon ${item.groups.join(" ")} ${item.tags.join(" ")}`,
    });
  }
  return items;
}
