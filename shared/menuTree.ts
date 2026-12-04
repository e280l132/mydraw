// The menu bar, written once. app/src/menu.ts turns it into the native menu and
// web/src/AppMenu.tsx into the in-app (hamburger) menu, so both have the same menus, in the same
// order, with the same names (from shared/commands.ts). Pure.
//
// Grouping: File (documents, versions, import, export) · Edit (clipboard, selecting, find) ·
// Insert (new things on the canvas) · Format (how things look) · Arrange (where things are) ·
// Diagram (working with zones, lanes, tables, components, data, traces and flows) · View (panels
// and the canvas) · Claude · Window · Help.
import { LAYOUT_KINDS } from "./layoutKinds";
import { SELECT_PICKS } from "./selectWhere";
import { ASK_MODELS } from "./askClaude";
import { hasCommand } from "./commands";

export type NativeRole = "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll" | "togglefullscreen" | "minimize" | "front";

export type MenuNode =
  /** A command from shared/commands.ts; `short` uses its short title (inside a submenu that names the subject). */
  | { cmd: string; short?: boolean }
  | { sep: true }
  | {
      submenu: string;
      items: MenuNode[];
      /** Short help shown as the submenu's tooltip and in the in-app menu. */
      hint?: string;
      /** In the in-app menu: "inline" = its items under a small heading (the default), "chips" = one row of buttons, "skip" = left out. */
      app?: "inline" | "chips" | "skip";
    }
  /** Menu bar only (Electron roles: the system's own Undo, Copy, Full Screen…). */
  | { role: NativeRole }
  /** Filled in by the menu bar / in-app menu: Open Recent. */
  | { special: "recent" };

export interface TopMenu {
  id: string;
  label: string;
  items: MenuNode[];
}

const cmd = (id: string, short = false): MenuNode => ({ cmd: id, ...(short ? { short } : {}) });
const sep: MenuNode = { sep: true };

// Zone kinds in three short groups instead of one list of 16.
export const ZONE_KIND_GROUPS: { label: string; kinds: string[] }[] = [
  { label: "Cloud", kinds: ["vpc", "subnet-public", "subnet-private", "az", "region", "cloud", "security-group", "autoscaling"] },
  { label: "Network", kinds: ["network", "dmz", "onprem", "trust"] },
  { label: "Platform", kinds: ["cluster", "namespace", "tier", "group"] },
];

function zoneSubmenus(prefix: "zone.draw" | "zone.around" | "zone.kind"): MenuNode[] {
  return ZONE_KIND_GROUPS.map((g) => ({ submenu: g.label, items: g.kinds.map((k) => cmd(`${prefix}.${k}`, true)) }));
}

export const MENU_BAR: TopMenu[] = [
  {
    id: "file",
    label: "File",
    items: [
      cmd("file.new"),
      cmd("file.newFromTemplate"),
      cmd("file.open"),
      { special: "recent" },
      sep,
      cmd("file.save"),
      cmd("file.saveAs"),
      cmd("file.autosave"),
      sep,
      { submenu: "Versions", hint: "Snapshots of the drawing you can go back to", items: [cmd("file.saveNamedVersion", true), cmd("file.versionHistory", true)] },
      { submenu: "Drafts", hint: "Plan a change before making it", items: [cmd("file.drafts", true), cmd("file.newDraft", true), sep, cmd("file.applyDraft", true), cmd("file.discardDraft", true)] },
      sep,
      { submenu: "Import", hint: "Build a diagram from text, a picture or live infrastructure", items: [cmd("file.importText", true), cmd("file.importInfra", true), cmd("file.importPicture", true)] },
      cmd("file.export"),
      { submenu: "Copy as", app: "chips", items: [cmd("file.copyPng", true), cmd("file.copySvg", true), cmd("file.copyMermaid", true)] },
      sep,
      cmd("file.closeTab"),
    ],
  },
  {
    id: "edit",
    label: "Edit",
    items: [
      { role: "undo" },
      { role: "redo" },
      sep,
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      sep,
      { role: "selectAll" },
      { submenu: "Select", hint: "Select by type, color or zone", items: [...SELECT_PICKS.map((p) => cmd(`select.${p.id}`, true)), sep, cmd("edit.selectInstances", true)] },
      sep,
      cmd("edit.findReplace"),
      cmd("edit.replaceShape"),
      sep,
      cmd("edit.linkSelection"),
      cmd("edit.clearLinks"),
    ],
  },
  {
    id: "insert",
    label: "Insert",
    items: [
      cmd("insert.stencil"),
      cmd("insert.template"),
      sep,
      cmd("insert.table"),
      { submenu: "Zone", hint: "A tinted box whose contents move with it", items: zoneSubmenus("zone.draw"), app: "skip" },
      { submenu: "Swimlanes", hint: "A pool of lanes for a cross-functional process", items: [cmd("insert.swimlanesRows", true), cmd("insert.swimlanesColumns", true)] },
      sep,
      cmd("insert.legend"),
      cmd("insert.dimension"),
    ],
  },
  {
    id: "format",
    label: "Format",
    items: [
      cmd("format.copyLook"),
      cmd("format.pasteLook"),
      cmd("format.editStyle"),
      sep,
      cmd("format.themes"),
      cmd("format.presets"),
      { submenu: "Drawing style", hint: "How new shapes look", app: "chips", items: [cmd("format.styleClean", true), cmd("format.styleSketch", true)] },
      cmd("format.jumpsEverywhere"),
      sep,
      cmd("format.bold"),
      cmd("format.italic"),
    ],
  },
  {
    id: "arrange",
    label: "Arrange",
    items: [
      { submenu: "Align", hint: "Line up two or more shapes", items: ["alignLeft", "centerH", "alignRight", "-", "alignTop", "centerV", "alignBottom"].map((a) => (a === "-" ? sep : cmd(`arrange.${a}`, true))) },
      { submenu: "Distribute", hint: "Space three or more shapes evenly", items: [cmd("arrange.distH", true), cmd("arrange.distV", true)] },
      { submenu: "Make same size", app: "chips", items: [cmd("arrange.sameWidth", true), cmd("arrange.sameHeight", true), cmd("arrange.sameSize", true)] },
      sep,
      cmd("arrange.tidy"),
      cmd("arrange.relayout"),
      { submenu: "Lay out as", hint: "Rearrange as a flow, tree, circle, grid…", items: LAYOUT_KINDS.map((k) => cmd(`layout.${k.id}`, true)) },
      cmd("arrange.routeAround"),
      sep,
      cmd("arrange.pin"),
      cmd("arrange.snap"),
      sep,
      cmd("arrange.cleanUpSketch"),
      cmd("arrange.recognizeShapes"),
    ],
  },
  {
    id: "diagram",
    label: "Diagram",
    items: [
      {
        submenu: "Zone",
        hint: "Work with the selected zone",
        items: [
          cmd("zone.rename", true),
          cmd("zone.fit", true),
          cmd("zone.selectContents", true),
          cmd("zone.fold", true),
          cmd("zone.unfoldAll", true),
          { submenu: "Change kind", items: zoneSubmenus("zone.kind"), app: "skip" },
          sep,
          { submenu: "Put selection in zone", items: zoneSubmenus("zone.around"), app: "skip" },
          sep,
          cmd("zone.remove", true),
        ],
      },
      {
        submenu: "Lane",
        hint: "Work with the selected swimlane",
        items: [cmd("lane.addBefore", true), cmd("lane.addAfter", true), cmd("lane.moveBack", true), cmd("lane.moveForward", true), cmd("lane.rename", true), sep, cmd("lane.delete", true)],
      },
      {
        submenu: "Table",
        hint: "Work with the selected table",
        items: [cmd("table.rowAbove", true), cmd("table.rowBelow", true), cmd("table.colLeft", true), cmd("table.colRight", true), sep, cmd("table.deleteRow", true), cmd("table.deleteCol", true), sep, cmd("table.header", true), sep, cmd("table.copyCsv", true), cmd("table.copyMarkdown", true)],
      },
      {
        submenu: "Component",
        hint: "Reusable linked copies",
        items: [cmd("component.create", true), cmd("component.edit", true), cmd("component.detach", true), cmd("edit.selectInstances", true)],
      },
      cmd("component.masterPage"),
      sep,
      {
        submenu: "Data",
        hint: "Properties, live data and data-driven styling",
        items: [cmd("data.inventory", true), cmd("data.sources", true), cmd("data.rules", true), cmd("data.refreshInfra", true), sep, cmd("data.statusDots", true), cmd("data.vlanBadges", true), cmd("data.clearBadges", true), sep, cmd("data.showIp", true), cmd("data.showHostname", true), sep, cmd("data.document", true)],
      },
      {
        submenu: "Trace",
        hint: "What depends on what",
        items: [cmd("trace.dependencies", true), cmd("trace.path", true), sep, cmd("trace.saveAsFlow", true)],
      },
      {
        submenu: "Flows",
        hint: "Step-by-step stories through the diagram",
        items: [cmd("flow.panel", true), cmd("flow.play", true), cmd("flow.sequence", true)],
      },
      {
        submenu: "Click action",
        hint: "What a shape does when clicked",
        items: [cmd("action.set", true), cmd("action.run", true), cmd("action.clear", true)],
      },
      { submenu: "Measure", hint: "Real-world sizes", items: [cmd("measure.scale", true), cmd("measure.lines", true)] },
      sep,
      { submenu: "Stencil", hint: "Save the selection to your library", items: [cmd("stencil.save", true), cmd("stencil.quickSave", true)] },
    ],
  },
  {
    id: "view",
    label: "View",
    items: [
      { submenu: "Panels", items: [cmd("view.stencils"), cmd("view.pages"), cmd("view.layers"), cmd("view.minimap"), cmd("view.lint"), cmd("view.code"), cmd("flow.panel"), sep, cmd("view.pinPanel")] },
      { submenu: "Canvas", items: [cmd("view.grid"), cmd("view.gridSettings"), cmd("view.rulers"), cmd("view.clearGuides"), cmd("view.pageView")] },
      { submenu: "App theme", app: "chips", items: ["system", "light", "dark"].map((t) => cmd(`view.theme.${t}`, true)) },
      sep,
      cmd("view.present"),
      sep,
      { role: "togglefullscreen" },
    ],
  },
  {
    id: "claude",
    label: "Claude",
    items: [
      cmd("claude.ask"),
      sep,
      cmd("claude.tidy"),
      cmd("claude.polish"),
      cmd("claude.imageToDiagram"),
      cmd("claude.document"),
      sep,
      { submenu: "Model", app: "chips", items: ASK_MODELS.map((m) => cmd(`claude.model.${m}`, true)) },
      cmd("claude.showActivity"),
      cmd("claude.follow"),
      sep,
      cmd("claude.setup"),
    ],
  },
  {
    id: "help",
    label: "Help",
    items: [cmd("help.center"), cmd("help.tour"), cmd("help.shortcuts"), cmd("help.whatsNew"), cmd("help.sample"), sep, cmd("help.palette"), cmd("help.excalidraw")],
  },
];

/** Every command id the tree refers to (for tests). */
export function menuCommandIds(nodes: readonly MenuNode[] = MENU_BAR.flatMap((m) => m.items)): string[] {
  return nodes.flatMap((n) => ("cmd" in n ? [n.cmd] : "submenu" in n ? menuCommandIds(n.items) : []));
}

/** Ids in the tree that the registry doesn't have (should be none). */
export const missingMenuCommands = () => menuCommandIds().filter((id) => !hasCommand(id));
