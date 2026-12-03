// Builds the list of things the command palette can run, from the current app state.
import { ASK_MODEL_LABELS, ASK_MODELS, HIGHLIGHT_LABELS, HIGHLIGHTS } from "../../shared/askClaude";
import { SELECT_PICKS } from "../../shared/selectWhere";
import { HAND_ZONE_KINDS } from "../../shared/zoneMembership";
import { LAYOUT_KINDS } from "../../shared/layoutKinds";
import { EXTRA_FILLS } from "../../shared/fills";
import { DASH_IDS, DASH_STYLES } from "../../shared/dash";
import { GRADIENT_PRESET_IDS, GRADIENT_PRESETS } from "../../shared/gradient";
import { applyFill } from "./StyleMore";
import { applyDash } from "./dashOps";
import { applyGradient, gradientTargets } from "./gradientOps";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { TEMPLATES } from "../../shared/templates";
import type { LibraryIndex, LibraryItem } from "../../shared/library";
import type { MenuCommand, Settings } from "../../shared/types";
import { sc } from "../../shared/shortcuts";
import type { PaletteItem } from "./CommandPalette";
import { FORMAT_LABEL } from "./ExportDialog";
import { EXPORT_FORMATS, listFrames, type ExportFormat } from "./exportImage";
import { allPresets, allThemes } from "./styleStore";
import { applyPresetTo, applyThemeTo, selectedIds } from "./uiActions";
import { routeArrowsAround } from "./linkOps";
import { ARRANGE_ACTIONS, runArrange } from "./arrange";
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
  const cmd = (category: string, title: string, command: MenuCommand, extra: Partial<PaletteItem> = {}) =>
    add(category, title, () => c.command(command), extra);

  // ----- file / app -----
  cmd("File", "New drawing", { type: "new" }, { hint: sc("newDrawing") });
  cmd("File", "Open…", { type: "open" }, { hint: sc("openFile") });
  cmd("File", "Save", { type: "save" }, { hint: sc("save") });
  cmd("File", "Save as…", { type: "saveAs" }, { hint: sc("saveAs") });
  cmd("File", "Close tab", { type: "closeTab" }, { hint: sc("closeTab") });
  cmd("File", "Next tab", { type: "nextTab" });
  cmd("File", "Previous tab", { type: "prevTab" });
  for (const t of c.tabs) {
    if (t.id !== c.activeId) add("Tabs", `Switch to “${t.title}”`, () => c.setActive(t.id), { keywords: "tab go open" });
  }

  cmd("View", "Show / hide pages panel", { type: "togglePages" }, { hint: sc("pages"), keywords: "frames navigator slides" });
  cmd("View", "Show / hide diagram lint", { type: "toggleLint" }, { hint: sc("lint"), keywords: "check problems review overlap unconnected arrows palette colors fix" });
  cmd("Diagram", "Show status dots from status", { type: "addBadge", kind: "dot", key: "status" }, { keywords: "badge indicator status up down health dot data" });
  cmd("Diagram", "Show VLAN badges", { type: "addBadge", kind: "text", key: "vlan" }, { keywords: "badge pill vlan tag data" });
  cmd("Diagram", "Remove data badges", { type: "clearBadges" }, { keywords: "badge remove clear indicator dot" });
  cmd("Diagram", "Refresh imported infrastructure (read the source again)", { type: "refreshInfra" }, { keywords: "infrastructure import docker kubernetes proxmox terraform compose portainer refresh reimport update sync" });
  cmd("Diagram", "Data sources… (live CSV / JSON data)", { type: "dataSources" }, { keywords: "live data link csv json url status file watch dashboard properties import refresh" });
  cmd("Diagram", "Conditional formatting… (restyle shapes from their data)", { type: "conditionalFormatting" }, { keywords: "rules status down red colour color data driven view highlight condition badge" });
  cmd("Diagram", "Drawing scale… (e.g. 100 px = 1 m)", { type: "drawingScale" }, { keywords: "scale units metres meters feet floor plan real size measure" });
  cmd("Diagram", "Dimension line", { type: "dimensionLine" }, { keywords: "measure length distance ruler dimension cable floor plan" });
  cmd("Diagram", "Measure selected lines (total length)", { type: "measureLines" }, { keywords: "length distance cable run sum total measure" });
  cmd("View", "Page view (on / off)", { type: "togglePageView" }, { keywords: "paper sheets a4 letter print pdf pages margins" });
  cmd("View", "Rulers (on / off)", { type: "toggleRulers" }, { keywords: "ruler measure guides guide lines units" });
  cmd("View", "Remove all guide lines", { type: "clearGuides" }, { keywords: "guides delete clear rulers" });
  cmd("View", "Diagram as code (on / off)", { type: "toggleCodePane" }, { hint: sc("codePane"), keywords: "code yaml mermaid text editor spec d2 structurizr pane source" });
  cmd("View", "Layers (on / off)", { type: "toggleLayers" }, { hint: sc("layers"), keywords: "layers layer hide show lock tags tag filter visibility physical logical l2 l3 notes" }),
  cmd("View", "Minimap (on / off)", { type: "toggleMinimap" }, { hint: sc("minimap"), keywords: "overview navigator thumbnail map pan zoom whole drawing" });
  cmd("View", "Keep style panel open (on / off)", { type: "togglePinPanel" }, { keywords: "pin unpin colors styles sidebar keep open always show stroke fill panel" });
  cmd("Text", "Bold (selected text and labels)", { type: "toggleBold" }, { hint: sc("bold"), keywords: "font weight strong heavy b" });
  cmd("Text", "Italic (selected text and labels)", { type: "toggleItalic" }, { hint: sc("italic"), keywords: "font slant oblique i" });
  cmd("View", "Show / hide grid", { type: "toggleGrid" }, { hint: sc("grid"), keywords: "layout align lines dots guide snap background" });
  cmd("View", "Grid settings (size, color, strength)…", { type: "gridSettings" }, { keywords: "layout align lines dots spacing color opacity light dark major minor" });
  add("View", "Rearrange panel sections (on / off)", c.toggleArrangePanel, { keywords: "properties sidebar sections drag reorder move layout" });
  add("View", "Reset panel section order", () => {
    c.onSettings({ panelOrder: [] });
    c.toast("Panel sections are back in their default order.");
  }, { keywords: "properties sidebar sections drag reorder arrange layout default" });
  for (const a of ARRANGE_ACTIONS) {
    add("Arrange", a.label, () => {
      if (!runArrange(c.activeId, a.label)) {
        c.toast(a.label.startsWith("Distribute") ? "Select at least 3 shapes or icons to distribute." : "Select at least 2 shapes or icons to align.", true);
      }
    }, { hint: a.keys || undefined, keywords: "align distribute arrange line up space evenly layout" });
  }
  cmd("Arrange", "Tidy (keep the arrangement: line up, even gaps, fix overlaps)", { type: "tidyLayout" }, { keywords: "tidy clean up straighten line up align rows columns overlap neat selection" });
  cmd("Arrange", "Re-layout (fresh automatic layout, only if cleaner)", { type: "relayout" }, { keywords: "auto layout arrange rearrange organize elk layout again selection" });
  for (const p of SELECT_PICKS) cmd("Select", p.label, { type: "selectWhere", pick: p.id }, { keywords: "select by type all every filter find pick choose" });
  cmd("Edit", "Replace selection with…", { type: "replaceShape" }, { keywords: "change shape swap icon convert turn into keep connections arrows" });
  cmd("Style", "Edit style of the selected element (JSON)…", { type: "editStyle" }, { keywords: "raw json style fields stroke fill width opacity font shadow gradient advanced" });
  cmd("Arrange", "Same width as the largest selected shape", { type: "matchSize", dimension: "width" }, { keywords: "make same size match width equal resize" });
  cmd("Arrange", "Same height as the largest selected shape", { type: "matchSize", dimension: "height" }, { keywords: "make same size match height equal resize" });
  cmd("Arrange", "Same size as the largest selected shape", { type: "matchSize", dimension: "both" }, { keywords: "make same size match equal resize dimensions" });
  for (const k of LAYOUT_KINDS) cmd("Arrange", `Layout: ${k.label.toLowerCase()}`, { type: "layoutAs", kind: k.id }, { keywords: `lay out as arrange auto layout re-layout selection ${k.keywords}` });
  cmd("Diagram", "Show IP under label", { type: "labelProperty", key: "ip" }, { keywords: "placeholder %ip% address label template property value data" });
  cmd("Diagram", "Show hostname under label", { type: "labelProperty", key: "hostname" }, { keywords: "placeholder %hostname% host label template property value data" });
  cmd("Diagram", "Trace dependencies (what it reaches / what reaches it)", { type: "trace" }, { hint: sc("trace"), keywords: "trace path upstream downstream depends dependency dependencies impact blast radius reach reaches what breaks highlight dim" });
  cmd("Diagram", "Trace path between the two selected nodes", { type: "tracePath" }, { keywords: "trace path paths route between connection how connected from to" });
  cmd("Diagram", "Flows (story steps): open / close the panel", { type: "toggleFlows" }, { keywords: "flow flows story stories walkthrough walk through steps tour scenario sequence narrative playback" });
  cmd("Diagram", "Click action…", { type: "clickAction" }, { keywords: "click action hotspot hot spot interactive prototype drill down link page layer toggle rule flow on click presentation html" }),
  cmd("Diagram", "Run click action", { type: "runClickAction" }, { keywords: "click action hotspot run trigger test cmd click" }),
  cmd("Diagram", "Remove click action", { type: "clearClickAction" }, { keywords: "click action hotspot remove clear delete" }),
  cmd("Diagram", "Show flow as sequence diagram", { type: "sequenceFromFlow" }, { keywords: "flow sequence diagram uml lifeline lifelines messages swimlane interaction timeline participants" });
  cmd("Diagram", "Play flow", { type: "playFlow" }, { keywords: "flow flows story play playback walkthrough steps tour present dim highlight caption" });
  cmd("Diagram", "Save trace as flow", { type: "saveTraceAsFlow" }, { keywords: "trace flow save story steps path dependencies" });
  cmd("Diagram", "Master page… (title block on every page)", { type: "masterPage" }, { keywords: "master page title block footer header page number sheet every frame legend logo date author revision" }),
  cmd("Edit", "Create component from selection…", { type: "createComponent" }, { keywords: "component components symbol master reusable linked copies instance template make new" });
  cmd("Edit", "Edit component (every instance follows)", { type: "editComponent" }, { keywords: "component components edit master symbol instance linked update all copies" });
  cmd("Edit", "Detach instance (plain shapes)", { type: "detachInstance" }, { keywords: "component instance detach unlink break link plain shapes" });
  cmd("Edit", "Select all instances of this component", { type: "selectInstances" }, { keywords: "component instances select all copies same" });
  for (const k of HAND_ZONE_KINDS) cmd("Diagram", `Draw zone: ${k.label}`, { type: "drawZone", kind: k.kind }, { keywords: "zone boundary box container group vpc subnet vlan network cluster region area" });
  for (const k of HAND_ZONE_KINDS) cmd("Diagram", `Put selection in a zone: ${k.label}`, { type: "zoneAround", kind: k.kind }, { keywords: "zone wrap around boundary group container" });
  for (const k of HAND_ZONE_KINDS) cmd("Diagram", `Zone kind: ${k.label}`, { type: "zoneOp", op: "kind", kind: k.kind }, { keywords: "zone kind type restyle colour" });
  cmd("Diagram", "Rename zone", { type: "zoneOp", op: "rename" }, { keywords: "zone title label edit" });
  cmd("Diagram", "Fit zone to contents", { type: "zoneOp", op: "fit" }, { keywords: "zone resize shrink grow fit" });
  cmd("Diagram", "Select zone contents", { type: "zoneOp", op: "selectContents" }, { keywords: "zone members inside select" });
  cmd("Diagram", "Fold / unfold zone", { type: "zoneOp", op: "fold" }, { keywords: "zone collapse expand fold unfold hide contents chevron" });
  cmd("Diagram", "Unfold all zones", { type: "unfoldZones" }, { keywords: "zone expand open all collapsed folded" });
  for (const n of [2, 3, 4, 5, 6]) {
    cmd("Diagram", `Insert swimlanes: ${n} rows`, { type: "insertSwimlanes", orientation: "horizontal", lanes: n }, { ...(n === 3 ? { hint: sc("swimlanes") } : {}), keywords: "swimlane swimlanes pool lanes lane rows process cross-functional flowchart bpmn" });
    cmd("Diagram", `Insert swimlanes: ${n} columns`, { type: "insertSwimlanes", orientation: "vertical", lanes: n }, { keywords: "swimlane swimlanes pool lanes lane columns vertical process cross-functional flowchart bpmn" });
  }
  cmd("Diagram", "Lane: add before", { type: "laneOp", op: "addBefore" }, { keywords: "swimlane lane add insert above left" });
  cmd("Diagram", "Lane: add after", { type: "laneOp", op: "addAfter" }, { keywords: "swimlane lane add insert below right" });
  cmd("Diagram", "Lane: move back", { type: "laneOp", op: "moveBack" }, { keywords: "swimlane lane move up left reorder" });
  cmd("Diagram", "Lane: move forward", { type: "laneOp", op: "moveForward" }, { keywords: "swimlane lane move down right reorder" });
  cmd("Diagram", "Lane: rename", { type: "laneOp", op: "rename" }, { keywords: "swimlane lane rename title" });
  cmd("Diagram", "Lane: delete (and its contents)", { type: "laneOp", op: "delete" }, { keywords: "swimlane lane delete remove" });
  cmd("Diagram", "Remove zone (keep contents)", { type: "zoneOp", op: "remove" }, { keywords: "zone delete ungroup unwrap" });
  cmd("Diagram", "Insert table (3 × 3)", { type: "insertTable" }, { keywords: "table grid rows columns cells spreadsheet ip plan port map vlan list revision matrix entity" });
  cmd("Diagram", "Table: insert row above", { type: "tableOp", op: "rowAbove" }, { keywords: "table row add insert above" });
  cmd("Diagram", "Table: insert row below", { type: "tableOp", op: "rowBelow" }, { keywords: "table row add insert below" });
  cmd("Diagram", "Table: insert column left", { type: "tableOp", op: "colLeft" }, { keywords: "table column add insert left" });
  cmd("Diagram", "Table: insert column right", { type: "tableOp", op: "colRight" }, { keywords: "table column add insert right" });
  cmd("Diagram", "Table: delete row", { type: "tableOp", op: "deleteRow" }, { keywords: "table row delete remove" });
  cmd("Diagram", "Table: delete column", { type: "tableOp", op: "deleteCol" }, { keywords: "table column delete remove" });
  cmd("Diagram", "Table: header row on / off", { type: "tableOp", op: "toggleHeader" }, { keywords: "table header heading first row toggle" });
  cmd("Diagram", "Table: copy as CSV", { type: "copyTable", format: "csv" }, { keywords: "table copy csv spreadsheet clipboard export" });
  cmd("Diagram", "Table: copy as Markdown", { type: "copyTable", format: "markdown" }, { keywords: "table copy markdown md clipboard export" });
  cmd("Arrange", "Pin / unpin selection (layout, tidy, align and snap leave it in place)", { type: "togglePin" }, { hint: sc("pin"), keywords: "pin unpin fix fixed keep place anchor hold freeze lock position layout tidy" });
  cmd("Claude", "Ask Claude…", { type: "askClaude" }, { keywords: "ai claude code prompt agent assistant chat request change edit", hint: sc("askClaude") });
  cmd("Claude", "Tidy with Claude (by meaning: roles, flow, peers in rows)", { type: "tidyWithClaude" }, { keywords: "ai claude tidy clean up arrange layout agent smart selection" });
  cmd("Claude", "Document this diagram… (Claude explains it: flows, dependencies, single points of failure)", { type: "documentDiagram" }, { keywords: "ai claude document explain describe docs markdown readme write up spof single point failure dependencies flows read only" });
  cmd("Claude", "Rebuild picture as diagram… (the selected picture, or pick one: photo, sketch, screenshot)", { type: "imageToDiagram" }, { hint: sc("imageToDiagram"), keywords: "ai claude image picture photo whiteboard sketch screenshot png jpg visio drawio import rebuild convert recognise recognize ocr to diagram" });
  cmd("Claude", "Document without Claude (export as document)", { type: "exportDoc" }, { keywords: "document markdown md doc readme template inventory svg explain" });
  cmd("Claude", "Polish with Claude (colours by role, fills, strokes, shadows, arrow kinds)", { type: "polishWithClaude" }, { keywords: "ai claude polish restyle pretty beautify design colors colours shadow style look nicer agent selection" });
  cmd("Arrange", "Clean up sketch (pen strokes → shapes and bound arrows)", { type: "cleanUpSketch" }, { hint: sc("cleanUpSketch"), keywords: "sketch freehand pen draw recognise recognize shapes convert tidy rough boxes circles arrows" });
  cmd("Arrange", "Snap selection to grid", { type: "snapToGrid" }, { keywords: "align layout line up round position" });
  add("Edit", "Link selection to a drawing…", c.linkSelection, { keywords: "hyperlink drill down open diagram" });
  add("Edit", "Remove links from selection", c.clearLinks, { keywords: "hyperlink unlink" });
  cmd("View", "Start presentation (frames as slides)", { type: "present" }, { hint: sc("present"), keywords: "slides fullscreen present show pages" });
  cmd("File", "Version history…", { type: "versionHistory" }, { hint: sc("versionHistory"), keywords: "snapshots restore previous older undo save compare diff scrub" });
  cmd("File", "Drafts…", { type: "drafts" }, { hint: sc("drafts"), keywords: "draft drafts future state proposal plan change request branch what if to-be apply discard" }),
  cmd("File", "New draft", { type: "newDraft" }, { keywords: "draft future state proposal branch what if to-be start" }),
  cmd("File", "Apply draft", { type: "applyDraft" }, { keywords: "draft merge accept apply future state proposal" }),
  cmd("File", "Discard draft", { type: "discardDraft" }, { keywords: "draft throw away reject discard proposal" }),
  cmd("File", "Save named version…", { type: "saveNamedVersion" }, { hint: sc("saveNamedVersion"), keywords: "snapshot milestone checkpoint tag label version history keep" });
  cmd("Preferences", "Fonts…", { type: "fonts" }, { keywords: "font typeface handwriting hand drawn cartoon comic professional serif sans mono download google install" }),
  cmd("Preferences", "Quick connect shortcuts…", { type: "quickConnectSettings" }, { keywords: "keyboard modifiers option command shift click handle plus arrow link rebind settings preferences" });
  cmd("Diagram", "Import diagram from text (CSV / YAML / Mermaid)…", { type: "importText" }, { hint: sc("importText"), keywords: "paste hosts list diagram as code build generate" });
  cmd("Diagram", "Inventory table…", { type: "inventory" }, { hint: sc("inventory"), keywords: "nodes hosts ip hostname properties grid spreadsheet" });
  cmd("Edit", "Find and replace…", { type: "findReplace" }, { hint: sc("findReplace"), keywords: "search text rename" });
  cmd("Help", "mydraw features and shortcuts…", { type: "help" }, { keywords: "help guide manual shortcuts keys docs what can it do" });
  cmd("Claude", "Command line & Claude Code setup…", { type: "setup" }, { keywords: "install cli terminal mydraw command claude code mcp connect register applications move" });
  cmd("Help", "Check for updates…", { type: "checkUpdates" }, { keywords: "update upgrade new version release download install about" });
  add("Help", "Excalidraw keyboard shortcuts (drawing tools and editing)…", () => c.api?.updateScene({ appState: { openDialog: { name: "help" } } as never, captureUpdate: CaptureUpdateAction.NEVER }), {
    hint: "?",
    keywords: "help keys tools hotkeys excalidraw",
  });

  // ----- export -----
  cmd("Export", "Export…", { type: "export" }, { hint: sc("export") });
  for (const f of EXPORT_FORMATS) add("Export", `Export as ${FORMAT_LABEL[f]}…`, () => c.exportAs(f), { keywords: `save ${f}` });
  cmd("Export", "Copy as PNG", { type: "copyAs", format: "png" }, { keywords: "clipboard" });
  cmd("Export", "Copy as SVG", { type: "copyAs", format: "svg" }, { keywords: "clipboard" });
  cmd("Export", "Copy as Mermaid", { type: "copyAs", format: "mermaid" }, { keywords: "clipboard" });

  // ----- style brush -----
  cmd("Edit", "Copy look (style brush)", { type: "copyLook" }, { hint: sc("copyLook"), keywords: "format painter paste styles fill gradient pattern" });
  cmd("Edit", "Paste look onto the selection", { type: "pasteLook" }, { keywords: "format painter paste styles fill gradient" });

  // ----- stencils panel -----
  cmd("View", "Show / hide stencils panel", { type: "toggleStencils" }, { hint: sc("stencils") });
  cmd("Diagram", "Save selection as stencil…", { type: "saveStencil" });
  cmd("Diagram", "Quick save selection as stencil", { type: "quickSaveStencil" }, { hint: sc("quickSaveStencil") });

  // ----- preferences -----
  const s = c.settings;
  if (s) {
    for (const theme of ["system", "light", "dark"] as const) {
      if (s.theme !== theme) add("Preferences", `App theme: ${theme}`, () => c.onSettings({ theme }), { keywords: "appearance dark light mode" });
    }
    for (const drawingStyle of ["clean", "sketch"] as const) {
      if (s.drawingStyle !== drawingStyle) add("Preferences", `Drawing style: ${drawingStyle}`, () => c.onSettings({ drawingStyle }), { keywords: "rough hand-drawn" });
    }
    for (const iconStyle of ICON_STYLE_SETTINGS) {
      const label = iconStyle === "auto" ? "follow drawing style" : iconStyle;
      if (s.iconStyle !== iconStyle) add("Preferences", `New icons: ${label}`, () => c.onSettings({ iconStyle }), { keywords: "stencil icon insert sketch rough hand-drawn original" });
    }
    for (const [captionFont, label] of [["match", "match the icon"], ["hand", "handwritten"], ["drawing", "drawing font"]] as const) {
      if (s.captionFont !== captionFont) add("Preferences", `New icon names: ${label}`, () => c.onSettings({ captionFont }), { keywords: "caption label font excalifont stencil" });
    }
    add("Preferences", s.autosave ? "Turn autosave off" : "Turn autosave on", () => c.onSettings({ autosave: !s.autosave }));
    add("Preferences", s.recognizeShapes ? "Recognise shapes while drawing: turn off" : "Recognise shapes while drawing: turn on", () => c.onSettings({ recognizeShapes: !s.recognizeShapes }), { keywords: "sketch pen freehand draw shape recognition recognize auto convert" });
    add("Claude", s.askClaude.showActivity ? "Show what Claude changes: turn off" : "Show what Claude changes: turn on", () => c.onSettings({ askClaude: { ...s.askClaude, showActivity: !s.askClaude.showActivity } }), {
      keywords: "claude agent ai flash highlight outline activity mcp",
    });
    for (const h of HIGHLIGHTS) {
      if (s.askClaude.highlight !== h) add("Claude", `Highlight Claude's changes for: ${HIGHLIGHT_LABELS[h].toLowerCase()}`, () => c.onSettings({ askClaude: { ...s.askClaude, highlight: h } }), { keywords: "claude agent ai flash highlight outline activity duration time seconds" });
    }
    add("Claude", s.askClaude.follow ? "Follow Claude's changes: turn off" : "Follow Claude's changes: turn on", () => c.onSettings({ askClaude: { ...s.askClaude, follow: !s.askClaude.follow } }), {
      keywords: "claude agent ai scroll zoom view follow activity mcp",
    });
    for (const m of ASK_MODELS) {
      if (s.askClaude.model !== m) add("Claude", `Claude model: ${ASK_MODEL_LABELS[m]}`, () => c.onSettings({ askClaude: { ...s.askClaude, model: m } }), { keywords: "ai model sonnet opus haiku ask claude" });
    }
  }

  // ----- drawing themes and style presets -----
  if (c.api) {
    const api = c.api;
    add(
      "Edit",
      "Route arrows around shapes",
      () => {
        const { count: n, scope } = routeArrowsAround(api);
        const where = scope === "all" ? " (the whole drawing)" : " (the selection and arrows attached to it)";
        c.toast(n ? `Routed ${n} arrow${n === 1 ? "" : "s"} around shapes${where}` : scope === "all" ? "No arrows to route" : "No arrows in or attached to the selection", !n);
      },
      { keywords: "reroute avoid obstacles tidy connectors elbow detour" },
    );
    for (const t of allThemes()) {
      add(
        "Themes",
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
        "Style presets",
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
      add("Shadow", `Shadow: ${p.label}`, shadowOn(() => ({ ...p.shadow }), "apply a shadow"), { keywords: `drop shadow glow depth ${p.hint}` });
    }
    add("Shadow", "Remove shadow", shadowOn(() => null, "remove their shadow"), { keywords: "drop shadow none clear" });
    add("Shadow", "Stronger shadow", shadowOn((cur) => withAmount(cur ?? DEFAULT_SHADOW, shadowAmount(cur ?? DEFAULT_SHADOW) + 10), "make the shadow stronger"), { keywords: "shadow amount more bigger" });
    add("Shadow", "Weaker shadow", shadowOn((cur) => (cur ? withAmount(cur, shadowAmount(cur) - 10) : null), "make the shadow weaker"), { keywords: "shadow amount less smaller" });
    // ----- line jumps (the Line jumps section of the style panel has the size) -----
    for (const style of ["none", "arc", "gap"] as const) {
      add(
        "Line jumps",
        `Line jumps: ${style}`,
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
        "Line jumps",
        `Line jumps at every crossing: ${style === "none" ? "off" : style}`,
        () => c.command({ type: "jumpsEverywhere", style }),
        { keywords: "line jumps everywhere all arrows automatic crossing hop bridge drawing" },
      );
    }
    // ----- flow animation (the Flow animation section of the style panel has the same controls) -----
    add(
      "Flow animation",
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
        "Flow animation",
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
        "Flow animation",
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
    add("Icons", "Icon names: handwritten", captionsTo("hand"), { keywords: "caption label font excalifont hand-drawn" });
    add("Icons", "Icon names: drawing font", captionsTo("drawing"), { keywords: "caption label font plain normal" });
    add("Icons", "Icon names: match the icon", captionsTo("match"), { keywords: "caption label font hand-drawn" });
    const asPreset = (id: IconStylePreset) => (el: ExcalidrawElement) => ({ sketch: presetSketch(id, iconSketchOf(el)?.seed ?? 1) });
    for (const id of ICON_STYLE_PRESET_IDS) {
      const p = ICON_STYLE_PRESETS[id];
      add("Icons", `Icons: ${p.label.toLowerCase()} look`, iconsDo(asPreset(id), false, `draw them as ${p.label.toLowerCase()}`), { keywords: `hand-drawn sketch rough stencil icon style ${p.hint}` });
    }
    add("Icons", "Icons: original", iconsDo({ sketch: null }, false, "restore them"), { keywords: "crisp clean stencil icon style restore" });
    add("Icons", "Icons: redraw sketch", iconsDo((el) => ({ sketch: { ...(iconSketchOf(el) ?? iconBase), seed: newSketchSeed() } }), false, "redraw them"), { keywords: "sketch again shuffle stencil icon" });
    add("Icons", "Make all icons hand-drawn", iconsDo((el) => ({ sketch: { ...(iconSketchOf(el) ?? iconBase) } }), true, ""), { keywords: "sketch rough every whole drawing stencil" });
    add("Icons", "Make all icons original", iconsDo({ sketch: null }, true, ""), { keywords: "crisp clean every whole drawing stencil restore" });
    // ----- fills, gradients and stroke styles (the Fill / Stroke style "more" popovers) -----
    for (const f of EXTRA_FILLS) {
      add("Style", `Fill: ${f.label}`, () => applyFill(api, f.id), { keywords: `fill pattern ${f.id} ${f.hint}` });
    }
    for (const id of GRADIENT_PRESET_IDS) {
      add("Style", `Gradient: ${GRADIENT_PRESETS[id].label}`, () => {
        const els = gradientTargets(api);
        if (!els.length) return c.toast("Select rectangles, diamonds or ellipses first, then pick a gradient.", true);
        applyGradient(api, els, () => ({ ...GRADIENT_PRESETS[id].gradient }));
      }, { keywords: `gradient fill ${GRADIENT_PRESETS[id].gradient.kind} ${id}` });
    }
    add("Style", "Remove gradient (flat fill)", () => {
      const els = gradientTargets(api);
      if (!els.length) return c.toast("Select shapes with a gradient first.", true);
      applyGradient(api, els, () => null);
    }, { keywords: "gradient flat solid fill" });
    for (const id of DASH_IDS) {
      add("Style", `Stroke: ${DASH_STYLES[id].label}`, () => applyDash(api, id), { keywords: `stroke style line dash dot ${id} ${DASH_STYLES[id].hint}` });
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
        "Elements",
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
        "Frames",
        `Go to frame: ${f.name}`,
        () => {
          const el = api.getSceneElements().find((e) => e.id === f.id);
          if (el) api.scrollToContent(el, { fitToContent: true, animate: true });
        },
        { keywords: "page slide" },
      );
    }
  }

  // ----- templates -----
  for (const t of TEMPLATES) {
    add(
      "Templates",
      `Template: ${t.title}`,
      async () => {
        try {
          await window.mydraw.applyTemplate(t.name);
        } catch (e) {
          c.toast(`Template failed: ${(e as Error).message}`, true);
        }
      },
      { keywords: `${t.name} ${t.description} diagram starter` },
    );
  }

  // ----- stencils -----
  for (const item of c.library?.items ?? []) {
    add(item.collection, `Insert ${item.name}`, () => c.insertItem(item), {
      keywords: `stencil icon ${item.groups.join(" ")} ${item.tags.join(" ")}`,
    });
  }
  return items;
}
