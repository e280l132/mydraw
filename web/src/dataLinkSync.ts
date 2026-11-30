// Live data linking (plan-upgrades item 12; pure parts in shared/dataLink.ts). Each open drawing
// registers here (App: `registerDataLinks` per tab); its sources are read through the bridge (main
// checks the path, web/src/... -> app/src/dataSources.ts), files watched, URLs polled. Rows become node
// properties (applyProperties; customData, NEVER: not an undo step), and the keys a source set are noted
// in customData.mydrawLinked so the Properties section shows them read-only. Rules, placeholders and
// badges then react through App's onChange.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { LINKED_KEY, matchRows, parseRows, type DataNode, type DataSource } from "../../shared/dataLink";
import { applyProperties } from "../../shared/properties";
import { DATA_EVENT, getDataSources } from "./drawingMeta";
import { isRuleTarget } from "./rulesSync";

type El = ExcalidrawElement;
type Loose = Record<string, unknown>;

export interface SourceStatus {
  ok: boolean;
  error?: string;
  rows: number;
  matched: number;
  unmatched: string[];
  /** The shapes the rows matched, by their label's first line (for the dialog's preview). */
  matches?: string[];
  columns: string[];
  at: number;
  abs?: string;
}

interface Link {
  api: ExcalidrawImperativeAPI;
  getFile(): string | null;
  watched: Map<string, string>; // source id -> watched absolute path
  timers: Map<string, number>;
  key: string;
  status: Map<string, SourceStatus>;
}

const bridge = window.mydraw;
const links = new Map<ExcalidrawImperativeAPI, Link>();
export const DATA_STATUS_EVENT = "mydraw-data-status";
let listening = false;

/** The nodes data can land on, with their label's first line. */
export function dataNodes(elements: readonly El[]): DataNode[] {
  const labels = new Map<string, string>();
  for (const e of elements) {
    const c = (e as El & { containerId?: string | null }).containerId;
    if (e.type === "text" && c) labels.set(c, (e as El & { originalText?: string; text: string }).originalText ?? (e as El & { text: string }).text);
  }
  return elements.filter(isRuleTarget).map((e) => ({ id: e.id, label: labels.get(e.id) ?? "", props: e.customData as Loose | undefined }));
}

/** Elements changed by one source's rows. */
export function dataChanges(elements: readonly El[], source: DataSource, text: string): { changed: El[]; status: Omit<SourceStatus, "at" | "abs"> } {
  const rows = parseRows(text, source.format);
  const r = matchRows(rows, dataNodes(elements), source);
  const changed: El[] = [];
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const [id, props] of r.patches) {
    const el = byId.get(id);
    if (!el) continue;
    const data = { ...(applyProperties(el.customData as Loose | undefined, props) ?? {}) };
    const linked = { ...((data[LINKED_KEY] as Record<string, { name: string; keys: string[] }> | undefined) ?? {}) };
    linked[source.id] = { name: source.name, keys: Object.keys(props) };
    data[LINKED_KEY] = linked;
    if (JSON.stringify(data) !== JSON.stringify(el.customData ?? {})) changed.push(newElementWith(el, { customData: data } as never));
  }
  const columns = rows.length ? Object.keys(rows[0]) : [];
  const names = new Map(dataNodes(elements).map((n) => [n.id, (n.label.split("\n")[0] || n.id).trim()]));
  const matches = [...r.patches.keys()].map((id) => names.get(id) ?? id);
  return { changed, status: { ok: true, rows: rows.length, matched: r.patches.size, unmatched: r.unmatched, matches, columns } };
}

export async function refreshSource(api: ExcalidrawImperativeAPI, source: DataSource): Promise<SourceStatus> {
  const link = links.get(api);
  const base = link?.getFile() ?? null;
  let status: SourceStatus;
  try {
    const { abs, text } = source.infra ? { abs: source.ref, text: await bridge.readInfraStatus(source.infra) } : await bridge.readDataSource(source.ref, base);
    const { changed, status: s } = dataChanges(api.getSceneElements(), source, text);
    if (changed.length) {
      const by = new Map(changed.map((c) => [c.id, c]));
      api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => by.get(e.id) ?? e), captureUpdate: CaptureUpdateAction.NEVER });
    }
    status = { ...s, at: Date.now(), abs };
  } catch (e) {
    status = { ok: false, error: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e), rows: 0, matched: 0, unmatched: [], columns: [], at: Date.now() };
  }
  link?.status.set(source.id, status);
  window.dispatchEvent(new CustomEvent(DATA_STATUS_EVENT, { detail: { api, id: source.id, status } }));
  return status;
}

/** Refresh every source of a drawing (or one). */
export async function refreshAll(api: ExcalidrawImperativeAPI, id?: string): Promise<Record<string, SourceStatus>> {
  const out: Record<string, SourceStatus> = {};
  for (const s of getDataSources(api)) if (!id || s.id === id) out[s.id] = await refreshSource(api, s);
  return out;
}

export const sourceStatus = (api: ExcalidrawImperativeAPI, id: string): SourceStatus | undefined => links.get(api)?.status.get(id);

function stop(link: Link) {
  for (const abs of link.watched.values()) void bridge.unwatchDataSource(abs);
  for (const t of link.timers.values()) window.clearInterval(t);
  link.watched.clear();
  link.timers.clear();
}

/** (Re)start watchers and timers for a drawing's sources, then read them all. */
async function restart(link: Link) {
  const sources = getDataSources(link.api);
  const key = JSON.stringify([sources, link.getFile()]);
  if (key === link.key) return;
  link.key = key;
  stop(link);
  for (const s of sources) {
    if (s.refresh === "watch") {
      try {
        link.watched.set(s.id, await bridge.watchDataSource(s.ref, link.getFile()));
      } catch {
        // the read below reports the problem
      }
    } else if (s.refresh === "interval") {
      link.timers.set(s.id, window.setInterval(() => void refreshSource(link.api, s), (s.every ?? 60) * 1000));
    }
  }
  for (const s of sources) await refreshSource(link.api, s);
}

/** App: a drawing is open (call again when its file path changes). Returns an unregister function. */
export function registerDataLinks(api: ExcalidrawImperativeAPI, getFile: () => string | null): () => void {
  if (!listening) {
    listening = true;
    bridge.onDataChanged((abs: string) => {
      for (const l of links.values()) for (const [id, w] of l.watched) if (w === abs) {
        const s = getDataSources(l.api).find((x) => x.id === id);
        if (s) void refreshSource(l.api, s);
      }
    });
    window.addEventListener(DATA_EVENT, (e) => {
      const api = (e as CustomEvent<ExcalidrawImperativeAPI>).detail;
      const l = api && links.get(api);
      if (l) void restart(l);
    });
  }
  let link = links.get(api);
  if (!link) {
    link = { api, getFile, watched: new Map(), timers: new Map(), key: "", status: new Map() };
    links.set(api, link);
  } else link.getFile = getFile;
  void restart(link);
  return () => {
    const l = links.get(api);
    if (!l) return;
    stop(l);
    links.delete(api);
  };
}

/** Keys of a node's properties that a data source sets (Properties shows them read-only). */
export function linkedKeys(el: El | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const linked = el?.customData?.[LINKED_KEY] as Record<string, { name: string; keys: string[] }> | undefined;
  if (!linked || typeof linked !== "object") return out;
  for (const v of Object.values(linked)) for (const k of v?.keys ?? []) out.set(k.toLowerCase(), v.name);
  return out;
}

/** "name: error" of the first data source of a drawing that could not be read, or null. */
export function failedSource(api: ExcalidrawImperativeAPI): string | null {
  const l = links.get(api);
  if (!l) return null;
  for (const s of getDataSources(api)) {
    const st = l.status.get(s.id);
    if (st && !st.ok) return `${s.name}: ${st.error ?? "could not be read"}`;
  }
  return null;
}
