// Live data sources (plan-upgrades item 12), main side. The renderer may read a CSV / JSON file or an
// http(s) URL for a drawing's data source only when the user picked it here (`data:pick`), the agent
// added it (MCP add_data_source -> `allow`), or the user said yes to the question shown for a source
// that came with a drawing file. Files are watched (`data:watch` -> "data:changed"); URLs go through
// Chromium's network stack (proxyFetch: system proxy), at most 2 MB, http(s) only.
import { BrowserWindow, dialog, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { isUrl, MAX_DATA_BYTES } from "../../shared/dataLink";
import { proxyFetch } from "./netFetch";

interface Deps {
  getWin(): BrowserWindow | null;
  /** The drawing file the renderer names as the base for relative paths must be one the user opened. */
  isOpenedFile(abs: string): boolean;
  isTest: boolean;
}

export function setupDataSources(deps: Deps) {
  const allowed = new Set<string>();
  const refused = new Set<string>();
  const watchers = new Map<string, { w: fs.FSWatcher; timer: NodeJS.Timeout | null; count: number }>();

  const sender = (e: Electron.IpcMainInvokeEvent) => {
    const win = deps.getWin();
    if (!win || e.sender !== win.webContents) throw new Error("invalid request");
    return win;
  };

  /** Absolute path or URL of `ref`, relative paths from the drawing's folder. */
  function resolve(ref: unknown, base: unknown): string {
    if (typeof ref !== "string" || !ref.trim()) throw new Error("invalid data source");
    const r = ref.trim();
    if (isUrl(r)) {
      const u = new URL(r);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("only http and https URLs");
      return u.toString();
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(r) && !/^[a-z]:[\\/]/i.test(r)) throw new Error("only files and http(s) URLs");
    if (path.isAbsolute(r)) return path.resolve(r);
    const b = typeof base === "string" && deps.isOpenedFile(base) ? base : null;
    if (!b) throw new Error("save the drawing first: a relative data path is read from the drawing's folder");
    return path.resolve(path.dirname(b), r);
  }

  /** Ask once per session for a source that came with a drawing (never in the smoke test). */
  async function permit(win: BrowserWindow, abs: string): Promise<void> {
    if (allowed.has(abs)) return;
    if (refused.has(abs) || deps.isTest) throw new Error(`reading ${abs} was not allowed`);
    const r = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ["Allow", "Don't Allow"],
      defaultId: 0,
      cancelId: 1,
      message: "Let this drawing read live data?",
      detail: `The drawing reads its shapes' properties from:\n${abs}\n\nAllow only if you trust where the drawing came from.`,
    });
    if (r.response !== 0) {
      refused.add(abs);
      throw new Error(`reading ${abs} was not allowed`);
    }
    allowed.add(abs);
  }

  async function read(abs: string): Promise<string> {
    if (isUrl(abs)) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      try {
        const res = await proxyFetch(abs, { signal: ctrl.signal, redirect: "follow" });
        if (!res.ok) throw new Error(`${abs}: HTTP ${res.status}`);
        const final = new URL(res.url || abs);
        if (final.protocol !== "http:" && final.protocol !== "https:") throw new Error("redirected away from http(s)");
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_DATA_BYTES) throw new Error(`${abs} is larger than 2 MB`);
        return buf.toString("utf8");
      } finally {
        clearTimeout(timer);
      }
    }
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error(`${abs} is not a file`);
    if (st.size > MAX_DATA_BYTES) throw new Error(`${abs} is larger than 2 MB`);
    return fs.readFileSync(abs, "utf8");
  }

  ipcMain.handle("data:pick", async (e) => {
    const win = sender(e);
    const res = await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [
        { name: "Data (CSV, JSON)", extensions: ["csv", "tsv", "json"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const abs = path.resolve(res.filePaths[0]);
    allowed.add(abs);
    return abs;
  });

  ipcMain.handle("data:read", async (e, ref: unknown, base: unknown) => {
    const win = sender(e);
    const abs = resolve(ref, base);
    await permit(win, abs);
    return { abs, text: await read(abs) };
  });

  ipcMain.handle("data:watch", async (e, ref: unknown, base: unknown) => {
    const win = sender(e);
    const abs = resolve(ref, base);
    if (isUrl(abs)) return abs; // URLs are polled by the renderer
    await permit(win, abs);
    const cur = watchers.get(abs);
    if (cur) {
      cur.count++;
      return abs;
    }
    // Watch the folder: editors and scripts often replace the file (rename), which ends a file watch.
    const dir = path.dirname(abs);
    const name = path.basename(abs);
    const entry = { w: fs.watch(dir, (_ev, f) => {
      if (f && f.toString() !== name) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => deps.getWin()?.webContents.send("data:changed", abs), 300);
    }), timer: null as NodeJS.Timeout | null, count: 1 };
    entry.w.on("error", () => undefined);
    watchers.set(abs, entry);
    return abs;
  });

  ipcMain.handle("data:unwatch", (e, abs: unknown) => {
    sender(e);
    if (typeof abs !== "string") return;
    const cur = watchers.get(abs);
    if (!cur) return;
    if (--cur.count > 0) return;
    cur.w.close();
    if (cur.timer) clearTimeout(cur.timer);
    watchers.delete(abs);
  });

  return {
    /** The agent added this source: no question needed. Returns the absolute path or URL. */
    allow(ref: string, base?: string | null): string {
      const abs = isUrl(ref) ? new URL(ref).toString() : path.isAbsolute(ref) ? path.resolve(ref) : base ? path.resolve(path.dirname(base), ref) : path.resolve(ref);
      allowed.add(abs);
      return abs;
    },
  };
}
