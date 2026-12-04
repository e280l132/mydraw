// Every command a user can run from a menu, the command palette or a right-click menu, written
// once: its name, what it does, its shortcut and when it applies. The menu bar (app/src/menu.ts),
// the in-app menu (web/src/AppMenu.tsx), the palette (web/src/paletteItems.ts), the canvas
// right-click menu and the Help Center all read from here, so a command has one name everywhere.
//
// Naming rules (docs/notes/ease-of-use.md): sentence case here (the menu bar turns it into Title
// Case), verb first, "…" only when a dialog or a prompt opens, toggles are check marks (no
// "on / off", "show / hide" or slashes), US spelling.
//
// Pure: no DOM, no Electron.
import { SELECT_PICKS } from "./selectWhere";
import { HAND_ZONE_KINDS } from "./zoneMembership";
import { LAYOUT_KINDS } from "./layoutKinds";
import { ASK_MODEL_LABELS, ASK_MODELS } from "./askClaude";
import { TEMPLATES } from "./templates";
import type { ShortcutId } from "./shortcuts";
import type { MenuCommand, SettingPatch, Settings, SettingToggle } from "./types";

export type CommandCategory = "File" | "Edit" | "Insert" | "Format" | "Arrange" | "Diagram" | "View" | "Claude" | "Settings" | "Help";

/**
 * What a command needs to do anything. Menus grey it out when the need isn't met (the command
 * still explains itself in a toast if run anyway, e.g. from a shortcut).
 */
export type CommandNeed =
  | "selection" // anything selected
  | "two" // two or more shapes
  | "three" // three or more shapes
  | "pair" // exactly two nodes
  | "zone" // a zone (or something in one)
  | "lane" // a swimlane or pool
  | "table" // a table
  | "instance" // a component instance
  | "picture" // a picture (image that isn't an icon)
  | "strokes" // pen strokes
  | "text" // text or a labelled shape
  | "draft" // the active tab is a draft
  | "saved" // the drawing has a file
  | "drawing"; // a drawing is open

/** What the renderer knows about the current selection and tab (pushed to the menu bar). */
export interface SelectionInfo {
  count: number;
  /** Shapes, icons and groups (not arrows, lines or text on their own). */
  nodes: number;
  zone: boolean;
  lane: boolean;
  table: boolean;
  instance: boolean;
  picture: boolean;
  strokes: boolean;
  text: boolean;
  draft: boolean;
  saved: boolean;
  drawing: boolean;
  /** Only arrows / lines are selected. */
  linesOnly: boolean;
}

export const NO_SELECTION: SelectionInfo = {
  count: 0,
  nodes: 0,
  zone: false,
  lane: false,
  table: false,
  instance: false,
  picture: false,
  strokes: false,
  text: false,
  draft: false,
  saved: false,
  drawing: true,
  linesOnly: false,
};

export function needMet(need: CommandNeed | undefined, s: SelectionInfo): boolean {
  switch (need) {
    case undefined:
      return true;
    case "selection":
      return s.count > 0;
    case "two":
      return s.count >= 2;
    case "three":
      return s.count >= 3;
    case "pair":
      return s.nodes === 2;
    case "zone":
      return s.zone;
    case "lane":
      return s.lane;
    case "table":
      return s.table;
    case "instance":
      return s.instance;
    case "picture":
      return s.picture;
    case "strokes":
      return s.strokes;
    case "text":
      return s.text;
    case "draft":
      return s.draft;
    case "saved":
      return s.saved;
    case "drawing":
      return s.drawing;
  }
}

/** On / off state a menu shows as a check mark. Settings come from Settings, panels from the page. */
export type CheckKey =
  | "autosave"
  | "recognizeShapes"
  | "spellcheck"
  | "updates"
  | "tips"
  | "grid"
  | "rulers"
  | "pageView"
  | "claudeActivity"
  | "claudeFollow"
  | "panel:stencils"
  | "panel:pages"
  | "panel:lint"
  | "panel:minimap"
  | "panel:layers"
  | "panel:code"
  | "panel:pinned"
  | "panel:flows"
  | "drawing:jumps"
  | "selection:pinned"
  | `theme:${"system" | "light" | "dark"}`
  | `style:${"clean" | "sketch"}`
  | `model:${string}`;

export interface CommandDef {
  /** Stable id ("arrange.tidy"); menus, tests and help topics refer to it. */
  id: string;
  /** Sentence case; ends in "…" when a dialog or prompt opens. */
  title: string;
  /** One or two plain sentences: what it does and when to use it. Shown in the palette, as menu tooltips and in Help. */
  description: string;
  command: MenuCommand;
  category: CommandCategory;
  shortcut?: ShortcutId;
  /** The menu bar handles the key itself (the rest are only shown; the page handles them). */
  registerKey?: boolean;
  /** Extra words the palette matches (not shown). */
  keywords?: string;
  needs?: CommandNeed;
  /** A check mark in menus. */
  check?: CheckKey;
  /** Help Center topic id (shared/helpTopics.ts). */
  help?: string;
  /** Shorter label inside a submenu that already names the subject ("Rename" in Zone ▸). */
  short?: string;
  /** Left out of the palette (a family has its own palette rows, or it only makes sense in a menu). */
  noPalette?: boolean;
}

const C: CommandDef[] = [];
const def = (d: CommandDef) => {
  C.push(d);
  return d;
};

// ---------------------------------------------------------------- File
def({ id: "file.new", title: "New drawing", description: "Open a new, empty drawing in a tab.", command: { type: "new" }, category: "File", shortcut: "newDrawing", registerKey: true, help: "drawings" });
def({ id: "file.newFromTemplate", title: "New from template…", description: "Start from a ready-made diagram: three-tier app, Kubernetes, network, flowchart and more.", command: { type: "commandPalette", query: "Template: ", newDrawing: true }, category: "File", keywords: "starter example sample", help: "templates" });
def({ id: "file.open", title: "Open…", description: "Open an .excalidraw drawing, a draw.io file or a picture.", command: { type: "open" }, category: "File", shortcut: "openFile", registerKey: true, keywords: "drawio vsdx file", help: "drawings" });
def({ id: "file.save", title: "Save", description: "Save the drawing to its file.", command: { type: "save" }, category: "File", shortcut: "save", registerKey: true, help: "drawings" });
def({ id: "file.saveAs", title: "Save as…", description: "Save the drawing to a new file.", command: { type: "saveAs" }, category: "File", shortcut: "saveAs", registerKey: true, help: "drawings" });
def({ id: "file.saveAsTemplate", title: "Save as template…", description: "Keep this drawing as a template of your own: File → New from template… and Insert → Template… offer it next to the built-in ones.", command: { type: "saveTemplate" }, category: "File", keywords: "my template reuse starter", help: "templates" });
def({ id: "file.autosave", title: "Autosave", description: "Save drawings that have a file a moment after every change.", command: { type: "toggleSetting", key: "autosave" }, category: "File", check: "autosave", help: "drawings" });
def({ id: "file.saveNamedVersion", title: "Save named version…", description: "Keep a named snapshot of the drawing (a milestone) in its version history.", command: { type: "saveNamedVersion" }, category: "File", shortcut: "saveNamedVersion", needs: "saved", keywords: "snapshot milestone checkpoint tag", help: "versions", short: "Save named version…" });
def({ id: "file.versionHistory", title: "Version history…", description: "Scrub through earlier versions of the drawing, compare them and restore one.", command: { type: "versionHistory" }, category: "File", shortcut: "versionHistory", needs: "saved", keywords: "snapshots restore previous older compare diff", help: "versions", short: "Version history…" });
def({ id: "file.drafts", title: "Drafts…", description: "Plan a change without touching the drawing: drafts are future states you can diff, apply or discard.", command: { type: "drafts" }, category: "File", shortcut: "drafts", keywords: "future state proposal to-be what if branch", help: "drafts", short: "All drafts…" });
def({ id: "file.newDraft", title: "New draft", description: "Open a draft of this drawing in its own tab. Changes stay in the draft until you apply it.", command: { type: "newDraft" }, category: "File", keywords: "future state proposal branch", help: "drafts", short: "New draft" });
def({ id: "file.applyDraft", title: "Apply draft", description: "Put the open draft's changes into the drawing as one undo step and a named version.", command: { type: "applyDraft" }, category: "File", needs: "draft", keywords: "merge accept", help: "drafts", short: "Apply" });
def({ id: "file.discardDraft", title: "Discard draft", description: "Throw the open draft away.", command: { type: "discardDraft" }, category: "File", needs: "draft", keywords: "reject throw away", help: "drafts", short: "Discard" });
def({ id: "file.importText", title: "Import diagram from text…", description: "Paste a host list, CSV, YAML or Mermaid and get a laid-out diagram.", command: { type: "importText" }, category: "File", shortcut: "importText", keywords: "paste hosts list csv yaml mermaid diagram as code build generate", help: "import", short: "Diagram from text…" });
def({ id: "file.importInfra", title: "Import infrastructure…", description: "Draw what's running: Docker Compose, Kubernetes, Terraform, Proxmox or Portainer.", command: { type: "importText", tab: "infra" }, category: "File", keywords: "docker compose kubernetes terraform proxmox portainer live", help: "import", short: "Infrastructure…" });
def({ id: "file.importPicture", title: "Import picture as diagram…", description: "Pick a photo, whiteboard sketch or screenshot; Claude rebuilds it as an editable diagram.", command: { type: "imageToDiagram", pick: true }, category: "File", keywords: "image photo whiteboard screenshot convert", help: "claude", short: "Picture as diagram…" });
def({ id: "file.export", title: "Export…", description: "Save the drawing as PNG, SVG, PDF, PowerPoint, draw.io, HTML and more.", command: { type: "export" }, category: "File", shortcut: "export", registerKey: true, keywords: "png svg pdf pptx drawio html", help: "export" });
def({ id: "file.print", title: "Print…", description: "Print the drawing: one page per page (frame), on the paper size of Print layout (A4 when it is off), through the system print dialog.", command: { type: "print" }, category: "File", shortcut: "print", registerKey: true, keywords: "printer paper a4 letter", help: "export" });
def({ id: "file.copyPng", title: "Copy as PNG", description: "Copy the selection (or the whole drawing) to the clipboard as a picture.", command: { type: "copyAs", format: "png" }, category: "File", keywords: "clipboard image", help: "export", short: "PNG" });
def({ id: "file.copySvg", title: "Copy as SVG", description: "Copy the selection (or the whole drawing) to the clipboard as SVG.", command: { type: "copyAs", format: "svg" }, category: "File", keywords: "clipboard vector", help: "export", short: "SVG" });
def({ id: "file.copyMermaid", title: "Copy as Mermaid", description: "Copy the diagram as Mermaid text for docs, wikis and pull requests.", command: { type: "copyAs", format: "mermaid" }, category: "File", keywords: "clipboard text markdown", help: "export", short: "Mermaid" });
def({ id: "file.closeTab", title: "Close tab", description: "Close the drawing (it asks first if there are unsaved changes).", command: { type: "closeTab" }, category: "File", shortcut: "closeTab", registerKey: true });
def({ id: "file.nextTab", title: "Next tab", description: "Switch to the next drawing.", command: { type: "nextTab" }, category: "File" });
def({ id: "file.prevTab", title: "Previous tab", description: "Switch to the previous drawing.", command: { type: "prevTab" }, category: "File" });

// ---------------------------------------------------------------- Edit
def({ id: "edit.findReplace", title: "Find and replace…", description: "Find text in the drawing and replace it, one match or all at once.", command: { type: "findReplace" }, category: "Edit", shortcut: "findReplace", keywords: "search rename", help: "find" });
def({ id: "edit.replaceShape", title: "Replace shape with…", description: "Swap the selected shapes or icons for another shape or icon. Arrows stay connected.", command: { type: "replaceShape" }, category: "Edit", needs: "selection", keywords: "swap change convert turn into icon", help: "stencils", short: "Replace with…" });
def({ id: "edit.linkSelection", title: "Link selection to drawing…", description: "Link the selection to another drawing: ⌘-click it to open that drawing (drill down).", command: { type: "linkSelection" }, category: "Edit", needs: "selection", keywords: "hyperlink drill down open diagram", help: "links" });
def({ id: "edit.clearLinks", title: "Remove links", description: "Remove links from the selection.", command: { type: "clearLinks" }, category: "Edit", needs: "selection", keywords: "hyperlink unlink", help: "links" });
for (const p of SELECT_PICKS) {
  const needs: CommandNeed | undefined = p.id === "inZone" ? "zone" : p.id === "sameColor" ? "selection" : undefined;
  def({
    id: `select.${p.id}`,
    title: p.label,
    description:
      p.id === "inZone"
        ? "Select every element inside the selected zone."
        : p.id === "sameColor"
          ? "Select every element with the same color as the selection."
          : p.id === "pinned"
            ? "Select every element pinned in place."
            : `${p.label} in the drawing, to restyle or move them together.`,
    command: { type: "selectWhere", pick: p.id },
    category: "Edit",
    needs,
    keywords: "select by type all every filter find pick",
    help: "select",
    short: p.label.replace(/^Select /, "").replace(/^./, (c) => c.toUpperCase()),
  });
}
def({ id: "edit.selectInstances", title: "Select all instances", description: "Select every copy of the selected component.", command: { type: "selectInstances" }, category: "Edit", needs: "instance", keywords: "component copies same", help: "components", short: "All instances of this component" });

// ---------------------------------------------------------------- Insert
def({ id: "insert.table", title: "Table", description: "Insert a 3 × 3 table: double-click a cell to type, Tab moves on, right-click adds rows and columns.", command: { type: "insertTable" }, category: "Insert", keywords: "grid rows columns cells spreadsheet ip plan port map vlan matrix", help: "tables" });
def({ id: "insert.swimlanesRows", title: "Swimlanes (rows)", description: "Insert a pool with three horizontal lanes for a cross-functional process.", command: { type: "insertSwimlanes", orientation: "horizontal", lanes: 3 }, category: "Insert", shortcut: "swimlanes", keywords: "swimlane pool lanes process flowchart bpmn", help: "swimlanes", short: "Rows" });
def({ id: "insert.swimlanesColumns", title: "Swimlanes (columns)", description: "Insert a pool with three vertical lanes.", command: { type: "insertSwimlanes", orientation: "vertical", lanes: 3 }, category: "Insert", keywords: "swimlane pool lanes columns process bpmn", help: "swimlanes", short: "Columns" });
def({ id: "insert.legend", title: "Legend", description: "Add a legend that explains the colors, line styles and icons used in the drawing.", command: { type: "addLegend" }, category: "Insert", keywords: "key explain colors meaning", help: "legend" });
def({ id: "insert.dimension", title: "Dimension line", description: "Draw a line that shows its length in the drawing's scale (e.g. metres).", command: { type: "dimensionLine" }, category: "Insert", keywords: "measure length distance ruler cable floor plan", help: "measure" });
def({ id: "insert.stencil", title: "Stencil or icon…", description: "Open the stencil library: AWS, Azure, GCP, Kubernetes, network icons and your own.", command: { type: "toggleStencils" }, category: "Insert", keywords: "icon library aws azure gcp kubernetes network shape", help: "stencils", noPalette: true });
def({ id: "insert.template", title: "Template…", description: "Insert a ready-made diagram into this drawing.", command: { type: "commandPalette", query: "Template: " }, category: "Insert", keywords: "starter example", help: "templates", noPalette: true });

// ---------------------------------------------------------------- Format
def({ id: "format.copyLook", title: "Copy look", description: "Copy the selected element's look (fill, gradient, pattern) to paste onto others: a style brush.", command: { type: "copyLook" }, category: "Format", shortcut: "copyLook", needs: "selection", keywords: "format painter style brush", help: "styles" });
def({ id: "format.pasteLook", title: "Paste look", description: "Give the selection the look you copied with Copy look.", command: { type: "pasteLook" }, category: "Format", shortcut: "pasteLook", needs: "selection", keywords: "format painter style brush", help: "styles" });
def({ id: "format.editStyle", title: "Edit style…", description: "Edit every style field of the selected element as JSON, for what the panel doesn't show.", command: { type: "editStyle" }, category: "Format", needs: "selection", keywords: "raw json fields advanced", help: "styles" });
def({ id: "format.bold", title: "Bold", description: "Make the selected text and labels bold (again: normal).", command: { type: "toggleBold" }, category: "Format", shortcut: "bold", needs: "text", keywords: "font weight strong", help: "styles" });
def({ id: "format.italic", title: "Italic", description: "Make the selected text and labels italic (again: normal).", command: { type: "toggleItalic" }, category: "Format", shortcut: "italic", needs: "text", keywords: "font slant", help: "styles" });
def({ id: "format.styleClean", title: "Clean", description: "New shapes are crisp: sharp corners, no roughness. Existing shapes don't change.", command: { type: "setSetting", patch: { drawingStyle: "clean" } }, category: "Format", check: "style:clean", keywords: "drawing style sharp", help: "styles", noPalette: true });
def({ id: "format.styleSketch", title: "Sketch", description: "New shapes look hand-drawn. Existing shapes don't change.", command: { type: "setSetting", patch: { drawingStyle: "sketch" } }, category: "Format", check: "style:sketch", keywords: "drawing style rough hand-drawn", help: "styles", noPalette: true });
def({ id: "format.jumpsEverywhere", title: "Line jumps at every crossing", description: "Arrows in this drawing hop over each other where they cross, so crossings read clearly.", command: { type: "toggleJumpsEverywhere" }, category: "Format", check: "drawing:jumps", keywords: "hop crossing bridge arc", help: "arrows" });
def({ id: "format.themes", title: "Apply drawing theme…", description: "Restyle the drawing (or the selection) with a theme: colors, fonts and line styles together.", command: { type: "commandPalette", query: "Theme: " }, category: "Format", keywords: "look colors restyle", help: "styles", noPalette: true });
def({ id: "format.presets", title: "Apply style preset…", description: "Give the selection a saved style preset.", command: { type: "commandPalette", query: "Style: " }, category: "Format", needs: "selection", help: "styles", noPalette: true });

// ---------------------------------------------------------------- Arrange
const ALIGN: { label: string; id: string; needs: CommandNeed; keys?: string }[] = [
  { label: "Align left", id: "alignLeft", needs: "two" },
  { label: "Center horizontally", id: "centerH", needs: "two" },
  { label: "Align right", id: "alignRight", needs: "two" },
  { label: "Align top", id: "alignTop", needs: "two" },
  { label: "Center vertically", id: "centerV", needs: "two" },
  { label: "Align bottom", id: "alignBottom", needs: "two" },
  { label: "Distribute horizontally", id: "distH", needs: "three" },
  { label: "Distribute vertically", id: "distV", needs: "three" },
];
for (const a of ALIGN) {
  def({
    id: `arrange.${a.id}`,
    title: a.label,
    description: a.label.startsWith("Distribute") ? `${a.label.replace("Distribute", "Space")} the selected shapes evenly.` : `${a.label} the selected shapes, to the edge of the selection (or a pinned shape).`,
    command: { type: "arrange", action: a.label as ArrangeAction },
    category: "Arrange",
    needs: a.needs,
    keywords: "align distribute line up space evenly",
    help: "arrange",
    short: a.label.replace(/^(Align|Distribute) /, "").replace(/^./, (c) => c.toUpperCase()),
  });
}
def({ id: "arrange.sameWidth", title: "Same width", description: "Make the selected shapes as wide as the widest.", command: { type: "matchSize", dimension: "width" }, category: "Arrange", needs: "two", keywords: "make same size match equal resize", help: "arrange", short: "Width" });
def({ id: "arrange.sameHeight", title: "Same height", description: "Make the selected shapes as tall as the tallest.", command: { type: "matchSize", dimension: "height" }, category: "Arrange", needs: "two", keywords: "make same size match equal resize", help: "arrange", short: "Height" });
def({ id: "arrange.sameSize", title: "Same size", description: "Make the selected shapes the size of the largest.", command: { type: "matchSize", dimension: "both" }, category: "Arrange", needs: "two", keywords: "make same size match equal resize", help: "arrange", short: "Width and height" });
def({ id: "arrange.tidy", title: "Tidy (keep arrangement)", short: "Tidy", description: "Line up rows and columns, even the gaps and fix overlaps, keeping your arrangement. Works on the selection or the whole drawing.", command: { type: "tidyLayout" }, category: "Arrange", keywords: "keep arrangement clean up straighten line up neat overlap", help: "arrange" });
def({ id: "arrange.relayout", title: "Auto layout (rearrange)", short: "Best fit", description: "A fresh automatic layout that rearranges the drawing, kept only if it's cleaner than what you have.", command: { type: "relayout" }, category: "Arrange", keywords: "re-layout relayout auto layout rearrange organize elk best fit", help: "arrange" });
for (const k of LAYOUT_KINDS) {
  def({ id: `layout.${k.id}`, title: `Lay out as ${k.label.toLowerCase()}`, description: `Rearrange the selection (or the whole drawing) as ${k.label.toLowerCase()}. Pinned elements stay put.`, command: { type: "layoutAs", kind: k.id }, category: "Arrange", keywords: `layout: auto layout ${k.keywords}`, help: "arrange", short: k.label });
}
def({ id: "arrange.routeAround", title: "Route arrows around shapes", description: "Re-route the arrows of the selection (or the whole drawing) so they go around shapes instead of through them.", command: { type: "routeAround" }, category: "Arrange", keywords: "reroute avoid obstacles connectors elbow detour", help: "arrows" });
def({ id: "arrange.pin", title: "Pinned", description: "Pin the selection where it is: Tidy, layouts, align and snap leave it in place and arrange the rest around it.", command: { type: "togglePin" }, category: "Arrange", shortcut: "pin", needs: "selection", check: "selection:pinned", keywords: "pin unpin selection keep in place pin unpin fix keep place anchor freeze lock position", help: "pin" });
def({ id: "arrange.snap", title: "Snap selection to grid", short: "Snap to grid", description: "Move the selection onto the grid.", command: { type: "snapToGrid" }, category: "Arrange", needs: "selection", keywords: "align round position", help: "canvas" });
def({ id: "arrange.cleanUpSketch", title: "Clean up sketch", description: "Turn pen strokes into real shapes and connected arrows.", command: { type: "cleanUpSketch" }, category: "Arrange", shortcut: "cleanUpSketch", keywords: "freehand pen recognize convert rough boxes circles", help: "sketch" });
def({ id: "arrange.recognizeShapes", title: "Recognize shapes while drawing", description: "Pen strokes become shapes as soon as you lift the pen.", command: { type: "toggleSetting", key: "recognizeShapes" }, category: "Arrange", check: "recognizeShapes", keywords: "sketch pen freehand auto convert", help: "sketch" });

// ---------------------------------------------------------------- Diagram: zones
for (const k of HAND_ZONE_KINDS) {
  def({ id: `zone.draw.${k.kind}`, title: `Draw zone: ${k.label}`, description: `Drag a box for a ${k.label} zone. Shapes inside it join it and move with it.`, command: { type: "drawZone", kind: k.kind }, category: "Insert", keywords: "zone boundary box container group vpc subnet vlan network cluster region area", help: "zones", short: k.label, noPalette: k.kind !== "vpc" && k.kind !== "group" });
  def({ id: `zone.around.${k.kind}`, title: `Put in zone: ${k.label}`, description: `Draw a ${k.label} zone around the selected shapes.`, command: { type: "zoneAround", kind: k.kind }, category: "Diagram", needs: "selection", keywords: "zone wrap around boundary group container", help: "zones", short: k.label, noPalette: k.kind !== "group" });
  def({ id: `zone.kind.${k.kind}`, title: `Change zone kind: ${k.label}`, description: `Make the selected zone a ${k.label} (its color follows).`, command: { type: "zoneOp", op: "kind", kind: k.kind }, category: "Diagram", needs: "zone", keywords: "zone kind type restyle color", help: "zones", short: k.label, noPalette: true });
}
def({ id: "zone.draw", title: "Draw zone…", description: "Draw a zone (VPC, subnet, network, cluster…): a tinted box whose contents move with it.", command: { type: "commandPalette", query: "Draw zone: " }, category: "Insert", keywords: "zone boundary box container", help: "zones", noPalette: true });
def({ id: "zone.around", title: "Put in zone…", description: "Draw a zone around the selected shapes.", command: { type: "commandPalette", query: "Put in zone: " }, category: "Diagram", needs: "selection", help: "zones", noPalette: true });
def({ id: "zone.rename", title: "Rename zone", description: "Edit the selected zone's title.", command: { type: "zoneOp", op: "rename" }, category: "Diagram", needs: "zone", keywords: "zone title label", help: "zones", short: "Rename" });
def({ id: "zone.fit", title: "Fit zone to contents", description: "Shrink or grow the selected zone to wrap what's inside it.", command: { type: "zoneOp", op: "fit" }, category: "Diagram", needs: "zone", keywords: "zone resize shrink grow", help: "zones", short: "Fit to contents" });
def({ id: "zone.selectContents", title: "Select zone contents", description: "Select everything inside the selected zone.", command: { type: "zoneOp", op: "selectContents" }, category: "Diagram", needs: "zone", keywords: "zone members inside", help: "zones", short: "Select contents" });
def({ id: "zone.fold", title: "Fold or unfold zone", description: "Collapse the selected zone to its title (its contents hide), or open it again.", command: { type: "zoneOp", op: "fold" }, category: "Diagram", needs: "zone", keywords: "zone collapse expand hide chevron", help: "zones", short: "Fold or unfold" });
def({ id: "zone.unfoldAll", title: "Unfold all zones", description: "Open every folded zone in the drawing.", command: { type: "unfoldZones" }, category: "Diagram", keywords: "zone expand open collapsed", help: "zones", short: "Unfold all" });
def({ id: "zone.remove", title: "Remove zone", description: "Delete the selected zone but keep the shapes that were in it.", command: { type: "zoneOp", op: "remove" }, category: "Diagram", needs: "zone", keywords: "zone delete ungroup unwrap keep contents", help: "zones", short: "Remove (keep contents)" });

// ---------------------------------------------------------------- Diagram: swimlanes
for (const n of [2, 3, 4, 5, 6]) {
  if (n === 3) continue; // insert.swimlanesRows / Columns
  def({ id: `insert.swimlanes${n}Rows`, title: `Swimlanes (${n} rows)`, description: `Insert a pool with ${n} horizontal lanes.`, command: { type: "insertSwimlanes", orientation: "horizontal", lanes: n }, category: "Insert", keywords: "swimlane pool lanes rows process bpmn", help: "swimlanes" });
  def({ id: `insert.swimlanes${n}Columns`, title: `Swimlanes (${n} columns)`, description: `Insert a pool with ${n} vertical lanes.`, command: { type: "insertSwimlanes", orientation: "vertical", lanes: n }, category: "Insert", keywords: "swimlane pool lanes columns process bpmn", help: "swimlanes" });
}
def({ id: "lane.addBefore", title: "Add lane before", description: "Insert a lane before the selected one (above, or left in columns).", command: { type: "laneOp", op: "addBefore" }, category: "Diagram", needs: "lane", keywords: "swimlane insert above left", help: "swimlanes", short: "Add before" });
def({ id: "lane.addAfter", title: "Add lane after", description: "Insert a lane after the selected one (below, or right in columns).", command: { type: "laneOp", op: "addAfter" }, category: "Diagram", needs: "lane", keywords: "swimlane insert below right", help: "swimlanes", short: "Add after" });
def({ id: "lane.moveBack", title: "Move lane back", description: "Move the selected lane up (or left), with its contents.", command: { type: "laneOp", op: "moveBack" }, category: "Diagram", needs: "lane", keywords: "swimlane reorder up left", help: "swimlanes", short: "Move back" });
def({ id: "lane.moveForward", title: "Move lane forward", description: "Move the selected lane down (or right), with its contents.", command: { type: "laneOp", op: "moveForward" }, category: "Diagram", needs: "lane", keywords: "swimlane reorder down right", help: "swimlanes", short: "Move forward" });
def({ id: "lane.rename", title: "Rename lane", description: "Edit the selected lane's title.", command: { type: "laneOp", op: "rename" }, category: "Diagram", needs: "lane", keywords: "swimlane title", help: "swimlanes", short: "Rename" });
def({ id: "lane.delete", title: "Delete lane", description: "Delete the selected lane and everything in it.", command: { type: "laneOp", op: "delete" }, category: "Diagram", needs: "lane", keywords: "swimlane remove", help: "swimlanes", short: "Delete (and its contents)" });

// ---------------------------------------------------------------- Diagram: tables
def({ id: "table.rowAbove", title: "Insert row above", description: "Add a row above the selected cell.", command: { type: "tableOp", op: "rowAbove" }, category: "Diagram", needs: "table", keywords: "table row add", help: "tables", short: "Insert row above" });
def({ id: "table.rowBelow", title: "Insert row below", description: "Add a row below the selected cell.", command: { type: "tableOp", op: "rowBelow" }, category: "Diagram", needs: "table", keywords: "table row add", help: "tables", short: "Insert row below" });
def({ id: "table.colLeft", title: "Insert column left", description: "Add a column left of the selected cell.", command: { type: "tableOp", op: "colLeft" }, category: "Diagram", needs: "table", keywords: "table column add", help: "tables", short: "Insert column left" });
def({ id: "table.colRight", title: "Insert column right", description: "Add a column right of the selected cell.", command: { type: "tableOp", op: "colRight" }, category: "Diagram", needs: "table", keywords: "table column add", help: "tables", short: "Insert column right" });
def({ id: "table.deleteRow", title: "Delete row", description: "Delete the selected cell's row.", command: { type: "tableOp", op: "deleteRow" }, category: "Diagram", needs: "table", keywords: "table row remove", help: "tables", short: "Delete row" });
def({ id: "table.deleteCol", title: "Delete column", description: "Delete the selected cell's column.", command: { type: "tableOp", op: "deleteCol" }, category: "Diagram", needs: "table", keywords: "table column remove", help: "tables", short: "Delete column" });
def({ id: "table.header", title: "Header row", description: "Style the table's first row as a header.", command: { type: "tableOp", op: "toggleHeader" }, category: "Diagram", needs: "table", keywords: "table heading first row", help: "tables", short: "Header row" });
def({ id: "table.copyCsv", title: "Copy table as CSV", description: "Copy the selected table to the clipboard as CSV, for a spreadsheet.", command: { type: "copyTable", format: "csv" }, category: "Diagram", needs: "table", keywords: "table spreadsheet clipboard export", help: "tables", short: "Copy as CSV" });
def({ id: "table.copyMarkdown", title: "Copy table as Markdown", description: "Copy the selected table to the clipboard as a Markdown table.", command: { type: "copyTable", format: "markdown" }, category: "Diagram", needs: "table", keywords: "table md clipboard export", help: "tables", short: "Copy as Markdown" });

// ---------------------------------------------------------------- Diagram: components
def({ id: "component.create", title: "Create component…", description: "Turn the selection into a component: reusable linked copies that all change when you edit one.", command: { type: "createComponent" }, category: "Diagram", needs: "selection", keywords: "symbol master reusable linked copies instance template", help: "components", short: "Create from selection…" });
def({ id: "component.edit", title: "Edit component", description: "Edit the selected instance's component in place; every instance follows.", command: { type: "editComponent" }, category: "Diagram", needs: "instance", keywords: "master symbol update all copies", help: "components", short: "Edit" });
def({ id: "component.detach", title: "Detach instance", description: "Make the selected instances plain shapes, no longer linked.", command: { type: "detachInstance" }, category: "Diagram", needs: "instance", keywords: "unlink break plain shapes", help: "components", short: "Detach instance" });
def({ id: "component.masterPage", title: "Master page…", description: "A title block (name, date, page number, logo) on every page of the drawing.", command: { type: "masterPage" }, category: "Diagram", keywords: "title block footer header page number sheet frame", help: "master" });

// ---------------------------------------------------------------- Diagram: data
def({ id: "data.inventory", title: "Inventory…", description: "Every node with its properties (IP, hostname, VLAN…) in an editable table.", command: { type: "inventory" }, category: "Diagram", shortcut: "inventory", keywords: "nodes hosts ip hostname properties grid spreadsheet table", help: "data", short: "Inventory…" });
def({ id: "data.sources", title: "Data sources…", description: "Link the drawing to live CSV or JSON data: properties and badges update when it changes.", command: { type: "dataSources" }, category: "Diagram", keywords: "live data link csv json url status file watch dashboard refresh", help: "data", short: "Data sources…" });
def({ id: "data.rules", title: "Conditional formatting…", description: "Restyle shapes from their data: e.g. status = down turns red.", command: { type: "conditionalFormatting" }, category: "Diagram", keywords: "rules status down red color data driven highlight condition", help: "data", short: "Conditional formatting…" });
def({ id: "data.refreshInfra", title: "Refresh infrastructure", description: "Read the imported infrastructure again: new things are added, removed ones greyed out.", command: { type: "refreshInfra" }, category: "Diagram", keywords: "docker kubernetes proxmox terraform compose portainer reimport sync", help: "import", short: "Refresh infrastructure" });
def({ id: "data.statusDots", title: "Show status dots", description: "A colored dot on every shape with a status property (up, down, warning).", command: { type: "addBadge", kind: "dot", key: "status" }, category: "Diagram", keywords: "badge indicator health", help: "data", short: "Status dots" });
def({ id: "data.vlanBadges", title: "Show VLAN badges", description: "A VLAN pill on every shape with a vlan property.", command: { type: "addBadge", kind: "text", key: "vlan" }, category: "Diagram", keywords: "badge pill tag", help: "data", short: "VLAN badges" });
def({ id: "data.clearBadges", title: "Remove badges", description: "Remove data badges from the drawing.", command: { type: "clearBadges" }, category: "Diagram", keywords: "badge clear indicator dot", help: "data", short: "Remove badges" });
def({ id: "data.showIp", title: "Show IP under labels", description: "Add %ip% to labels so each shape shows its IP address property.", command: { type: "labelProperty", key: "ip" }, category: "Diagram", keywords: "placeholder address label property", help: "data", short: "IP under labels" });
def({ id: "data.showHostname", title: "Show hostname under labels", description: "Add %hostname% to labels so each shape shows its hostname property.", command: { type: "labelProperty", key: "hostname" }, category: "Diagram", keywords: "placeholder host label property", help: "data", short: "Hostname under labels" });
def({ id: "data.document", title: "Generate documentation", description: "Write a Markdown document of the drawing (inventory, connections) with its picture, without Claude.", command: { type: "exportDoc" }, category: "Diagram", keywords: "document markdown readme export", help: "claude", short: "Generate documentation" });

// ---------------------------------------------------------------- Diagram: trace, flows, actions
def({ id: "trace.dependencies", title: "Trace dependencies", description: "Highlight what the selection reaches and what reaches it; the rest dims. Run again to stop.", command: { type: "trace" }, category: "Diagram", shortcut: "trace", needs: "selection", keywords: "path upstream downstream impact blast radius reach what breaks", help: "trace", short: "Dependencies" });
def({ id: "trace.path", title: "Trace path between two nodes", description: "Highlight every path between the two selected nodes.", command: { type: "tracePath" }, category: "Diagram", needs: "pair", keywords: "route between connected from to", help: "trace", short: "Path between two nodes" });
def({ id: "trace.saveAsFlow", title: "Save trace as flow", description: "Keep the current trace as a flow you can play back step by step.", command: { type: "saveTraceAsFlow" }, category: "Diagram", keywords: "story steps", help: "flows", short: "Save as flow" });
def({ id: "flow.panel", title: "Flows", description: "The Flows panel: story steps that walk through the diagram, one highlight at a time.", command: { type: "toggleFlows" }, category: "Diagram", check: "panel:flows", keywords: "story walkthrough steps tour scenario narrative", help: "flows", short: "Flows panel" });
def({ id: "flow.play", title: "Play flow", description: "Play the flow: each step highlights part of the diagram with a caption.", command: { type: "playFlow" }, category: "Diagram", keywords: "story playback walkthrough present", help: "flows", short: "Play" });
def({ id: "flow.sequence", title: "Show flow as sequence diagram", description: "Draw the flow as a sequence diagram beside the drawing; it redraws when the flow changes.", command: { type: "sequenceFromFlow" }, category: "Diagram", keywords: "uml lifeline messages interaction timeline", help: "flows", short: "As sequence diagram" });
def({ id: "action.set", title: "Set click action…", description: "Make a shape do something when clicked: open a page, a drawing, a link, toggle a layer or play a flow.", command: { type: "clickAction" }, category: "Diagram", needs: "selection", keywords: "hotspot interactive prototype drill down on click presentation html", help: "actions", short: "Set…" });
def({ id: "action.run", title: "Run click action", description: "Do what the selected shape's click action does (same as ⌘-click).", command: { type: "runClickAction" }, category: "Diagram", needs: "selection", keywords: "hotspot trigger test", help: "actions", short: "Run" });
def({ id: "action.clear", title: "Remove click action", description: "Remove the selected shape's click action.", command: { type: "clearClickAction" }, category: "Diagram", needs: "selection", keywords: "hotspot delete", help: "actions", short: "Remove" });

// ---------------------------------------------------------------- Diagram: measure, stencils, lint
def({ id: "measure.scale", title: "Drawing scale…", description: "Set what a distance means in real life (e.g. 100 px = 1 m) for floor plans and cable runs.", command: { type: "drawingScale" }, category: "Diagram", keywords: "units metres meters feet floor plan real size", help: "measure", short: "Drawing scale…" });
def({ id: "measure.lines", title: "Measure selected lines", description: "Add up the length of the selected lines in the drawing's scale.", command: { type: "measureLines" }, category: "Diagram", needs: "selection", keywords: "length distance cable run sum total", help: "measure", short: "Measure selected lines" });
def({ id: "stencil.save", title: "Save as stencil…", description: "Save the selection to your stencil library, with a name and a collection.", command: { type: "saveStencil" }, category: "Diagram", needs: "selection", keywords: "library reuse icon", help: "stencils", short: "Save as stencil…" });
def({ id: "stencil.quickSave", title: "Quick save as stencil", description: "Save the selection to your stencil library straight away, named after its text.", command: { type: "quickSaveStencil" }, category: "Diagram", shortcut: "quickSaveStencil", registerKey: true, needs: "selection", keywords: "library reuse icon", help: "stencils", short: "Quick save as stencil" });

// ---------------------------------------------------------------- View
def({ id: "view.stencils", title: "Stencils", description: "The stencil library panel: icons and shapes to drag in.", command: { type: "toggleStencils" }, category: "View", shortcut: "stencils", registerKey: true, check: "panel:stencils", keywords: "library icons panel", help: "stencils" });
def({ id: "view.pages", title: "Pages", description: "The pages panel: every frame of the drawing, to jump to, rename and reorder.", command: { type: "togglePages" }, category: "View", shortcut: "pages", check: "panel:pages", keywords: "frames navigator slides panel", help: "pages" });
def({ id: "view.layers", title: "Layers", description: "The layers panel: hide, lock and tag parts of the drawing (physical, logical, notes…).", command: { type: "toggleLayers" }, category: "View", shortcut: "layers", check: "panel:layers", keywords: "layer hide show lock tags filter visibility panel", help: "layers" });
def({ id: "view.minimap", title: "Minimap", description: "A small overview of the whole drawing to pan and zoom with.", command: { type: "toggleMinimap" }, category: "View", shortcut: "minimap", check: "panel:minimap", keywords: "overview navigator thumbnail map", help: "canvas" });
def({ id: "view.lint", title: "Diagram check", description: "Lists problems in the diagram (overlapping arrows, unconnected shapes, off-palette colors) with one-click fixes.", command: { type: "toggleLint" }, category: "View", shortcut: "lint", check: "panel:lint", keywords: "lint check problems review overlap unconnected fix", help: "lint" });
def({ id: "view.code", title: "Diagram as code", description: "Edit the diagram as text (YAML, Mermaid, D2); the drawing follows.", command: { type: "toggleCodePane" }, category: "View", shortcut: "codePane", check: "panel:code", keywords: "code yaml mermaid text editor spec d2 structurizr source", help: "code" });
def({ id: "view.pinPanel", title: "Keep style panel open", description: "The style panel stays open even with nothing selected.", command: { type: "togglePinPanel" }, category: "View", check: "panel:pinned", keywords: "pin sidebar colors properties", help: "styles" });
def({ id: "view.grid", title: "Grid", description: "Show the grid and snap to it.", command: { type: "toggleGrid" }, category: "View", shortcut: "grid", check: "grid", keywords: "lines dots snap background", help: "canvas" });
def({ id: "view.gridSettings", title: "Grid settings…", description: "Grid size, color and strength.", command: { type: "gridSettings" }, category: "View", keywords: "spacing color opacity major minor", help: "canvas" });
def({ id: "view.rulers", title: "Rulers", description: "Rulers along the canvas edges; drag from them to make guide lines.", command: { type: "toggleRulers" }, category: "View", check: "rulers", keywords: "measure guides units", help: "canvas" });
def({ id: "view.clearGuides", title: "Remove all guide lines", description: "Remove the guide lines dragged from the rulers.", command: { type: "clearGuides" }, category: "View", keywords: "guides delete clear rulers", help: "canvas" });
def({ id: "view.pageView", title: "Print layout", description: "Show paper sheets (A4, Letter…) with margins, to see how the drawing prints and exports to PDF.", command: { type: "togglePageView" }, category: "View", check: "pageView", keywords: "page view paper sheets a4 letter print pdf margins", help: "canvas" });
def({ id: "view.arrangePanel", title: "Rearrange panel sections", description: "Drag the style panel's sections into the order you like.", command: { type: "arrangePanel" }, category: "View", keywords: "properties sidebar sections drag reorder", help: "styles" });
def({ id: "view.resetPanel", title: "Reset panel section order", description: "Put the style panel's sections back in their default order.", command: { type: "setSetting", patch: { panelOrder: [] } }, category: "View", keywords: "properties sidebar sections default", help: "styles" });
def({ id: "view.present", title: "Start presentation", description: "Show the drawing's frames as slides, full screen.", command: { type: "present" }, category: "View", shortcut: "present", keywords: "slides fullscreen present show pages", help: "present" });
for (const t of ["system", "light", "dark"] as const) {
  def({ id: `view.theme.${t}`, title: `App theme: ${t}`, description: t === "system" ? "Follow the system's light or dark mode." : `Use the ${t} app theme.`, command: { type: "setSetting", patch: { theme: t } }, category: "View", check: `theme:${t}`, keywords: "appearance dark light mode", short: t[0].toUpperCase() + t.slice(1) });
}

// ---------------------------------------------------------------- Claude
def({ id: "claude.ask", title: "Ask Claude…", description: "Tell Claude what to draw or change, in your own words. It edits the drawing live; every change can be undone.", command: { type: "askClaude" }, category: "Claude", shortcut: "askClaude", keywords: "ai prompt agent assistant chat request change edit", help: "claude" });
def({ id: "claude.tidy", title: "Tidy with Claude", description: "Claude arranges the diagram by meaning: entry points first, data stores last, peers in rows.", command: { type: "tidyWithClaude" }, category: "Claude", keywords: "ai clean up arrange layout smart", help: "claude" });
def({ id: "claude.polish", title: "Polish with Claude", description: "Claude restyles the diagram: colors by role, fills, strokes, shadows and arrow kinds. Nothing moves.", command: { type: "polishWithClaude" }, category: "Claude", keywords: "ai restyle pretty beautify design colors shadow look", help: "claude" });
def({ id: "claude.imageToDiagram", title: "Rebuild picture as diagram…", description: "Claude rebuilds the selected picture (photo, sketch, screenshot) as an editable diagram beside it.", command: { type: "imageToDiagram" }, category: "Claude", shortcut: "imageToDiagram", keywords: "ai image photo whiteboard sketch screenshot convert recognize ocr", help: "claude" });
def({ id: "claude.document", title: "Document this diagram…", description: "Claude explains the diagram in a document: flows, dependencies, single points of failure.", command: { type: "documentDiagram" }, category: "Claude", keywords: "ai explain describe docs markdown readme spof", help: "claude" });
for (const m of ASK_MODELS) {
  def({ id: `claude.model.${m}`, title: `Claude model: ${ASK_MODEL_LABELS[m]}`, description: `Ask Claude uses ${ASK_MODEL_LABELS[m]}.`, command: { type: "setSetting", patch: { model: m } }, category: "Claude", check: `model:${m}`, keywords: "ai model sonnet opus haiku", help: "claude", short: ASK_MODEL_LABELS[m] });
}
def({ id: "claude.showActivity", title: "Show what Claude changes", description: "Outline each element Claude adds or changes for a moment.", command: { type: "toggleSetting", key: "claudeActivity" }, category: "Claude", check: "claudeActivity", keywords: "flash highlight outline activity mcp", help: "claude" });
def({ id: "claude.follow", title: "Follow Claude's changes", description: "Scroll to what Claude is changing.", command: { type: "toggleSetting", key: "claudeFollow" }, category: "Claude", check: "claudeFollow", keywords: "scroll zoom view activity", help: "claude" });
def({ id: "claude.setup", title: "Command line & Claude Code…", description: "Install the mydraw command and connect Claude Code, so Claude can draw from your terminal.", command: { type: "setup" }, category: "Claude", keywords: "install cli terminal mcp connect register", help: "claude" });

// ---------------------------------------------------------------- Settings
def({ id: "settings.open", title: "Settings…", description: "All of mydraw's settings in one place.", command: { type: "settings" }, category: "Settings", shortcut: "settings", registerKey: true, keywords: "preferences options configure", help: "settings" });
def({ id: "settings.fonts", title: "Fonts…", description: "Add fonts (handwriting, comic, professional) from the catalog or your computer.", command: { type: "fonts" }, category: "Settings", keywords: "typeface handwriting download google install", help: "fonts" });
def({ id: "settings.quickConnect", title: "Quick connect shortcuts…", description: "Choose which keys and clicks the + handles use to add connected shapes.", command: { type: "quickConnectSettings" }, category: "Settings", keywords: "keyboard modifiers click handle plus arrow link rebind", help: "quick-connect" });
def({ id: "settings.spellcheck", title: "Check spelling", description: "Underline misspelled words while you type.", command: { type: "toggleSetting", key: "spellcheck" }, category: "Settings", check: "spellcheck", keywords: "spelling dictionary" });
def({ id: "settings.updates", title: "Check for updates automatically", description: "Look for a new mydraw version on start.", command: { type: "toggleSetting", key: "updates" }, category: "Settings", check: "updates", keywords: "update upgrade" });
def({ id: "settings.tips", title: "Show tips", description: "Now and then, a short tip about a feature that fits what you're doing.", command: { type: "toggleSetting", key: "tips" }, category: "Settings", check: "tips", keywords: "did you know hints help" , help: "getting-started" });

// ---------------------------------------------------------------- Help
def({ id: "help.center", title: "Help Center…", description: "Searchable help for every feature, with a Try it button for each.", command: { type: "help" }, category: "Help", shortcut: "help", registerKey: true, keywords: "help guide manual docs how do i what can it do features", help: "getting-started" });
def({ id: "help.tour", title: "Getting started tour", description: "A one-minute tour of the toolbar, stencils, quick connect, the palette and Ask Claude.", command: { type: "tour" }, category: "Help", keywords: "intro onboarding walkthrough tutorial first", help: "getting-started" });
def({ id: "help.shortcuts", title: "Keyboard shortcuts…", description: "Every mydraw shortcut in one list.", command: { type: "help", topic: "shortcuts" }, category: "Help", keywords: "keys hotkeys", help: "shortcuts" });
def({ id: "help.excalidraw", title: "Drawing tool shortcuts…", description: "Excalidraw's own shortcuts: drawing tools, zoom, editing.", command: { type: "excalidrawHelp" }, category: "Help", keywords: "excalidraw keys tools hotkeys", help: "shortcuts" });
def({ id: "help.whatsNew", title: "What's new…", description: "What changed in this version of mydraw.", command: { type: "whatsNew" }, category: "Help", keywords: "release notes changelog version", help: "getting-started" });
def({ id: "help.sample", title: "Open sample drawing", description: "A drawing that shows zones, components, layers, flows and click actions, with notes on how to try each.", command: { type: "sampleDrawing" }, category: "Help", keywords: "example demo tour", help: "getting-started" });
def({ id: "help.palette", title: "Search commands…", description: "Find any command, stencil, template or element by typing.", command: { type: "commandPalette" }, category: "Help", shortcut: "paletteAlways", keywords: "command palette find search", help: "palette" });
def({ id: "help.checkUpdates", title: "Check for updates…", description: "Look for a newer mydraw.", command: { type: "checkUpdates" }, category: "Help", keywords: "update upgrade new version release" });

// ---------------------------------------------------------------- templates (palette rows)
for (const t of TEMPLATES) {
  def({ id: `template.${t.name}`, title: `Template: ${t.title}`, description: t.description, command: { type: "applyTemplate", name: t.name }, category: "Insert", keywords: `${t.name} diagram starter`, help: "templates" });
}

/** The align / distribute buttons of Excalidraw's own panel (web/src/arrange.ts). */
export type ArrangeAction =
  | "Align left"
  | "Center horizontally"
  | "Align right"
  | "Align top"
  | "Center vertically"
  | "Align bottom"
  | "Distribute horizontally"
  | "Distribute vertically";

export const COMMANDS: readonly CommandDef[] = C;

/** What the page knows and the menu bar can't: open panels, the drawing's line jumps, the selection. */
export interface UiState {
  selection: SelectionInfo;
  checks: Partial<Record<CheckKey, boolean>>;
}

export const DEFAULT_UI_STATE: UiState = { selection: NO_SELECTION, checks: {} };

const PAGE_CHECKS = new Set<string>(["panel:stencils", "panel:pages", "panel:lint", "panel:minimap", "panel:layers", "panel:code", "panel:pinned", "panel:flows", "drawing:jumps", "selection:pinned"]);

/** A UiState from the page (untrusted IPC), with only known keys of the right types. */
export function normalizeUiState(raw: unknown): UiState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const sel = (r.selection && typeof r.selection === "object" ? r.selection : {}) as Record<string, unknown>;
  const selection = { ...NO_SELECTION };
  for (const k of Object.keys(NO_SELECTION) as (keyof SelectionInfo)[]) {
    const v = sel[k];
    if (typeof NO_SELECTION[k] === "number" && typeof v === "number" && Number.isFinite(v)) (selection[k] as number) = Math.max(0, Math.min(1e6, Math.floor(v)));
    else if (typeof NO_SELECTION[k] === "boolean" && typeof v === "boolean") (selection[k] as boolean) = v;
  }
  const checks: UiState["checks"] = {};
  if (r.checks && typeof r.checks === "object") {
    for (const [k, v] of Object.entries(r.checks as Record<string, unknown>)) if (PAGE_CHECKS.has(k) && typeof v === "boolean") checks[k as CheckKey] = v;
  }
  return { selection, checks };
}

/** Whether a check mark is on, from the settings or (for panels, the drawing and the selection) the page. */
export function isChecked(key: CheckKey, settings: Settings | null, ui: UiState): boolean {
  if (key.startsWith("theme:")) return settings?.theme === key.slice(6);
  if (key.startsWith("style:")) return settings?.drawingStyle === key.slice(6);
  if (key.startsWith("model:")) return settings?.askClaude.model === key.slice(6);
  switch (key) {
    case "autosave":
      return !!settings?.autosave;
    case "recognizeShapes":
      return !!settings?.recognizeShapes;
    case "spellcheck":
      return !!settings?.spellcheck.enabled;
    case "updates":
      return !!settings?.updates.check;
    case "tips":
      return !!settings?.help.tips;
    case "grid":
      return !!settings?.grid.enabled;
    case "rulers":
      return !!settings?.rulers;
    case "pageView":
      return !!settings?.pageView.enabled;
    case "claudeActivity":
      return !!settings?.askClaude.showActivity;
    case "claudeFollow":
      return !!settings?.askClaude.follow;
    default:
      return !!ui.checks[key];
  }
}

/** The settings change a toggleSetting command makes. */
export function toggledSetting(key: SettingToggle, s: Settings): Partial<Settings> {
  switch (key) {
    case "autosave":
      return { autosave: !s.autosave };
    case "recognizeShapes":
      return { recognizeShapes: !s.recognizeShapes };
    case "spellcheck":
      return { spellcheck: { ...s.spellcheck, enabled: !s.spellcheck.enabled } };
    case "updates":
      return { updates: { ...s.updates, check: !s.updates.check } };
    case "tips":
      return { help: { ...s.help, tips: !s.help.tips } };
    case "claudeActivity":
      return { askClaude: { ...s.askClaude, showActivity: !s.askClaude.showActivity } };
    case "claudeFollow":
      return { askClaude: { ...s.askClaude, follow: !s.askClaude.follow } };
  }
}

/** The settings change a setSetting command makes. */
export function patchedSetting(patch: SettingPatch, s: Settings): Partial<Settings> {
  if ("model" in patch) return { askClaude: { ...s.askClaude, model: patch.model } };
  return patch;
}
const BY_ID = new Map(C.map((c) => [c.id, c]));

export function command(id: string): CommandDef {
  const c = BY_ID.get(id);
  if (!c) throw new Error(`unknown command ${id}`);
  return c;
}

export const hasCommand = (id: string) => BY_ID.has(id);

/** The first command that runs this MenuCommand (to find a shortcut or description for it). */
export function commandFor(cmd: MenuCommand): CommandDef | undefined {
  const key = JSON.stringify(cmd);
  return C.find((c) => JSON.stringify(c.command) === key);
}

// Words a menu bar title keeps in lower case (Apple's style guide), unless first or last.
const MINOR = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "of", "on", "or", "the", "to", "with", "via"]);

/** "Fit zone to contents" -> "Fit Zone to Contents" (menu bar style). Words in caps and "mydraw" stay as they are. */
export function titleCase(text: string): string {
  const words = text.split(" ");
  return words
    .map((w, i) => {
      if (!w || w === "mydraw" || /[A-Z]/.test(w.slice(1)) || /^[^a-z]/.test(w)) return w;
      if (i > 0 && i < words.length - 1 && MINOR.has(w)) return w;
      return w[0].toUpperCase() + w.slice(1);
    })
    .join(" ");
}

/** An Electron accelerator for a shortcut written the Mac way ("⇧⌥⌘P" -> "Alt+CmdOrCtrl+Shift+P"), or undefined for ranges like "⌘1–9". */
export function toAccelerator(shortcut: string): string | undefined {
  const MOD: Record<string, string> = { "⌃": "Ctrl", "⌘": "CmdOrCtrl", "⌥": "Alt", "⇧": "Shift" };
  const KEY: Record<string, string> = { "↵": "Enter", "⇥": "Tab", "←": "Left", "→": "Right", "↑": "Up", "↓": "Down", "?": "?", "/": "/" };
  let i = 0;
  const mods: string[] = [];
  while (i < shortcut.length && MOD[shortcut[i]]) mods.push(MOD[shortcut[i++]]);
  const key = shortcut.slice(i);
  if (!key || /[–/]/.test(key) && key.length > 1) return undefined;
  return [...mods, KEY[key] ?? key.toUpperCase()].join("+");
}
