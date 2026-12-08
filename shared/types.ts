import type { PageViewSettings } from "./canvasGuides";
import type { SelectPickId } from "./selectWhere";
import type { SizeDimension } from "./arrange";
import type { LayoutKindId } from "./layoutKinds";
import type { AgentCommand, AgentReply } from "./agent";
import type { EmbeddedFonts, FontCategory, FontEntry } from "./fonts";
import type { LibraryIndex } from "./library";
import type { GridSettings } from "./grid";
import type { QuickConnectSettings } from "./quickBindings";
import type { CaptionFontMode, IconSketchLook, IconStyleSetting } from "./iconSketch";
import type { UpdateAction, UpdateStatus } from "./update";
import type { InstallTarget, SetupAction, SetupStatus } from "./setup";
import type { AskEvent, AskModel, AskRequest, AskSettings } from "./askClaude";
import type { ArrangeAction, UiState } from "./commands";

// Types shared by the Electron main process, the preload bridge and the renderer.

export type ThemeSetting = "system" | "light" | "dark";
export type DrawingStyle = "clean" | "sketch";

export interface Settings {
  theme: ThemeSetting;
  /** Default element style (roughness, font, edges) applied to every drawing. */
  drawingStyle: DrawingStyle;
  /** Save file-backed drawings to disk automatically after edits. */
  autosave: boolean;
  /** Most recent first, absolute paths. */
  recentFiles: string[];
  /** Stencil library folder; null means the default (~/Documents/mydraw/Library). */
  libraryPath: string | null;
  /** Per file (absolute path): also write a PNG or SVG next to the .excalidraw file on every save. */
  autoExport: Record<string, "png" | "svg">;
  /** Quick connect: which modifier + click does what, and the link-mode keys (see shared/quickBindings.ts). */
  quickConnect: QuickConnectSettings;
  /** Layout grid overlay (see shared/grid.ts). Global, not per drawing. */
  grid: GridSettings;
  /** Order of the properties panel sections, top first (see shared/panelOrder.ts). Empty = native order. */
  panelOrder: string[];
  /** New stencils/icons: hand-drawn in Sketch ("auto"), always original, or always hand-drawn. */
  iconStyle: IconStyleSetting;
  /** How new hand-drawn icons are drawn (seed fixed at 1, so an icon looks the same every time). */
  iconSketch: IconSketchLook;
  /** Font of the name under inserted icons (see shared/iconSketch.ts captionFontName). */
  captionFont: CaptionFontMode;
  /** The hand font captions use ("Excalifont", "Caveat", ...). */
  captionHandFont: string;
  /** In-app updates (app/src/updater.ts): automatic daily check, last check time, a version the user skipped. */
  updates: UpdateSettings;
  /** The "Set up mydraw" window was shown once (installed app, first launch). */
  setupShown: boolean;
  /** Ask Claude box (Phase 10): the model `claude -p` runs with. */
  askClaude: AskSettings;
  /** Spellcheck while typing labels and text (Chromium's spellchecker; see shared/spellcheck.ts). */
  spellcheck: SpellcheckSettings;
  /** Page view: the sheets a PDF at actual size would use, drawn behind the shapes (shared/canvasGuides.ts). */
  pageView: PageViewSettings;
  /** Rulers along the top and left of the canvas (drag out of them for guide lines). */
  rulers: boolean;
  /** Sketch cleanup (item 18): turn a clear pen stroke into its shape as soon as it is drawn. */
  recognizeShapes: boolean;
  /** Help and discovery: tips while working, the getting-started tour, the What's new dialog. */
  help: HelpSettings;
}

export interface HelpSettings {
  /** "Did you know?" tips while working (shared/tips.ts). */
  tips: boolean;
  /** The getting-started tour was finished or skipped (it opens once on a new install). */
  tourDone: boolean;
  /** Tips already shown, so each shows once. */
  seenTips: string[];
  /** The version What's new was last shown for (null = never: a new install doesn't get it). */
  lastVersion: string | null;
}

/** Settings a menu check mark turns on and off (MenuCommand toggleSetting). */
export type SettingToggle = "autosave" | "recognizeShapes" | "spellcheck" | "updates" | "tips" | "claudeActivity" | "claudeFollow";

/** Settings a menu radio item sets (MenuCommand setSetting). */
export type SettingPatch = { theme: ThemeSetting } | { drawingStyle: DrawingStyle } | { model: AskModel } | { panelOrder: [] };

export interface SpellcheckSettings {
  enabled: boolean;
  /** Languages like "en-US"; empty = the system's. Used where Chromium has its own dictionaries (not macOS, which uses the system's). */
  languages: string[];
}

export interface UpdateSettings {
  check: boolean;
  /** ms since epoch; 0 = never. */
  lastCheck: number;
  skipped: string | null;
}

/** What an import built (see shared/importers.ts). */
export interface ImportSummary {
  nodes?: number;
  edges?: number;
  warnings: string[];
}

/** Outcome of following a drill-down link (see shared/links.ts). */
export type LinkResult = { type: "opened"; files: OpenedFile[] } | { type: "external" } | { type: "error"; message: string };

export interface OpenedFile {
  path: string;
  content: string;
}

export interface RecoveryEntry {
  tabId: string;
  /** Path of the file the tab was backed by, or null for an untitled drawing. */
  filePath: string | null;
  title: string;
  content: string;
  savedAt: number;
  /** Set by main: hash of the file as this app last read or wrote it when the entry was written. */
  baseHash?: string;
  /** Set by main when listing: the file changed on disk after the entry was written (it is the conflict). */
  diskChanged?: OpenedFile;
}

/** A font of the download catalog (Google Fonts via Fontsource; see app/src/fonts.ts). */
export interface CatalogFont {
  id: string;
  family: string;
  category: FontCategory;
  /** The catalog's own category: sans-serif, serif, display, handwriting, monospace. */
  style: string;
  weights: number[];
  license: string;
}

export interface PackStatus {
  id: string;
  title: string;
  description: string;
  approxMB: number;
  license: string;
  installed: boolean;
  /** "drawio" = one of draw.io's shape libraries; absent = an official icon package. */
  source?: "drawio";
}

export interface SaveStencilPayload {
  collection: string;
  name: string;
  tags: string[];
  elements: unknown[];
  files: Record<string, unknown>;
}

export type UnsavedChoice = "save" | "discard" | "cancel";

export type ExportExtension = "png" | "jpg" | "webp" | "svg" | "html" | "pdf" | "pptx" | "drawio" | "mmd" | "csv" | "md" | "excalidrawlib";

export interface ExportFileRequest {
  defaultName: string;
  extension: ExportExtension;
  data: ArrayBuffer | string;
}

/** One file per frame: the user picks a folder, files are named after the frames. */
export interface ExportFilesRequest {
  files: { name: string; extension: ExportExtension; data: ArrayBuffer | string }[];
}

export interface AutoExportRequest {
  /** The .excalidraw file the image belongs to (must have been opened or saved by the user). */
  path: string;
  extension: "png" | "svg";
  data: ArrayBuffer | string;
}

/** "Document this diagram" (item 16): <stem>.md + <stem>.svg. */
export interface DocSaveRequest {
  /** The saved drawing: with a path the user opened or saved, the files go beside it (<drawing>.md/.svg). Null = save dialog. */
  drawingPath: string | null;
  /** Default file name (without extension) for the dialog. */
  defaultName: string;
  /** Markdown whose image link is DOC_IMAGE_TOKEN (shared/docExport.ts). */
  markdown: string;
  svg: string;
}

export interface ClipboardRequest {
  text?: string;
  png?: ArrayBuffer;
}

/** Row / column ops on a table cell (context menu, palette). */
/** Zone ops on the selected zone (context menu, palette). */
export type ZoneOpId = "rename" | "kind" | "fit" | "selectContents" | "remove" | "fold";

export type TableOpId = "rowAbove" | "rowBelow" | "colLeft" | "colRight" | "deleteRow" | "deleteCol" | "toggleHeader";

/** Commands sent from native menus to the renderer. */
export type MenuCommand =
  | { type: "new" }
  | { type: "open" }
  | { type: "save" }
  | { type: "saveAs" }
  | { type: "export" }
  /** File → Print: the PDF export's pages through the system print dialog. */
  | { type: "print" }
  /** File → Save as template…: the whole drawing into My Templates (a stencil collection). */
  | { type: "saveTemplate" }
  | { type: "copyAs"; format: "png" | "svg" | "mermaid" }
  | { type: "closeTab" }
  | { type: "nextTab" }
  | { type: "prevTab" }
  | { type: "selectTab"; index: number }
  // In-app menu only:
  | { type: "openRecent"; path: string }
  | { type: "clearRecent" }
  | { type: "toggleStencils" }
  | { type: "saveStencil" }
  | { type: "quickSaveStencil" }
  | { type: "copyLook" }
  | { type: "pasteLook" }
  | { type: "findReplace" }
  | { type: "togglePages" }
  | { type: "toggleLint" }
  | { type: "togglePinPanel" }
  | { type: "togglePin" }
  /** Path tracing (item 28): trace the selection's dependencies (again = end the trace). */
  | { type: "trace" }
  /** Path tracing: every path between the two selected nodes. */
  | { type: "tracePath" }
  /** Flows (item 29): the Flows panel (on / off). */
  | { type: "toggleFlows" }
  /** Flows: play a flow of the active drawing (default: the one picked in the panel, else the first). */
  | { type: "playFlow"; flowId?: string }
  /** Sequence view (item 30): draw a flow as a sequence diagram in a frame beside the drawing. */
  | { type: "sequenceFromFlow"; flowId?: string }
  /** Flows: the trace shown as a new flow. */
  | { type: "saveTraceAsFlow" }
  /** Components (item 19): the selection becomes a component (asks for a name). */
  | { type: "createComponent" }
  /** Components: edit the component of the selected instance in place. */
  | { type: "editComponent" }
  /** Components: the selected instances become plain shapes. */
  | { type: "detachInstance" }
  /** Components: select every instance of the selected instance's component. */
  | { type: "selectInstances" }
  /** Tables (item 20): a new 3 x 3 table in the middle of the view. */
  | { type: "insertTable"; rows?: number; cols?: number }
  /** Zones by hand: arm the Zone tool (drag a box on the canvas) for a kind (default vpc). */
  | { type: "drawZone"; kind?: string }
  /** Zones: a zone around the selected shapes. */
  | { type: "zoneAround"; kind?: string }
  /** Zones: on the selected zone. */
  | { type: "zoneOp"; op: ZoneOpId; kind?: string }
  /** Collapsible zones (item 23): unfold every folded zone. */
  | { type: "unfoldZones" }
  /** Swimlanes (item 24): insert a pool with lanes (rows = horizontal, columns = vertical). */
  | { type: "insertSwimlanes"; orientation?: "horizontal" | "vertical"; lanes?: number }
  /** Swimlanes: on the selected lane (or the last lane of the selected pool). */
  | { type: "laneOp"; op: "addBefore" | "addAfter" | "delete" | "moveBack" | "moveForward" | "rename" }
  /** Tables: a row / column op on the selected cell (or the whole selected table). */
  | { type: "tableOp"; op: TableOpId }
  /** Tables: copy the selected table as CSV or Markdown. */
  | { type: "copyTable"; format: "csv" | "markdown" }
  /** Inventory dialog: the inventory rows as a table on the canvas. */
  | { type: "inventoryTable"; ids?: string[] }
  | { type: "labelProperty"; key: string }
  | { type: "layoutAs"; kind: LayoutKindId }
  | { type: "selectWhere"; pick: SelectPickId }
  | { type: "matchSize"; dimension: SizeDimension }
  | { type: "editStyle" }
  | { type: "saveNamedVersion" }
  | { type: "drafts" }
  | { type: "clickAction" }
  | { type: "runClickAction" }
  | { type: "clearClickAction" }
  | { type: "newDraft" }
  | { type: "applyDraft" }
  | { type: "discardDraft" }
  | { type: "replaceShape" }
  | { type: "toggleMinimap" }
  /** Layers panel (item 22). */
  | { type: "toggleLayers" }
  | { type: "toggleCodePane" }
  | { type: "togglePageView" }
  /** Line jumps at every crossing in the active drawing (shared/lineJumps.ts): toggle, or set a style ("none" = off). */
  | { type: "toggleJumpsEverywhere" }
  | { type: "jumpsEverywhere"; style: "arc" | "gap" | "none"; size?: number }
  | { type: "toggleRulers" }
  | { type: "clearGuides" }
  | { type: "drawingScale" }
  /** Master page dialog (item 21). */
  | { type: "masterPage" }
  | { type: "conditionalFormatting" }
  | { type: "dataSources" }
  | { type: "refreshInfra" }
  | { type: "addBadge"; kind: "dot" | "text" | "progress"; key: string }
  | { type: "clearBadges" }
  | { type: "dimensionLine" }
  | { type: "measureLines" }
  | { type: "inventory" }
  | { type: "quickConnectSettings" }
  | { type: "fonts" }
  | { type: "toggleBold" }
  | { type: "toggleItalic" }
  | { type: "toggleGrid" }
  | { type: "gridSettings" }
  | { type: "snapToGrid" }
  | { type: "tidyLayout" }
  | { type: "relayout" }
  | { type: "nextLayout" }
  | { type: "versionHistory" }
  | { type: "present" }
  | { type: "checkUpdates" }
  | { type: "setup" }
  | { type: "askClaude" }
  | { type: "tidyWithClaude" }
  | { type: "polishWithClaude" }
  /** Item 16: Claude explains the drawing (read-only Ask run), then Save document… in the box. */
  | { type: "documentDiagram" }
  /** Item 16: the template document (no Claude) as <drawing>.md + .svg. */
  | { type: "exportDoc" }
  /**
   * Item 17: Claude rebuilds a picture as an editable diagram beside it: the selected picture, or
   * (pick, or none selected) one chosen in an open dialog and put into the drawing first.
   */
  | { type: "imageToDiagram"; pick?: boolean; focus?: string }
  /** Item 18: the selected freehand strokes (or all of them) -> shapes and bound arrows. */
  | { type: "cleanUpSketch" }
  // ----- commands added with the command registry (shared/commands.ts) -----
  /**
   * Open the palette, optionally with a query typed in ("Template: "). `newDrawing`: in a new tab
   * first, unless the current one is an empty, unsaved drawing (File → New from template).
   */
  | { type: "commandPalette"; query?: string; newDrawing?: boolean }
  /** Import dialog, optionally on its Infrastructure tab. */
  | { type: "importText"; tab?: "infra" }
  | { type: "toggleSetting"; key: SettingToggle }
  | { type: "setSetting"; patch: SettingPatch }
  /** Align / distribute (Excalidraw's own buttons). */
  | { type: "arrange"; action: ArrangeAction }
  | { type: "routeAround" }
  | { type: "linkSelection" }
  | { type: "clearLinks" }
  | { type: "addLegend" }
  | { type: "arrangePanel" }
  | { type: "applyTemplate"; name: string }
  /** Help Center, optionally at a topic. */
  | { type: "help"; topic?: string }
  | { type: "excalidrawHelp" }
  | { type: "tour" }
  | { type: "whatsNew" }
  | { type: "sampleDrawing" }
  | { type: "settings" }
  // ----- tab, page and layer right-click menus -----
  | { type: "tabOp"; op: "close" | "closeOthers" | "closeRight" | "duplicate" | "reveal" | "copyPath"; tabId: string };

export interface MydrawBridge {
  platform: string;
  isTest: boolean;
  /** In-app updates (app/src/updater.ts): the current state, changes, and the banner's buttons. */
  getUpdateStatus(): Promise<UpdateStatus>;
  onUpdateStatus(cb: (s: UpdateStatus) => void): () => void;
  updateAction(action: UpdateAction): Promise<UpdateStatus>;
  /** The close flow stopped (unsaved changes kept): an update restart is called off. */
  closeCancelled(): void;
  /** "Set up mydraw" (app/src/setup.ts): where the app runs, the `mydraw` command, Claude Code. */
  setupStatus(): Promise<SetupStatus>;
  setupAction(action: SetupAction, target?: InstallTarget): Promise<SetupStatus>;
  /** Ask Claude box (app/src/askClaude.ts): start a `claude -p` run (returns its id), cancel it, follow it. */
  askStart(req: AskRequest): Promise<number>;
  askCancel(): Promise<void>;
  /** Is Claude Code's `claude` command on this Mac (the Ask Claude box needs it)? */
  askAvailable(): Promise<boolean>;
  onAskEvent(cb: (e: AskEvent) => void): () => void;
  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  /** The user's saved style presets and themes (global, shared by every drawing). */
  getStyleLibrary(): Promise<import("./styles").StyleLibrary>;
  saveStyleLibrary(lib: import("./styles").StyleLibrary): Promise<import("./styles").StyleLibrary>;
  openDialog(): Promise<OpenedFile[]>;
  /** Files passed on the command line or via Finder before the UI was ready. */
  takePendingFiles(): Promise<OpenedFile[]>;
  /** Follow a shape's `link`: opens a web address in the browser or a .excalidraw drawing as a tab. `baseFile` = the drawing holding the link. */
  openLink(link: string, baseFile: string | null): Promise<LinkResult>;
  /** Enter or leave the window's full-screen mode (presentation mode). */
  setFullScreen(on: boolean): void;
  /** Selection and panel state, so the menu bar can grey out and check its items. */
  setUiState(state: UiState): void;
  /** The window left full screen by itself (the user did it): end the presentation. */
  onPresentationEnded(cb: () => void): () => void;
  /** Ask for a drawing to link to; returns its absolute path (nothing is opened). */
  pickDrawingForLink(): Promise<string | null>;
  /** Build a diagram from CSV / YAML / Mermaid text in the active drawing (same as the MCP `import_diagram`). */
  importDiagram(req: { format: "csv" | "yaml" | "mermaid" | "d2" | "structurizr"; text: string }): Promise<ImportSummary>;
  /** Ask for a CSV / YAML / Mermaid file; returns its text, or null if cancelled. */
  /** Image to diagram (item 17): a picture file picked in an open dialog, as a data URL. */
  pickImageFile(): Promise<{ name: string; dataUrl: string } | null>;
  pickImportFile(): Promise<{ name: string; format: "csv" | "yaml" | "mermaid" | "d2" | "structurizr" | null; text: string } | null>;
  /** Infrastructure import (item 13): pick a compose / JSON file; its absolute path, or null. */
  pickInfraFile(): Promise<string | null>;
  /** Diagram-as-code pane: rebuild a diagram from code (set_diagram_code). */
  setDiagramCode(req: { code: string; format: string; diagram?: string; adopt?: string[]; drawing?: string; relayout?: boolean }): Promise<Record<string, unknown>>;
  /** Rebuild a built diagram with its next candidate layout (build_diagram layoutChoice + 1). */
  nextLayout(req: { diagram?: string }): Promise<Record<string, unknown>>;
  /** Run import_infra (see the MCP tool) in the active drawing. */
  importInfra(req: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Live data (item 12): pick a CSV / JSON file (allowed from then on); its absolute path, or null. */
  pickDataSource(): Promise<string | null>;
  /** Read a data source (path relative to `base`, the drawing file, or an http(s) URL). */
  readDataSource(ref: string, base: string | null): Promise<{ abs: string; text: string }>;
  /** Watch a data file; "data:changed" fires with its absolute path. Returns that path. */
  watchDataSource(ref: string, base: string | null): Promise<string>;
  unwatchDataSource(abs: string): Promise<void>;
  /** An imported infrastructure source read again for status: JSON rows {id, ...properties}. */
  readInfraStatus(infra: Record<string, unknown>): Promise<string>;
  onDataChanged(cb: (abs: string) => void): () => void;
  /** Open a file from the recent list; missing files are dropped from the list. */
  openRecent(path: string): Promise<OpenedFile[]>;
  clearRecent(): Promise<void>;
  /** `auto` = an autosave (snapshots are throttled for those). */
  /** False: an autosave found the file changed by another program (a file:changed-on-disk event follows). */
  saveFile(path: string, content: string, auto?: boolean): Promise<boolean>;
  /** Version history of a saved drawing, newest first. */
  listSnapshots(path: string): Promise<import("./snapshots").SnapshotInfo[]>;
  readSnapshot(path: string, id: string): Promise<string>;
  /**
   * Snapshot `content` now (e.g. before restoring an older version, or "Save named version"). Returns
   * the snapshot id, or null when it matches the newest snapshot (with a name, that one is named).
   */
  addSnapshot(path: string, content: string, name?: string): Promise<string | null>;
  /** Name a version (null removes the name); named versions are never pruned. */
  renameSnapshot(path: string, id: string, name: string | null): Promise<void>;
  /** Keep a version from pruning (star). */
  pinSnapshot(path: string, id: string, pinned: boolean): Promise<void>;
  saveFileAs(defaultName: string, content: string): Promise<string | null>;
  exportFile(req: ExportFileRequest): Promise<string | null>;
  /** Batch export (every frame): asks for a folder, returns the written paths or null if cancelled. */
  exportFiles(req: ExportFilesRequest): Promise<string[] | null>;
  /** Write the image next to the saved drawing (auto-export on save). Returns the path written. */
  autoExportFile(req: AutoExportRequest): Promise<string>;
  /** Writes a document + its SVG (beside the drawing, or where the user picks). Null if cancelled. */
  saveDoc(req: DocSaveRequest): Promise<{ md: string; svg: string } | null>;
  /** Shows a file this app wrote (a saved document) in Finder. */
  revealFile(path: string): Promise<void>;
  copyToClipboard(req: ClipboardRequest): Promise<void>;
  /** Print an HTML document (built by shared/pdfLayout.ts) to PDF in a hidden window; returns the PDF. */
  printPdf(html: string): Promise<Uint8Array>;
  /** File → Print: the same HTML through the system print dialog; false = cancelled (or a test run). */
  printDocument(html: string): Promise<boolean>;
  writeFileForTest(path: string, data: ArrayBuffer | string): Promise<void>;
  writeRecovery(entry: RecoveryEntry): Promise<void>;
  deleteRecovery(tabId: string): Promise<void>;
  listRecovery(): Promise<RecoveryEntry[]>;
  watchFile(path: string): Promise<void>;
  unwatchFile(path: string): Promise<void>;
  /** A file that was read but could not be opened as a drawing: drop it from Open Recent. */
  forgetRecent(path: string): Promise<void>;
  askUnsaved(titles: string[]): Promise<UnsavedChoice>;
  setWindowState(state: { title: string; edited: boolean }): void;
  readyToClose(): void;
  onMenu(cb: (cmd: MenuCommand) => void): () => void;
  onOpenFiles(cb: (files: OpenedFile[]) => void): () => void;
  onFileChangedOnDisk(cb: (file: OpenedFile) => void): () => void;
  onSettingsChanged(cb: (s: Settings) => void): () => void;
  onBeforeClose(cb: () => void): () => void;

  // ----- stencil library -----
  libraryIndex(): Promise<LibraryIndex>;
  librarySetFavorite(id: string, favorite: boolean): Promise<void>;
  libraryMarkUsed(id: string): Promise<void>;
  librarySaveStencil(payload: SaveStencilPayload): Promise<string>;
  libraryImport(paths: string[], collection?: string): Promise<number>;
  libraryImportDialog(): Promise<number>;
  libraryRename(id: string, name: string): Promise<void>;
  libraryRemove(id: string): Promise<void>;
  libraryReveal(id: string): Promise<void>;
  libraryOpenFolder(): Promise<void>;
  libraryChooseFolder(): Promise<string | null>;
  libraryPacks(): Promise<PackStatus[]>;
  /** Draw draw.io stencil shapes (`shape=mxgraph.*`) of an imported file as SVG; null where it cannot. */
  drawioStencils(requests: Array<{ style: Record<string, string>; width: number; height: number }>): Promise<Array<string | null>>;
  libraryInstallPacks(ids: string[]): Promise<Array<{ pack: string; ok: boolean; count?: number; error?: string }>>;
  /** Delete an installed icon pack (only folders the downloader created). */
  libraryUninstallPack(id: string): Promise<void>;
  /** Absolute path of a dropped File (Finder drag). */
  pathForFile(file: File): string;
  onLibraryChanged(cb: (index: LibraryIndex) => void): () => void;
  onPackProgress(cb: (message: string) => void): () => void;

  // ----- fonts (app/src/fonts.ts) -----
  /** Fonts downloaded from the catalog or installed from a drawing. */
  fontsInstalled(): Promise<FontEntry[]>;
  fontCatalog(refresh?: boolean): Promise<CatalogFont[]>;
  /** Download weights (normal style) of a catalog font; returns the new entries. */
  fontInstall(id: string, weights: number[]): Promise<FontEntry[]>;
  /** Install fonts a drawing carries (EmbeddedFonts), so other drawings can use them. */
  fontInstallEmbedded(fonts: EmbeddedFonts): Promise<FontEntry[]>;
  /** Remove every installed weight of a typeface; returns the removed family names. */
  fontRemove(typeface: string): Promise<string[]>;

  // ----- agent control (MCP) -----
  onAgentCommand(cb: (cmd: AgentCommand) => void): () => void;
  agentReply(reply: AgentReply): void;
  /** Build a starter template (shared/templates.ts) in the active drawing; icons come from the library. */
  applyTemplate(name: string): Promise<void>;
}
