import { setupDataSources } from "./dataSources";
import { infraStatusText } from "./infraSources";
import { BrowserWindow, ClipboardItem, app, clipboard, dialog, ipcMain, nativeTheme, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { batchFileStems, ensureExtension, siblingPath } from "../../shared/names";
import { resolveLink } from "../../shared/links";
import { importFormatForPath } from "../../shared/importers";
import { addSnapshot, listSnapshots, pinSnapshot, queueSnapshot, readSnapshot, renameSnapshot, snapshotsWritten } from "./snapshots";
import { docFiles } from "../../shared/docExport";
import type { AutoExportRequest, ClipboardRequest, DocSaveRequest, ExportExtension, ExportFileRequest, ExportFilesRequest, ImportSummary, LinkResult, OpenedFile, RecoveryEntry, Settings, UnsavedChoice } from "../../shared/types";
import {
  changedOnDisk,
  checkRecovered,
  deleteRecovery,
  listRecovery,
  readDrawing,
  unwatchDrawing,
  watchDrawing,
  writeBinary,
  writeDrawing,
  writeRecovery,
} from "./files";
import { CONTROL_FILE } from "../../shared/agent";
import { APP_ORIGIN, registerSchemes, serveApp } from "./appProtocol";
import { registerPdfIpc } from "./pdf";
import { applySpellcheck, installEditMenu } from "./spellcheck";
import { asUserAction, setupAgent } from "./agent";
import { removeControlFile, startControlServer, writeControlFile } from "./control";
import { LIBRARY_SCHEME, setupLibrary } from "./library-ipc";
import { FONT_SCHEME, setupFonts } from "./fonts";
import { buildId } from "../../shared/buildId";
import { buildMenu } from "./menu";
import { DEFAULT_UI_STATE, normalizeUiState, type UiState } from "../../shared/commands";
import { getSettings, onSettingsChanged, rememberRecent, updateSettings } from "./settings-store";
import { rendererPatch } from "../../shared/settings";
import { getStyleLibrary, saveStyleLibrary } from "./styles-store";
import { quitCancelled, setupUpdater, updateAction, updateStatus } from "./updater";
import { findClaude, setupAction, setupSetup, setupStatus } from "./setup";
import { askCancel, askShutdown, askStart } from "./askClaude";
import type { CheckIssue } from "../../shared/askClaude";
import { INSTALL_TARGETS, SETUP_ACTIONS, type InstallTarget, type SetupAction } from "../../shared/setup";
import { UPDATE_ACTIONS, type UpdateAction } from "../../shared/update";
import { APP_VERSION_LABEL } from "../../shared/appVersion";

app.setName("mydraw");

const isTest = process.env.MYDRAW_TEST === "1";
const devUrl = process.env.MYDRAW_DEV_URL;
if (process.env.MYDRAW_USER_DATA) app.setPath("userData", process.env.MYDRAW_USER_DATA);

const webRoot = path.join(app.getAppPath(), "web", "dist");

registerSchemes([
  { scheme: LIBRARY_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: FONT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let win: BrowserWindow | null = null;
let allowClose = false;
let rendererReady = false;
const pendingPaths: string[] = [];
/** Paths the renderer may write to: ones the user opened or picked in a dialog. */
const allowedPaths = new Set<string>();
let dataSources: ReturnType<typeof setupDataSources> | null = null;
/** The agent's command handler (MCP methods), once agent control is up: Ask Claude's check round lints through it. */
let agentCall: ((method: string, params: Record<string, unknown>) => Promise<unknown>) | null = null;
/** Infrastructure files the user picked or the agent named this session (item 13). */
const infraFiles = new Set<string>();

/** May the renderer have `file` read for an infrastructure import or status? Asks once otherwise. */
async function permitInfraFile(file: string): Promise<void> {
  if (infraFiles.has(file)) return;
  if (isTest || !win) throw new Error("that file was not chosen in this session");
  const ok = await dialog.showMessageBox(win, { type: "question", buttons: ["Read It", "Cancel"], defaultId: 0, cancelId: 1, message: "Read this file again?", detail: `The diagram was imported from:\n${file}` });
  if (ok.response !== 0) throw new Error("cancelled");
  infraFiles.add(file);
}

const DRAWING_FILTERS = [{ name: "Excalidraw drawing", extensions: ["excalidraw"] }];

function isDrawingPath(p: string): boolean {
  return /\.(excalidraw(\.json)?|drawio)$/i.test(p);
}

/** draw.io files are converted into a new, unsaved drawing by the renderer: never a file to save back into. */
const isDrawio = (p: string) => /\.drawio$/i.test(p);

function open(filePath: string): OpenedFile {
  const abs = path.resolve(filePath);
  const file = readDrawing(abs);
  if (isDrawio(abs)) return file; // imported, not opened: not allowed for saving, not in the recent list
  allowedPaths.add(abs);
  rememberRecent(abs);
  return file;
}

function openPaths(paths: string[]): OpenedFile[] {
  const out: OpenedFile[] = [];
  for (const p of paths) {
    try {
      out.push(open(p));
    } catch (err) {
      dialog.showErrorBox("Could not open file", `${p}\n\n${(err as Error).message}`);
    }
  }
  return out;
}

function requestOpen(paths: string[]): void {
  const drawings = paths.filter(isDrawingPath);
  if (!drawings.length) return;
  if (win && rendererReady) {
    const files = openPaths(drawings);
    if (files.length) win.webContents.send("app:open-files", files);
    if (win.isMinimized()) win.restore();
    win.focus();
  } else {
    pendingPaths.push(...drawings);
  }
}

function assertString(v: unknown, name: string): asserts v is string {
  if (typeof v !== "string" || !v) throw new Error(`${name} must be a non-empty string`);
}

/** Returns false (and drops it from the recent list) when the file no longer exists. */
function checkRecent(p: string): boolean {
  if (fs.existsSync(p)) return true;
  dialog.showErrorBox("File not found", `${p}\n\nIt has been removed from Open Recent.`);
  updateSettings({ recentFiles: getSettings().recentFiles.filter((r) => r !== p) });
  return false;
}

function clearRecent(): void {
  updateSettings({ recentFiles: [] });
  app.clearRecentDocuments();
}

// What the page last told us (selection, open panels): greys out and checks menu items.
let uiState: UiState = DEFAULT_UI_STATE;
let uiStateKey = "";

function rebuildMenu(settings: Settings): void {
  buildMenu(settings, uiState, {
    send: (cmd) => win?.webContents.send("app:menu", cmd),
    openRecent: (p) => {
      if (checkRecent(p)) requestOpen([p]);
    },
    clearRecent,
    updateSettings: (patch) => updateSettings(patch),
  });
}

function applyNativeTheme(settings: Settings): void {
  nativeTheme.themeSource = settings.theme;
}

function registerIpc(): void {
  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:update", (_e, patch: unknown) => updateSettings(rendererPatch(patch)));
  ipcMain.handle("styles:get", () => getStyleLibrary());
  ipcMain.handle("styles:save", (_e, lib: unknown) => saveStyleLibrary(lib));

  ipcMain.handle("file:open-dialog", async () => {
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Drawings (Excalidraw, draw.io)", extensions: ["excalidraw", "drawio"] },
        { name: "Excalidraw drawing", extensions: ["excalidraw"] },
        { name: "draw.io diagram", extensions: ["drawio"] },
      ],
    });
    return res.canceled ? [] : openPaths(res.filePaths);
  });

  // Drill-down links (a shape's `link`): http(s) opens in the browser, a .excalidraw path in a tab.
  // The link text comes from the drawing, so it is validated here (shared/links.ts) and nothing
  // else is ever opened.
  ipcMain.handle("link:open", async (e, link: unknown, base: unknown): Promise<LinkResult> => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    assertString(link, "link");
    const baseFile = typeof base === "string" && allowedPaths.has(base) ? base : null;
    const target = resolveLink(link, baseFile);
    if (target.kind === "error" && typeof base === "string" && base && !baseFile && !/^(https?:|file:|\/|~\/)/i.test(link.trim())) {
      return { type: "error", message: "mydraw doesn't know where this drawing is saved: save it again, then follow the link" };
    }
    if (target.kind === "error") return { type: "error", message: target.message };
    if (target.kind === "url") {
      if (!isTest) await shell.openExternal(target.url); // tests must not launch a browser
      return { type: "external" };
    }
    const abs = target.path.startsWith("~/") ? path.join(app.getPath("home"), target.path.slice(2)) : target.path;
    if (!fs.existsSync(abs)) return { type: "error", message: `Linked drawing not found: ${abs}` };
    try {
      return { type: "opened", files: [open(abs)] };
    } catch (err) {
      return { type: "error", message: `Could not open ${abs}: ${(err as Error).message}` };
    }
  });
  // Presentation mode asks for full screen (not in tests: it would resize the test window).
  // We only leave full screen if we were the ones who entered it, and if the user leaves it some
  // other way (green button, ⌃⌘F) the presentation overlay is told to end.
  let enteredFullScreen = false;
  const watched = new WeakSet<BrowserWindow>();
  ipcMain.on("ui:state", (e, raw: unknown) => {
    if (e.sender !== win?.webContents) return;
    const next = normalizeUiState(raw);
    const key = JSON.stringify(next);
    if (key === uiStateKey) return;
    uiStateKey = key;
    uiState = next;
    rebuildMenu(getSettings());
  });
  ipcMain.on("ui:set-fullscreen", (e, on: unknown) => {
    if (e.sender !== win?.webContents || typeof on !== "boolean" || isTest) return;
    const w = win;
    if (!watched.has(w)) {
      watched.add(w);
      w.on("leave-full-screen", () => {
        if (!enteredFullScreen) return;
        enteredFullScreen = false;
        if (!w.isDestroyed()) w.webContents.send("ui:presentation-ended");
      });
    }
    if (on) {
      enteredFullScreen = !w.isFullScreen();
      if (enteredFullScreen) w.setFullScreen(true);
    } else if (enteredFullScreen) {
      enteredFullScreen = false;
      w.setFullScreen(false);
    }
  });
  // Pick a drawing to link to. Returns its absolute path (nothing is opened).
  ipcMain.handle("link:pick-drawing", async (e): Promise<string | null> => {
    if (e.sender !== win?.webContents || !win) throw new Error("invalid request");
    const res = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: DRAWING_FILTERS });
    return res.canceled || !res.filePaths[0] ? null : path.resolve(res.filePaths[0]);
  });

  ipcMain.handle("file:take-pending", () => {
    rendererReady = true;
    const paths = pendingPaths.splice(0);
    return openPaths(paths);
  });

  ipcMain.handle("file:open-recent", (_e, filePath: unknown) => {
    assertString(filePath, "path");
    // Only paths that are actually in the recent list may be opened this way.
    if (!getSettings().recentFiles.includes(filePath) || !checkRecent(filePath)) return [];
    return openPaths([filePath]);
  });
  // Version history: only for drawings the user opened or saved.
  const snapshotPath = (p: unknown): string => {
    assertString(p, "path");
    if (!allowedPaths.has(p)) throw new Error("path was not opened or chosen by the user");
    return p;
  };
  // Snapshots of saves are written after the save answers (queueSnapshot): wait for them first.
  ipcMain.handle("snapshots:list", async (_e, p: unknown) => {
    const file = snapshotPath(p);
    await snapshotsWritten();
    return listSnapshots(file);
  });
  ipcMain.handle("snapshots:read", async (_e, p: unknown, id: unknown) => {
    assertString(id, "id");
    const file = snapshotPath(p);
    await snapshotsWritten();
    return readSnapshot(file, id);
  });
  ipcMain.handle("snapshots:add", async (_e, p: unknown, content: unknown, name: unknown) => {
    if (typeof content !== "string") throw new Error("content must be a string");
    const file = snapshotPath(p);
    await snapshotsWritten();
    return addSnapshot(file, content, { auto: false, name: typeof name === "string" ? name : undefined });
  });
  ipcMain.handle("snapshots:rename", async (_e, p: unknown, id: unknown, name: unknown) => {
    assertString(id, "id");
    const file = snapshotPath(p);
    await snapshotsWritten();
    renameSnapshot(file, id, typeof name === "string" ? name : null);
  });
  ipcMain.handle("snapshots:pin", async (_e, p: unknown, id: unknown, pinned: unknown) => {
    assertString(id, "id");
    const file = snapshotPath(p);
    await snapshotsWritten();
    pinSnapshot(file, id, pinned === true);
  });
  ipcMain.handle("file:clear-recent", () => clearRecent());

  ipcMain.handle("file:save",(_e, filePath: unknown, content: unknown, auto: unknown) => {
    assertString(filePath, "path");
    if (typeof content !== "string") throw new Error("content must be a string");
    if (!allowedPaths.has(filePath)) throw new Error("path was not opened or chosen by the user");
    // An autosave never overwrites a change another program made since we last read or wrote the
    // file (the watcher may not have seen it yet): the renderer gets the conflict instead.
    if (auto === true) {
      const changed = changedOnDisk(filePath);
      if (changed) {
        win?.webContents.send("file:changed-on-disk", changed);
        return false;
      }
    }
    writeDrawing(filePath, content);
    // The version snapshot (reads and hashes the last one) runs after the save has answered.
    queueSnapshot(filePath, content, auto === true);
    rememberRecent(filePath);
    return true;
  });

  ipcMain.handle("file:save-as", async (_e, defaultName: unknown, content: unknown) => {
    assertString(defaultName, "defaultName");
    if (typeof content !== "string") throw new Error("content must be a string");
    if (!win) return null;
    const res = await dialog.showSaveDialog(win, {
      defaultPath: ensureExtension(defaultName, "excalidraw"),
      filters: DRAWING_FILTERS,
    });
    if (res.canceled || !res.filePath) return null;
    const target = ensureExtension(res.filePath, "excalidraw");
    allowedPaths.add(target);
    writeDrawing(target, content);
    addSnapshot(target, content, { auto: false });
    rememberRecent(target);
    return target;
  });

  const EXPORT_TYPES: Record<ExportExtension, { name: string; extensions: string[] }> = {
    png: { name: "PNG image", extensions: ["png"] },
    jpg: { name: "JPEG image", extensions: ["jpg", "jpeg"] },
    webp: { name: "WebP image", extensions: ["webp"] },
    svg: { name: "SVG image", extensions: ["svg"] },
    html: { name: "HTML page", extensions: ["html"] },
    pdf: { name: "PDF document", extensions: ["pdf"] },
    pptx: { name: "PowerPoint presentation", extensions: ["pptx"] },
    drawio: { name: "draw.io diagram", extensions: ["drawio"] },
    mmd: { name: "Mermaid flowchart", extensions: ["mmd"] },
    csv: { name: "CSV inventory", extensions: ["csv"] },
    md: { name: "Markdown table", extensions: ["md"] },
    excalidrawlib: { name: "Excalidraw library", extensions: ["excalidrawlib"] },
  };
  const isExt = (v: unknown): v is ExportExtension => typeof v === "string" && Object.hasOwn(EXPORT_TYPES, v);
  const isData = (v: unknown): v is ArrayBuffer | string => typeof v === "string" || v instanceof ArrayBuffer || ArrayBuffer.isView(v);

  ipcMain.handle("file:export", async (_e, req: ExportFileRequest) => {
    if (!win || !req || !isExt(req.extension) || !isData(req.data)) return null;
    assertString(req.defaultName, "defaultName");
    const res = await dialog.showSaveDialog(win, {
      defaultPath: ensureExtension(req.defaultName, req.extension),
      filters: [EXPORT_TYPES[req.extension]],
    });
    if (res.canceled || !res.filePath) return null;
    writeBinary(res.filePath, req.data);
    return res.filePath;
  });

  ipcMain.handle("file:export-files", async (_e, req: ExportFilesRequest) => {
    if (!win || !req || !Array.isArray(req.files) || !req.files.length || !req.files.every((f) => f && isExt(f.extension) && isData(f.data))) {
      return null;
    }
    const res = await dialog.showOpenDialog(win, {
      title: "Export every frame to…",
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Export here",
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const names = batchFileStems(req.files.map((f) => String(f.name)));
    return req.files.map((f, i) => {
      const target = path.join(res.filePaths[0], `${names[i]}.${f.extension}`);
      writeBinary(target, f.data);
      return target;
    });
  });

  ipcMain.handle("file:auto-export", (_e, req: AutoExportRequest) => {
    if (!req || (req.extension !== "png" && req.extension !== "svg") || !isData(req.data)) throw new Error("invalid auto-export request");
    assertString(req.path, "path");
    if (!allowedPaths.has(req.path)) throw new Error("path was not opened or chosen by the user");
    const target = siblingPath(req.path, req.extension);
    writeBinary(target, req.data);
    return target;
  });

  // "Document this diagram" (item 16): <drawing>.md + <drawing>.svg beside a drawing the user opened
  // or saved (same rule as auto-export), else where the user picks. Ask runs never write files: this does.
  const writtenDocs = new Set<string>();
  ipcMain.handle("file:save-doc", async (_e, req: DocSaveRequest) => {
    if (!win || !req || typeof req.markdown !== "string" || typeof req.svg !== "string") throw new Error("invalid document");
    let target: string | null = null;
    if (typeof req.drawingPath === "string" && allowedPaths.has(req.drawingPath)) {
      target = siblingPath(req.drawingPath, "md");
      // Files of the same name this app did not write (this session, or as the drawing's auto-exported
      // SVG) are the user's: ask before replacing them.
      const autoSvg = getSettings().autoExport[req.drawingPath] === "svg";
      const files = docFiles(target, "", "");
      const theirs = [files.md.path, ...(autoSvg ? [] : [files.svg.path])].filter((p) => !writtenDocs.has(p) && fs.existsSync(p));
      if (theirs.length) {
        const r = await dialog.showMessageBox(win, {
          type: "question",
          buttons: ["Replace", "Save Elsewhere…", "Cancel"],
          defaultId: 1,
          cancelId: 2,
          message: `Replace ${theirs.map((p) => path.basename(p)).join(" and ")}?`,
          detail: "The document is written beside the drawing, and a file with that name is already there.",
        });
        if (r.response === 2) return null;
        if (r.response === 1) target = null;
      }
    }
    if (!target) {
      const defaultName = typeof req.defaultName === "string" && req.defaultName ? req.defaultName : typeof req.drawingPath === "string" ? path.basename(siblingPath(req.drawingPath, "md")) : "";
      assertString(defaultName, "defaultName");
      const res = await dialog.showSaveDialog(win, {
        title: "Save document",
        defaultPath: typeof req.drawingPath === "string" && allowedPaths.has(req.drawingPath) ? path.join(path.dirname(req.drawingPath), ensureExtension(defaultName, "md")) : ensureExtension(defaultName, "md"),
        filters: [{ name: "Markdown document (+ SVG picture)", extensions: ["md"] }],
      });
      if (res.canceled || !res.filePath) return null;
      target = ensureExtension(res.filePath, "md");
    }
    const files = docFiles(target, req.markdown, req.svg);
    writeBinary(files.svg.path, files.svg.text);
    writeBinary(files.md.path, files.md.text);
    writtenDocs.add(files.md.path);
    writtenDocs.add(files.svg.path);
    return { md: files.md.path, svg: files.svg.path };
  });
  ipcMain.handle("file:reveal", (_e, p: unknown) => {
    assertString(p, "path");
    if (!writtenDocs.has(p)) throw new Error("only files this app just wrote can be shown");
    if (!process.env.MYDRAW_TEST) shell.showItemInFolder(p);
  });

  ipcMain.handle("clipboard:write", async (_e, req: ClipboardRequest) => {
    if (!req || typeof req !== "object") throw new Error("invalid clipboard request");
    if (req.png) {
      if (!isData(req.png)) throw new Error("invalid image");
      await clipboard.write([new ClipboardItem({ "image/png": new Blob([req.png], { type: "image/png" }) })]);
    } else if (typeof req.text === "string") {
      await clipboard.writeText(req.text);
    } else {
      throw new Error("nothing to copy");
    }
  });

  ipcMain.handle("test:write-file", (_e, filePath: unknown, data: ArrayBuffer | string) => {
    if (!isTest) throw new Error("test-only API");
    assertString(filePath, "path");
    const abs = path.resolve(filePath);
    allowedPaths.add(abs);
    writeBinary(abs, data);
  });

  ipcMain.handle("recovery:write", (_e, entry: RecoveryEntry) => {
    if (!entry || typeof entry !== "object") throw new Error("invalid recovery entry");
    // Only a file the user opened or chose: a recovered path becomes writable on the next launch.
    if (entry.filePath !== null && (typeof entry.filePath !== "string" || !allowedPaths.has(entry.filePath))) {
      throw new Error("path was not opened or chosen by the user");
    }
    writeRecovery(entry);
  });
  ipcMain.handle("recovery:delete", (_e, tabId: unknown) => {
    assertString(tabId, "tabId");
    deleteRecovery(tabId);
  });
  ipcMain.handle("recovery:list", () => {
    const entries = listRecovery();
    for (const e of entries) if (e.filePath) allowedPaths.add(e.filePath);
    return entries.map(checkRecovered);
  });

  // The renderer could not parse a file main read for it: it is not a drawing (or is damaged), so it
  // leaves Open Recent and may no longer be saved over.
  ipcMain.handle("file:forget-recent", (_e, filePath: unknown) => {
    assertString(filePath, "path");
    if (!allowedPaths.has(filePath)) return;
    allowedPaths.delete(filePath);
    const recent = getSettings().recentFiles;
    if (recent.includes(filePath)) updateSettings({ recentFiles: recent.filter((r) => r !== filePath) });
  });
  ipcMain.handle("file:watch", (_e, filePath: unknown) => {
    assertString(filePath, "path");
    if (!allowedPaths.has(filePath)) return;
    watchDrawing(filePath, (file) => win?.webContents.send("file:changed-on-disk", file));
  });
  ipcMain.handle("file:unwatch", (_e, filePath: unknown) => {
    assertString(filePath, "path");
    unwatchDrawing(filePath);
  });

  ipcMain.handle("dialog:unsaved", async (_e, titles: unknown): Promise<UnsavedChoice> => {
    if (!win || !Array.isArray(titles)) return "cancel";
    const list = titles.map(String);
    const res = await dialog.showMessageBox(win, {
      type: "warning",
      buttons: ["Save", "Don't Save", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      message:
        list.length === 1
          ? `Save changes to "${list[0]}"?`
          : `You have ${list.length} drawings with unsaved changes. Save them?`,
      detail: list.length > 1 ? list.join("\n") : "Your changes will be lost if you don't save them.",
    });
    return (["save", "discard", "cancel"] as const)[res.response] ?? "cancel";
  });

  ipcMain.on("window:state", (_e, state: { title?: unknown; edited?: unknown }) => {
    if (!win) return;
    if (typeof state?.title === "string") win.setTitle(state.title);
    if (typeof state?.edited === "boolean") win.setDocumentEdited(state.edited);
  });

  ipcMain.on("app:ready-to-close", () => {
    allowClose = true;
    win?.close();
  });
  ipcMain.on("app:close-cancelled", () => quitCancelled());

  ipcMain.handle("setup:status", (e) => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    return setupStatus();
  });
  ipcMain.handle("setup:action", (e, action: unknown, target: unknown) => {
    if (e.sender !== win?.webContents || !SETUP_ACTIONS.includes(action as SetupAction)) throw new Error("invalid request");
    if (target !== undefined && !INSTALL_TARGETS.includes(target as InstallTarget)) throw new Error("invalid request");
    return setupAction(action as SetupAction, target as InstallTarget | undefined);
  });

  ipcMain.handle("ask:start", (e, req: unknown) => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    // Check round: lint_diagram (with its design rules) on the drawing after Claude's changes.
    return askStart(req, e.sender, async (drawing) => {
      if (!agentCall) return [];
      const r = (await agentCall("lint_diagram", { drawing })) as { issues?: CheckIssue[] };
      return r.issues ?? [];
    });
  });
  ipcMain.handle("ask:available", async () => !!(await findClaude()));
  ipcMain.handle("ask:cancel", (e) => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    askCancel();
  });

  ipcMain.handle("update:get", () => updateStatus());
  ipcMain.handle("update:action", (e, action: unknown) => {
    if (e.sender !== win?.webContents || !UPDATE_ACTIONS.includes(action as UpdateAction)) throw new Error("invalid request");
    return updateAction(action as UpdateAction);
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: "mydraw",
    icon: path.join(app.getAppPath(), "assets", "icon.png"),
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121212" : "#ffffff",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // On; Settings.spellcheck turns the checker itself on and off (app/src/spellcheck.ts).
      spellcheck: true,
    },
  });
  applySpellcheck(win, getSettings().spellcheck);
  installEditMenu(win);

  win.once("ready-to-show", () => {
    if (!isTest) win?.show();
  });

  // Never open other origins inside the app; send http(s) links to the default browser.
  const appOrigin = devUrl ? new URL(devUrl).origin : APP_ORIGIN;
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (new URL(url).origin !== appOrigin) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  win.on("close", (e) => {
    if (allowClose || !win || win.webContents.isCrashed() || !rendererReady) return;
    e.preventDefault();
    win.webContents.send("app:before-close");
  });
  win.on("closed", () => {
    win = null;
  });

  void win.loadURL(devUrl ?? `${APP_ORIGIN}/index.html`);
}

// ---------- agent control (MCP) ----------

async function startAgentControl(store: ReturnType<typeof setupLibrary>): Promise<void> {
  const agent = setupAgent({
    getWin: () => win,
    isRendererReady: () => rendererReady,
    store,
    openFile: (abs) => open(abs),
    allowPath: (abs) => allowedPaths.add(abs),
    allowData: (ref, base) => dataSources!.allow(ref, base && allowedPaths.has(base) ? base : null),
    allowInfraFile: (abs) => infraFiles.add(abs),
  });
  agentCall = agent;
  // Internal methods without an MCP tool, used by scripts/verify-package.mjs and the smoke test.
  const handler = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    if (method === "update_status") return updateStatus();
    if (method === "setup_status") return setupStatus();
    if (method === "setup_action") {
      if (!SETUP_ACTIONS.includes(params.action as SetupAction)) throw new Error("unknown setup action");
      if (params.target !== undefined && !INSTALL_TARGETS.includes(params.target as InstallTarget)) throw new Error("unknown install target");
      return setupAction(params.action as SetupAction, params.target as InstallTarget | undefined);
    }
    if (method === "update_action") {
      if (!UPDATE_ACTIONS.includes(params.action as UpdateAction)) throw new Error("unknown update action");
      return updateAction(params.action as UpdateAction);
    }
    if (method === "app_quit") {
      setTimeout(() => app.quit(), 50);
      return { quitting: true };
    }
    return agent(method, params);
  };
  ipcMain.handle("ui:apply-template", async (e, name: unknown) => {
    if (e.sender !== win?.webContents || typeof name !== "string") throw new Error("invalid request");
    await asUserAction(() => handler("apply_template", { name, zoom: true }));
  });
  // Text import (CSV / YAML / Mermaid): the dialog's paste box and file button.
  ipcMain.handle("ui:import-diagram", async (e, req: unknown): Promise<ImportSummary> => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    if (!req || typeof req !== "object") throw new Error("invalid request");
    const { format, text } = req as { format?: unknown; text?: unknown };
    if (!["csv", "yaml", "mermaid", "d2", "structurizr"].includes(format as string) || typeof text !== "string") throw new Error("invalid request");
    const r = (await asUserAction(() => handler("import_diagram", { format, text, zoom: true }))) as { nodes?: unknown; edges?: unknown; warnings?: unknown };
    const count = (v: unknown) => (Array.isArray(v) ? v.length : typeof v === "number" ? v : undefined);
    return { nodes: count(r.nodes), edges: count(r.edges), warnings: Array.isArray(r.warnings) ? r.warnings.map(String) : [] };
  });
  // Infrastructure import (item 13) from the Import dialog / "Refresh from source". A file path must have
  // been picked here (or given by the agent), or the user agrees (a path stored in a drawing could point anywhere).
  ipcMain.handle("ui:pick-infra-file", async (e) => {
    if (e.sender !== win?.webContents || !win) throw new Error("invalid request");
    const res = await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [
        { name: "Infrastructure (compose YAML, JSON)", extensions: ["yml", "yaml", "json", "tfstate"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const file = path.resolve(res.filePaths[0]);
    infraFiles.add(file);
    return file;
  });
  ipcMain.handle("ui:import-infra", async (e, req: unknown) => {
    if (e.sender !== win?.webContents || !win) throw new Error("invalid request");
    if (!req || typeof req !== "object") throw new Error("invalid request");
    const r = req as Record<string, unknown>;
    if (r.path !== undefined) {
      if (typeof r.path !== "string" || !path.isAbsolute(r.path)) throw new Error("invalid path");
      await permitInfraFile(path.resolve(r.path));
    }
    const allowed = ["source", "path", "text", "url", "token", "insecure", "context", "filters", "title", "replace", "refresh", "dropRemoved", "drawing", "liveStatus", "every", "dryRun"];
    const params = Object.fromEntries(Object.entries(r).filter(([k]) => allowed.includes(k)));
    return asUserAction(() => handler("import_infra", { ...params, zoom: true }));
  });
  // Diagram-as-code pane (item 14): code -> rebuild (set_diagram_code).
  ipcMain.handle("ui:set-diagram-code", async (e, req: unknown) => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    if (!req || typeof req !== "object") throw new Error("invalid request");
    const r = req as Record<string, unknown>;
    if (typeof r.code !== "string" || r.code.length > 2_000_000) throw new Error("invalid request");
    const allowed = ["code", "format", "diagram", "adopt", "drawing", "relayout"];
    return asUserAction(() => handler("set_diagram_code", { ...Object.fromEntries(Object.entries(r).filter(([k]) => allowed.includes(k))), zoom: false }));
  });
  // Other layout (style panel Layout section): the selected diagram rebuilt with its next candidate layout.
  ipcMain.handle("ui:next-layout", async (e, req: unknown) => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    const r = (req && typeof req === "object" ? req : {}) as Record<string, unknown>;
    const diagram = typeof r.diagram === "string" ? r.diagram : undefined;
    return asUserAction(async () => {
      const got = (await handler("get_diagram_spec", { diagram })) as { diagram?: string; spec?: Record<string, unknown> };
      if (!got.diagram || !got.spec) throw new Error("select a diagram built by Ask Claude or the code pane");
      const choice = (typeof got.spec.layoutChoice === "number" ? got.spec.layoutChoice : 0) + 1;
      return handler("build_diagram", { ...got.spec, layoutChoice: choice, replace: got.diagram, zoom: false });
    });
  });
  // An imported source read again for live status (a data source with `infra`).
  ipcMain.handle("infra:status", async (e, infra: unknown) => {
    if (e.sender !== win?.webContents) throw new Error("invalid request");
    if (!infra || typeof infra !== "object" || typeof (infra as { source?: unknown }).source !== "string") throw new Error("invalid request");
    const i = infra as { source: string; path?: unknown; url?: unknown; context?: unknown; insecure?: unknown; filters?: unknown };
    if (i.path !== undefined) {
      if (typeof i.path !== "string" || !path.isAbsolute(i.path)) throw new Error("invalid path");
      await permitInfraFile(path.resolve(i.path));
    }
    return infraStatusText({ source: i.source, path: typeof i.path === "string" ? path.resolve(i.path) : undefined, url: typeof i.url === "string" ? i.url : undefined, context: typeof i.context === "string" ? i.context : undefined, insecure: i.insecure === true, filters: i.filters && typeof i.filters === "object" ? (i.filters as Record<string, unknown>) : undefined });
  });
  // Image to diagram (item 17): Import → From image, Claude → Rebuild picture as diagram.
  ipcMain.handle("ui:pick-image-file", async (e) => {
    if (e.sender !== win?.webContents || !win) throw new Error("invalid request");
    const res = await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [{ name: "Pictures", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const file = path.resolve(res.filePaths[0]);
    if (fs.statSync(file).size > 25_000_000) throw new Error("that picture is larger than 25 MB");
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "svg" ? "image/svg+xml" : `image/${ext}`;
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml|bmp)$/.test(mime)) throw new Error("pick a PNG, JPEG, GIF, WebP, SVG or BMP picture");
    return { name: path.basename(file), dataUrl: `data:${mime};base64,${fs.readFileSync(file).toString("base64")}` };
  });
  ipcMain.handle("ui:pick-import-file", async (e) => {
    if (e.sender !== win?.webContents || !win) throw new Error("invalid request");
    const res = await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [
        { name: "Diagram text", extensions: ["csv", "tsv", "yaml", "yml", "mmd", "mermaid", "d2", "dsl"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const file = path.resolve(res.filePaths[0]);
    if (fs.statSync(file).size > 2_000_000) throw new Error("that file is larger than 2 MB");
    return { name: path.basename(file), format: importFormatForPath(file), text: fs.readFileSync(file, "utf8") };
  });
  try {
    const server = await startControlServer(handler);
    const file = path.join(app.getPath("userData"), CONTROL_FILE);
    writeControlFile(file, {
      port: server.port,
      key: server.key,
      pid: process.pid,
      version: app.getVersion(),
      // So the MCP server can tell when this instance is older than the build on disk.
      build: buildId(app.getAppPath()),
      appPath: app.getAppPath(),
    });
    app.on("will-quit", () => removeControlFile(file, server.key));
  } catch (err) {
    console.error("[mydraw] agent control server failed to start:", err);
  }
}

// ---------- app lifecycle ----------

if (!isTest && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => requestOpen(argv.slice(1)));
  app.on("open-file", (e, filePath) => {
    e.preventDefault();
    requestOpen([filePath]);
  });
  pendingPaths.push(...process.argv.slice(1).filter(isDrawingPath));

  app.whenReady().then(() => {
    const iconPng = path.join(app.getAppPath(), "assets", "icon.png");
    // The branded dev bundle already has the icon; this covers runs via the stock Electron binary.
    if (process.platform === "darwin" && !app.isPackaged && fs.existsSync(iconPng)) app.dock?.setIcon(iconPng);
    app.setAboutPanelOptions({
      applicationName: "mydraw",
      applicationVersion: APP_VERSION_LABEL,
      version: "",
      copyright: "Built on Excalidraw (MIT)",
      ...(fs.existsSync(iconPng) ? { iconPath: iconPng } : {}),
    });

    serveApp(webRoot);

    const settings = getSettings();
    applyNativeTheme(settings);
    rebuildMenu(settings);
    onSettingsChanged((s) => {
      applyNativeTheme(s);
      rebuildMenu(s);
      if (win) applySpellcheck(win, s.spellcheck);
      win?.webContents.send("settings:changed", s);
    });

    registerIpc();
    registerPdfIpc();
    const store = setupLibrary(() => win, settings, (patch) => updateSettings(patch));
    dataSources = setupDataSources({ getWin: () => win, isOpenedFile: (abs) => allowedPaths.has(abs), isTest });
    setupFonts();
    createWindow();
    setupUpdater({
      getWin: () => win,
      getSettings,
      updateSettings: (patch) => void updateSettings(patch),
      quit: () => app.quit(),
    });
    setupSetup({ quit: () => app.quit() });
    app.on("will-quit", askShutdown);
    void startAgentControl(store);
  });

  app.on("window-all-closed", () => app.quit());
}
