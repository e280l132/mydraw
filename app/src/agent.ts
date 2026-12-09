// Agent command dispatcher (main process). Library and file-system methods run here; everything
// that touches a drawing is forwarded to the renderer, which owns the scene and runs commands one
// at a time (see web/src/agent/executor.ts).
import { TYPE_PRESETS } from "../../shared/diagramTypes";
import { parseMermaidFlowchart } from "../../shared/mermaid";
import { d2ToSpec } from "../../shared/d2";
import { structurizrToSpec } from "../../shared/structurizr";
import { infraToSpec, mergeReimport, type InfraFilters, type InfraSource } from "../../shared/infraImport";
import { fetchInfra, type InfraConnection } from "./infraSources";
import { app, clipboard, ClipboardItem, ipcMain, type BrowserWindow } from "electron";
import fs from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { docFiles } from "../../shared/docExport";
import { AGENT_EXPORT_FORMATS, exportFormatForPath, isPagedFormat, type AgentCommand, type AgentReply } from "../../shared/agent";
import { normalizeSpec, type DiagramSpec } from "../../shared/diagram";
import { autoIconFor, findStencil as lookupStencil, searchItems, type LibraryItem } from "../../shared/library";
import { CONVENTIONS, matchConventions, type ConventionDomain } from "../../shared/conventions";
import { findTemplate, TEMPLATES } from "../../shared/templates";
import { csvToSpec, importFormatForPath, yamlToSpec } from "../../shared/importers";
import { batchFileStems, ensureExtension } from "../../shared/names";
import type { OpenedFile } from "../../shared/types";
import { writeBinary } from "./files";
import type { LibraryStore } from "./library";

const MAX_IMPORT_BYTES = 2_000_000;
const RENDERER_TIMEOUT = 120_000;
const READY_TIMEOUT = 30_000;

export interface AgentDeps {
  getWin(): BrowserWindow | null;
  isRendererReady(): boolean;
  store: LibraryStore;
  /** Read a drawing and allow the renderer to save to it. */
  openFile(abs: string): OpenedFile;
  allowPath(abs: string): void;
  /** Live data (item 12): the agent added this source; returns its absolute path or URL. */
  allowData(ref: string, base?: string | null): string;
  /** Infrastructure import (item 13): the agent named this file, so the renderer may read it again. */
  allowInfraFile(abs: string): void;
}

function str(v: unknown, name: string): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${name} must be a non-empty string`);
  return v;
}

function absPath(v: unknown, name: string): string {
  const p = str(v, name).replace(/^~(?=$|\/)/, app.getPath("home"));
  if (!path.isAbsolute(p)) throw new Error(`${name} must be an absolute path`);
  return path.normalize(p);
}

function stencilSummary(i: LibraryItem) {
  return { id: i.id, name: i.name, collection: i.collection, groups: i.groups, tags: i.tags, kind: i.kind };
}

/**
 * Calls made for the user's own clicks (template, import, code pane): their renderer commands are
 * marked `quiet`, so the "what Claude is changing" flash is not shown.
 */
const userActions = new AsyncLocalStorage<true>();
export function asUserAction<T>(fn: () => Promise<T>): Promise<T> {
  return userActions.run(true, fn);
}

/** How long after the last agent command a hidden window may be throttled again. */
const THROTTLE_AGAIN_MS = 5000;

/** The icon set a diagram's words point to: a cloud whose terms appear at least twice ("API gateway" alone is not AWS). */
function preferredIconSet(text: string): string | undefined {
  for (const d of matchConventions(text)) {
    const set = VENDOR_SET[d];
    if (!set) continue;
    const re = new RegExp(CONVENTIONS[d].keywords.source, "gi");
    if (new Set([...text.matchAll(re)].map((m) => m[0].toLowerCase())).size >= 2) return set;
  }
  return undefined;
}

/** The official icon collection of a convention domain. */
const VENDOR_SET: Partial<Record<ConventionDomain, string>> = { aws: "AWS", azure: "Azure", gcp: "Google Cloud", kubernetes: "Kubernetes" };

export function setupAgent(deps: AgentDeps): (method: string, params: Record<string, unknown>) => Promise<unknown> {
  let nextId = 1;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  // Claude drives the app while the terminal covers it. Chromium throttles a hidden window's timers
  // to 1 s (1 min after 5 min hidden), and elkjs passes every message through setTimeout, so a
  // 0.5 s build_diagram took 8 s or more. Throttling is off while commands run and back on once the
  // agent has been quiet a moment (with it off, the overlays' animation frames keep running).
  let throttleTimer: NodeJS.Timeout | null = null;
  const busy = (win: BrowserWindow) => {
    if (throttleTimer) clearTimeout(throttleTimer);
    throttleTimer = null;
    if (!win.isDestroyed()) win.webContents.setBackgroundThrottling(false);
  };
  const settle = () => {
    if (pending.size || throttleTimer) return;
    throttleTimer = setTimeout(() => {
      throttleTimer = null;
      const win = deps.getWin();
      if (!pending.size && win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(true);
    }, THROTTLE_AGAIN_MS);
  };

  ipcMain.on("agent:reply", (e, reply: AgentReply) => {
    if (e.sender !== deps.getWin()?.webContents || !reply || typeof reply.id !== "number") return;
    const p = pending.get(reply.id);
    if (!p) return;
    pending.delete(reply.id);
    clearTimeout(p.timer);
    settle();
    if (reply.ok) p.resolve(reply.result);
    else p.reject(new Error(reply.error));
  });

  async function waitForRenderer(): Promise<BrowserWindow> {
    const start = Date.now();
    for (;;) {
      const win = deps.getWin();
      if (win && !win.isDestroyed() && deps.isRendererReady()) return win;
      if (Date.now() - start > READY_TIMEOUT) throw new Error("the mydraw window is not ready");
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function renderer(method: string, params: Record<string, unknown>): Promise<unknown> {
    const win = await waitForRenderer();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        settle();
        reject(new Error(`${method} timed out`));
      }, RENDERER_TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      busy(win);
      win.webContents.send("agent:command", { id, method, params, deadline: Date.now() + RENDERER_TIMEOUT - 1000, ...(userActions.getStore() ? { quiet: true } : {}) } satisfies AgentCommand);
    });
  }

  function findStencil(id: string): LibraryItem {
    let item = deps.store.getIndex().items.find((i) => i.id === id);
    if (!item) {
      deps.store.rescan(); // a file added a moment ago may not be indexed yet
      item = deps.store.getIndex().items.find((i) => i.id === id);
    }
    if (!item) throw new Error(`no stencil with id "${id}" (use search_stencils)`);
    return item;
  }

  /** Validate a diagram and look up its icons in the library; then build it in the renderer. */
  function buildDiagram(spec: DiagramSpec, params: Record<string, unknown>, renameOnClash = false) {
    const items: Record<string, LibraryItem | null> = {};
    const all = deps.store.getIndex().items;
    // Automatic icons: a plain node whose label is exactly an icon's name gets the icon.
    const autoIcons: Record<string, string> = {};
    // Diagram types other than architecture / network turn them off (shared/diagramTypes.ts presets);
    // this runs before the renderer applies the preset, so ask the preset here.
    const presetIcons = spec.type ? TYPE_PRESETS[spec.type].autoIcons : undefined;
    if (spec.autoIcons ?? presetIcons ?? true) {
      // The icon set the diagram's words point to (AWS words -> the AWS icons), when several have one.
      const words = [spec.title, spec.subtitle, ...spec.nodes.flatMap((n) => [n.label, n.subtitle]), ...(spec.zones ?? []).map((z) => z.label)].filter(Boolean).join(" ");
      const prefer = preferredIconSet(words);
      spec = {
        ...spec,
        nodes: spec.nodes.map((n) => {
          if (n.icon || n.shape || n.component || n.table) return n;
          const hit = autoIconFor(all, n.label ?? n.id, prefer);
          if (!hit) return n;
          autoIcons[n.id] = hit.name;
          return { ...n, icon: hit.id };
        }),
      };
    }
    for (const n of spec.nodes) if (n.icon && !(n.icon in items)) items[n.icon] = lookupStencil(all, n.icon, true);
    for (const z of spec.zones ?? []) if (z.icon && !(z.icon in items)) items[z.icon] = lookupStencil(all, z.icon, true);
    const built = renderer("build_diagram", { drawing: params.drawing, zoom: params.zoom, replace: params.replace, keepPositions: params.keepPositions, adopt: params.adopt, flows: params.flows, spec, items, renameOnClash });
    return Object.keys(autoIcons).length ? built.then((r) => (r && typeof r === "object" ? { ...(r as object), autoIcons } : r)) : built;
  }

  /**
   * Infrastructure import (item 13): text from a file / inline / a live source -> spec -> build_diagram.
   * `replace` (or `refresh`: a diagram id whose stored origin says where to read again) re-imports: removed
   * nodes stay greyed with a "removed" badge unless `dropRemoved`, nodes the user moved keep their place.
   */
  async function importInfra(params: Record<string, unknown>) {
    const filters = (params.filters && typeof params.filters === "object" ? params.filters : {}) as InfraFilters;
    let source = typeof params.source === "string" ? params.source : "auto";
    let replace = params.replace;
    let pathArg = params.path;
    let conn: InfraConnection = { url: typeof params.url === "string" ? params.url : undefined, token: typeof params.token === "string" ? params.token : undefined, insecure: params.insecure === true, context: typeof params.context === "string" ? params.context : undefined, namespace: typeof filters.namespace === "string" ? filters.namespace : undefined };
    let previous: { spec?: DiagramSpec } | null = null;
    if (typeof params.refresh === "string" || replace) {
      const id = typeof params.refresh === "string" ? params.refresh : typeof replace === "string" ? replace : undefined;
      previous = (await renderer("get_diagram_spec", { drawing: params.drawing, diagram: id })) as { spec?: DiagramSpec; diagram?: string };
      if (!previous?.spec) throw new Error("re-import: give the diagram id (get_diagram_spec lists them)");
      replace = (previous as { diagram?: string }).diagram ?? true;
      const o = previous.spec.origin;
      if (typeof params.refresh === "string") {
        if (!o) throw new Error("that diagram was not imported from infrastructure");
        source = o.source;
        pathArg = o.path;
        conn = { ...conn, url: conn.url ?? o.url, context: conn.context ?? o.context, insecure: conn.insecure || o.insecure === true };
        Object.assign(filters, { ...(o.filters ?? {}), ...filters });
      }
    }
    let text = typeof params.text === "string" ? params.text : null;
    let networks: Record<string, string[]> | undefined;
    let file: string | null = null;
    if (text === null && pathArg !== undefined) {
      file = absPath(pathArg, "path");
      deps.allowInfraFile(file);
      if (fs.statSync(file).size > 20_000_000) throw new Error(`${file} is larger than 20 MB`);
      text = fs.readFileSync(file, "utf8");
    }
    if (text === null) {
      const live = await fetchInfra(source, conn);
      text = live.text;
      networks = live.networks;
    }
    const r = infraToSpec(source as InfraSource, text, filters, { networks });
    const merged = mergeReimport(r.spec, (previous?.spec as never) ?? null, params.dropRemoved === true);
    // What to read again on "Refresh from source": the source as asked (portainer, docker live) or as detected.
    const origin = { source: source === "auto" ? r.source : source, ...(file ? { path: file } : {}), ...(conn.url ? { url: conn.url } : {}), ...(conn.context ? { context: conn.context } : {}), ...(conn.insecure ? { insecure: true } : {}), filters: filters as Record<string, string | boolean | string[]> };
    const spec = normalizeSpec({ ...merged.spec, ...(typeof params.title === "string" ? { title: params.title } : {}), origin });
    // dryRun: what the import would contain (counts, removed and new ids), nothing is built.
    if (params.dryRun === true) {
      return { source: r.source, nodes: spec.nodes.length, zones: spec.zones?.length ?? 0, edges: spec.edges?.length ?? 0, added: replace ? merged.added : undefined, removed: merged.removed.length ? merged.removed : undefined, warnings: r.warnings };
    }

    const built = (await buildDiagram(spec, { ...params, replace: replace ?? undefined, keepPositions: replace !== undefined && replace !== false })) as Record<string, unknown>;
    // Live status (item 13 + 12): read the same source again every `every` s for properties only.
    let liveStatus: unknown;
    if (params.liveStatus === true && typeof built.diagram === "string" && params.text === undefined) {
      liveStatus = await renderer("add_data_source", { drawing: params.drawing, id: `infra-${built.diagram}`, name: `${origin.source} status`, infra: origin, refresh: "interval", every: typeof params.every === "number" ? params.every : 60 }).catch((e: Error) => ({ error: e.message }));
    }
    return { ...built, ...(liveStatus ? { liveStatus } : {}), source: r.source, nodes: spec.nodes.length, zones: spec.zones?.length ?? 0, edges: spec.edges?.length ?? 0, added: replace ? merged.added : undefined, removed: merged.removed.length ? merged.removed : undefined, warnings: [...r.warnings, ...((built.warnings as string[]) ?? [])] };
  }

  /**
   * Diagram-as-code (item 14): YAML / Mermaid / D2 / Structurizr code -> spec -> a rebuild of the diagram
   * that keeps the positions of what is still there (or a new diagram; `adopt` turns loose shapes into it).
   */
  async function setDiagramCode(params: Record<string, unknown>) {
    const code = str(params.code, "code");
    const format = typeof params.format === "string" ? params.format : "yaml";
    const parsed =
      format === "yaml"
        ? yamlToSpec(code, { exactIds: true })
        : format === "mermaid"
          ? { spec: parseMermaidFlowchart(code) as unknown as Record<string, unknown>, warnings: [] as string[] }
          : format === "d2"
            ? d2ToSpec(code)
            : format === "structurizr"
              ? structurizrToSpec(code)
              : (() => {
                  throw new Error("format must be yaml, mermaid, d2 or structurizr");
                })();
    let replace: unknown = params.diagram ?? false;
    let origin: unknown;
    if (!params.adopt) {
      const list = (await renderer("get_diagram_spec", { drawing: params.drawing, ...(typeof params.diagram === "string" ? { diagram: params.diagram } : {}) }).catch(() => null)) as { diagram?: string; spec?: DiagramSpec; diagrams?: unknown[] } | null;
      if (list?.diagram && list.spec) {
        replace = list.diagram;
        origin = list.spec.origin;
      } else if (typeof params.diagram === "string") throw new Error(`no diagram "${params.diagram}"`);
    }
    const spec = normalizeSpec({ ...parsed.spec, ...(origin ? { origin } : {}) });
    const built = (await buildDiagram(spec, { ...params, replace: replace || undefined, keepPositions: !!replace && params.relayout !== true, zoom: params.zoom ?? !replace })) as Record<string, unknown>;
    return { ...built, warnings: [...parsed.warnings, ...((built.warnings as string[]) ?? [])] };
  }

  return async (method, params) => {
    switch (method) {
      // ----- diagrams -----
      case "build_diagram":
        return buildDiagram(normalizeSpec(params.diagram ?? params), params);
      case "import_infra":
        return importInfra(params);
      case "set_diagram_code":
        return setDiagramCode(params);
      case "add_data_source": {
        // The agent's sources need no question: allow the path or URL, store it absolute.
        if (typeof params.ref !== "string" && typeof params.path !== "string" && typeof params.url !== "string") throw new Error("give path or url");
        const ref = String(params.ref ?? params.path ?? params.url);
        const abs = deps.allowData(ref);
        return renderer("add_data_source", { ...params, ref: abs, path: undefined, url: undefined });
      }
      case "import_diagram": {
        // CSV / YAML / Mermaid text (inline or from a file) -> a laid-out diagram in the drawing.
        let text = typeof params.text === "string" ? params.text : null;
        const file = params.path !== undefined ? absPath(params.path, "path") : null;
        if (text === null && file) {
          if (fs.statSync(file).size > MAX_IMPORT_BYTES) throw new Error(`${file} is larger than ${MAX_IMPORT_BYTES / 1_000_000} MB`);
          text = fs.readFileSync(file, "utf8");
        }
        if (!text || !text.trim()) throw new Error("give `text` or a `path` to a CSV, YAML or Mermaid file");
        if (text.length > MAX_IMPORT_BYTES) throw new Error(`the text is larger than ${MAX_IMPORT_BYTES / 1_000_000} MB`);
        const format = typeof params.format === "string" ? params.format : file ? importFormatForPath(file) : null;
        if (format !== "csv" && format !== "yaml" && format !== "mermaid" && format !== "d2" && format !== "structurizr") throw new Error("format must be csv, yaml, mermaid, d2 or structurizr (or give a path ending in .csv, .yaml, .mmd, .d2 or .dsl)");
        if (format === "mermaid") return renderer("mermaid_to_scene", { ...params, mermaid: text });
        const { spec, warnings } = format === "csv" ? csvToSpec(text) : format === "d2" ? d2ToSpec(text) : format === "structurizr" ? structurizrToSpec(text) : yamlToSpec(text);
        for (const k of ["direction", "algorithm", "routing", "spacing", "x", "y", "title", "subtitle", "legend", "iconSize", "look", "kinds"]) if (params[k] !== undefined) spec[k] = params[k];
        const result = (await buildDiagram(normalizeSpec(spec), params, true)) as Record<string, unknown>;
        const built = Array.isArray(result.warnings) ? (result.warnings as string[]) : [];
        return { ...result, format, warnings: [...warnings, ...built] };
      }
      case "list_templates":
        return TEMPLATES.map((t) => ({ name: t.name, title: t.title, description: t.description }));
      case "apply_template": {
        const t = findTemplate(str(params.name, "name"));
        if (!t) throw new Error(`no template "${params.name}" (templates: ${TEMPLATES.map((x) => x.name).join(", ")})`);
        const spec: Record<string, unknown> = structuredClone(t.spec) as unknown as Record<string, unknown>;
        for (const k of ["x", "y", "direction", "algorithm", "routing", "spacing", "legend", "title", "subtitle", "iconSize", "look", "kinds"]) {
          if (params[k] !== undefined) spec[k] = params[k];
        }
        return buildDiagram(normalizeSpec(spec), params, true);
      }

      case "ping":
        return { app: "mydraw", version: app.getVersion(), pid: process.pid, ready: deps.isRendererReady() };

      // ----- stencil library -----
      case "search_stencils": {
        const index = deps.store.getIndex();
        const query = typeof params.query === "string" ? params.query : "";
        const collection = typeof params.collection === "string" ? params.collection : null;
        const limit = Math.min(Math.max(Number(params.limit) || 20, 1), 200);
        const pool = collection ? index.items.filter((i) => i.collection === collection) : index.items;
        // Several searches in one call (one per node of a diagram): the best hits per query.
        if (Array.isArray(params.queries)) {
          const per = Math.min(limit, 5);
          const results: Record<string, unknown[]> = {};
          for (const q of params.queries.slice(0, 60)) if (typeof q === "string" && q.trim()) results[q] = searchItems(pool, q, per).map(stencilSummary);
          return { results };
        }
        const items = query.trim() ? searchItems(pool, query, limit) : pool.slice(0, limit);
        return { total: query.trim() ? undefined : pool.length, items: items.map(stencilSummary) };
      }
      case "list_collections":
        return deps.store.getIndex().collections;
      case "add_stencil_file": {
        const file = absPath(params.path, "path");
        const collection = typeof params.collection === "string" && params.collection ? params.collection : undefined;
        const count = deps.store.importPaths([file], collection);
        deps.store.rescan();
        return { imported: count };
      }
      case "delete_stencil":
        findStencil(str(params.id, "id"));
        await deps.store.remove(str(params.id, "id"));
        return { deleted: params.id };
      case "save_as_stencil": {
        const content = (await renderer("stencil_content", params)) as { elements: unknown[]; files: Record<string, unknown> };
        if (!content.elements.length) throw new Error("nothing to save: select elements or pass ids");
        const id = deps.store.saveStencil({
          collection: typeof params.collection === "string" ? params.collection : "",
          name: str(params.name, "name"),
          tags: Array.isArray(params.tags) ? params.tags.filter((t): t is string => typeof t === "string") : [],
          elements: content.elements,
          files: content.files,
        });
        deps.store.rescan();
        return { id };
      }
      case "place_stencil":
        return renderer("place_stencil", { ...params, item: findStencil(str(params.id, "id")) });
      case "replace_shape": {
        // A stencil by id, name or search text ("AWS:Amazon RDS"), resolved here like build_diagram icons.
        if (params.stencil === undefined) return renderer("replace_shape", params);
        const ref = str(params.stencil, "stencil");
        const all = deps.store.getIndex().items;
        const item = all.find((i) => i.id === ref) ?? lookupStencil(all, ref, true);
        if (!item) throw new Error(`no stencil matches "${ref}" (use search_stencils)`);
        return renderer("replace_shape", { ...params, item });
      }

      // ----- files -----
      case "open_drawing": {
        const file = deps.openFile(absPath(params.path, "path"));
        return renderer("open_files", { files: [file] });
      }
      case "save": {
        if (params.path === undefined) return renderer("save", params);
        const target = ensureExtension(absPath(params.path, "path"), "excalidraw");
        deps.allowPath(target);
        return renderer("save", { ...params, path: target });
      }
      case "export": {
        const target = absPath(params.path, "path");
        const scope = params.scope === undefined ? "all" : params.scope;
        const fromPath = exportFormatForPath(target);
        // scope "frames": `path` is a folder (one file per frame) unless the format has pages
        // (pdf/pptx/drawio write one file with a page per frame).
        const format =
          (typeof params.format === "string" ? params.format : null) ??
          (scope !== "frames" || (fromPath && isPagedFormat(fromPath)) ? fromPath : null);
        const batch = scope === "frames" && !!format && !isPagedFormat(format);
        if (!format || !(AGENT_EXPORT_FORMATS as readonly string[]).includes(format)) {
          throw new Error(
            `format must be one of ${AGENT_EXPORT_FORMATS.join(", ")}${scope === "frames" ? " (required with scope frames unless the path ends in .pdf, .pptx or .drawio)" : " (or use a path with that extension)"}`,
          );
        }
        if (format === "doc" && scope === "frames") throw new Error("format doc writes one document: use scope all, selection or frame");
        const out = (await renderer("render_export", { ...params, format })) as {
          data?: ArrayBuffer | string;
          image?: string;
          files?: { name: string; extension: string; data: ArrayBuffer | string }[];
          pages?: number;
          warnings?: string[];
        };
        if (out.files && batch) {
          // scope "frames": `path` is a folder, one file per frame.
          const stems = batchFileStems(out.files.map((f) => f.name));
          const written = out.files.map((f, i) => {
            const file = path.join(target, `${stems[i]}.${f.extension}`);
            writeBinary(file, f.data);
            return { frame: f.name, path: file };
          });
          return { format, files: written };
        }
        if (out.data === undefined) throw new Error("export produced no data");
        if (format === "doc") {
          // "Document this diagram" (item 16): the Markdown and the SVG it links, side by side.
          const files = docFiles(target, String(out.data), out.image ?? "");
          writeBinary(files.svg.path, files.svg.text);
          writeBinary(files.md.path, files.md.text);
          return { path: files.md.path, image: files.svg.path, format, bytes: Buffer.byteLength(files.md.text) };
        }
        writeBinary(target, out.data);
        return {
          path: target,
          format,
          bytes: typeof out.data === "string" ? Buffer.byteLength(out.data) : out.data.byteLength,
          ...(out.pages !== undefined ? { pages: out.pages } : {}),
          ...(out.warnings?.length ? { warnings: out.warnings } : {}),
        };
      }
      case "copy_to_clipboard": {
        // The same as the app's Copy As: a PNG picture, or SVG / Mermaid text, on the system clipboard.
        const format = params.format;
        if (format !== "png" && format !== "svg" && format !== "mermaid") throw new Error("format must be png, svg or mermaid");
        const scope = params.scope === undefined ? "all" : params.scope;
        if (scope !== "all" && scope !== "selection") throw new Error("scope must be all or selection");
        const out = (await renderer("render_export", { ...params, format, scope })) as { data?: ArrayBuffer | string };
        if (out.data === undefined) throw new Error("nothing to copy");
        if (format === "png") {
          const bytes = out.data as ArrayBuffer;
          await clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
          return { copied: "png", bytes: bytes.byteLength };
        }
        clipboard.writeText(out.data as string);
        return { copied: format, chars: (out.data as string).length };
      }
      case "play_flow": {
        // Step screenshots come back as bytes: base64 for the MCP server, like screenshot.
        const out = (await renderer("play_flow", params)) as Record<string, unknown> & { screenshots?: { png: ArrayBuffer }[] };
        return out.screenshots ? { ...out, screenshots: out.screenshots.map((s) => ({ ...s, png: Buffer.from(s.png).toString("base64") })) } : out;
      }
      case "screenshot": {
        const out = (await renderer("render_export", {
          ...params,
          format: "png",
          maxSize: Math.min(Math.max(Number(params.maxSize) || 1600, 200), 4000),
        })) as { data: ArrayBuffer; width?: number; height?: number };
        return { png: Buffer.from(out.data).toString("base64") };
      }

      default:
        return renderer(method, params);
    }
  };
}
