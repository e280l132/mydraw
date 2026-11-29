// Live data linking (plan-upgrades item 12). Pure. A drawing can name CSV / JSON sources (a file, or an
// http(s) URL); each row matches a node by a key column, and the row's other columns become the node's
// properties, updated whenever the source changes. With label placeholders (9), rules (10) and badges
// (11) the drawing becomes a live dashboard (a cron job writes status.csv).
// Sources live in the drawing's "mydrawData" key (shared/drawingMeta.ts); relative paths resolve from the
// drawing's folder, so a drawing and its CSV can move together.
import { parseCsv } from "./csv";

export const DATA_FORMATS = ["csv", "json"] as const;
export type DataFormat = (typeof DATA_FORMATS)[number];
export const REFRESH_MODES = ["watch", "interval", "manual"] as const;
export type RefreshMode = (typeof REFRESH_MODES)[number];
/** What a row's key is compared with: the node id, its hostname / name property, its label, or any of them. */
export const MATCH_ON = ["auto", "id", "hostname", "name", "label"] as const;
export type MatchOn = (typeof MATCH_ON)[number];

export interface DataSource {
  id: string;
  name: string;
  /** A file path (absolute, or relative to the drawing's folder) or an http(s) URL. */
  ref: string;
  format: DataFormat;
  /** Key column; default: the first of id / hostname / host / name / label in the data, else the first column. */
  key?: string;
  match: MatchOn;
  /** Only these columns become properties (default: all but the key). */
  columns?: string[];
  refresh: RefreshMode;
  /** Seconds between fetches for `interval` (min 10). */
  every?: number;
  /**
   * An infrastructure import's source (item 13) read again for status only: its nodes' properties
   * (status, ip, …) by node id, without a re-layout. `ref` is then "infra:<source>".
   */
  infra?: { source: string; path?: string; url?: string; context?: string; insecure?: boolean; filters?: Record<string, unknown> };
}

export type Row = Record<string, string>;

export const LINKED_KEY = "mydrawLinked";
export const MAX_DATA_BYTES = 2_000_000;

export const isUrl = (ref: string): boolean => /^https?:\/\//i.test(ref.trim());

/** Format from a ref's extension (default csv). */
export const formatOf = (ref: string): DataFormat => (/\.json(\?|#|$)/i.test(ref) ? "json" : "csv");

/** Rows of a source's text. CSV: header row + data rows. JSON: an array of objects, or {rows | items | data: [...]}. */
export function parseRows(text: string, format: DataFormat): Row[] {
  if (format === "csv") {
    const table = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ""));
    if (table.length < 1) return [];
    const head = table[0].map((h) => h.trim());
    return table.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()]).filter(([h]) => h)));
  }
  const data = JSON.parse(text) as unknown;
  const list = Array.isArray(data) ? data : data && typeof data === "object" ? ((data as Record<string, unknown>).rows ?? (data as Record<string, unknown>).items ?? (data as Record<string, unknown>).data) : null;
  if (!Array.isArray(list)) throw new Error("JSON data must be an array of objects, or {rows: [...]}");
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
    .map((o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)])));
}

/** The columns of some rows, in first-seen order. */
export function columnsOf(rows: readonly Row[]): string[] {
  const out: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!out.includes(k)) out.push(k);
  return out;
}

const KEY_GUESSES = ["id", "hostname", "host", "name", "label", "node"];

/** The key column to use for `rows`. */
export function keyColumn(rows: readonly Row[], key?: string): string | null {
  const cols = columnsOf(rows);
  if (key) return cols.find((c) => c.toLowerCase() === key.toLowerCase()) ?? null;
  for (const g of KEY_GUESSES) {
    const c = cols.find((x) => x.toLowerCase() === g);
    if (c) return c;
  }
  return cols[0] ?? null;
}

export interface DataNode {
  id: string;
  label: string;
  props: Record<string, unknown> | null | undefined;
}

const norm = (s: unknown) => (s === null || s === undefined ? "" : String(s).trim().toLowerCase());

/** What a node can be matched by under `match`. */
function nodeKeys(n: DataNode, match: MatchOn): string[] {
  const p = n.props ?? {};
  const hostname = norm(p.hostname ?? p.host ?? p.fqdn);
  const name = norm(p.name);
  const firstLine = norm(n.label.split("\n")[0]);
  const keys = match === "id" ? [norm(n.id)] : match === "hostname" ? [hostname] : match === "name" ? [name] : match === "label" ? [firstLine, norm(n.label)] : [norm(n.id), hostname, name, firstLine, norm(n.label)];
  return keys.filter(Boolean);
}

export interface MatchResult {
  /** Node id -> properties to set. */
  patches: Map<string, Record<string, string>>;
  /** Key values of rows that matched no node. */
  unmatched: string[];
  key: string | null;
}

/** Match rows to nodes; every matching node gets the row's columns (all but the key, or `columns`). */
export function matchRows(rows: readonly Row[], nodes: readonly DataNode[], source: Pick<DataSource, "key" | "match" | "columns">): MatchResult {
  const key = keyColumn(rows, source.key);
  const patches = new Map<string, Record<string, string>>();
  const unmatched: string[] = [];
  if (!key) return { patches, unmatched, key };
  const index = new Map<string, string[]>();
  for (const n of nodes) {
    for (const k of new Set(nodeKeys(n, source.match))) {
      const list = index.get(k) ?? [];
      list.push(n.id);
      index.set(k, list);
    }
  }
  const wanted = source.columns?.length ? new Set(source.columns.map((c) => c.toLowerCase())) : null;
  for (const r of rows) {
    const v = norm(r[key]);
    if (!v) continue;
    const ids = index.get(v);
    if (!ids) {
      unmatched.push(r[key]);
      continue;
    }
    const props = Object.fromEntries(Object.entries(r).filter(([c]) => c !== key && !c.toLowerCase().startsWith("mydraw") && (!wanted || wanted.has(c.toLowerCase()))));
    for (const id of ids) patches.set(id, { ...(patches.get(id) ?? {}), ...props });
  }
  return { patches, unmatched, key };
}

/** Untrusted sources (file, agent) -> sources; invalid ones dropped, ids unique. */
export function normalizeSources(raw: unknown): DataSource[] {
  if (!Array.isArray(raw)) return [];
  const out: DataSource[] = [];
  const ids = new Set<string>();
  for (const [i, x] of raw.entries()) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const infra = infraOf(r.infra);
    const ref = infra ? `infra:${infra.source}` : typeof r.ref === "string" ? r.ref.trim() : typeof r.path === "string" ? r.path.trim() : typeof r.url === "string" ? r.url.trim() : "";
    if (!ref || /^(file|javascript|data):/i.test(ref)) continue;
    let id = typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 64) : `data-${i + 1}`;
    while (ids.has(id)) id = `${id}-2`;
    ids.add(id);
    const refresh = infra ? (r.refresh === "manual" ? "manual" : "interval") : REFRESH_MODES.includes(r.refresh as never) ? (r.refresh as RefreshMode) : isUrl(ref) ? "interval" : "watch";
    const every = Number(r.every);
    out.push({
      id,
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 80) : infra ? `${infra.source} status` : baseName(ref),
      ref,
      format: infra ? "json" : DATA_FORMATS.includes(r.format as never) ? (r.format as DataFormat) : formatOf(ref),
      ...(infra ? { key: "id" } : typeof r.key === "string" && r.key.trim() ? { key: r.key.trim() } : {}),
      match: infra ? "id" : MATCH_ON.includes(r.match as never) ? (r.match as MatchOn) : "auto",
      ...(infra ? { infra } : {}),
      ...(Array.isArray(r.columns) && r.columns.every((c) => typeof c === "string") && r.columns.length ? { columns: r.columns as string[] } : {}),
      refresh,
      ...(refresh === "interval" ? { every: Number.isFinite(every) && every >= 10 ? Math.min(86400, Math.round(every)) : 60 } : {}),
    });
  }
  return out;
}

function infraOf(raw: unknown): DataSource["infra"] | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.source !== "string" || !/^[a-z]+$/.test(r.source)) return null;
  const out: NonNullable<DataSource["infra"]> = { source: r.source };
  for (const k of ["path", "url", "context"] as const) if (typeof r[k] === "string") out[k] = r[k] as string;
  if (r.insecure === true) out.insecure = true;
  if (r.filters && typeof r.filters === "object") out.filters = r.filters as Record<string, unknown>;
  return out;
}

/** An imported diagram's nodes as status rows (id + their properties), for an infra data source. */
export function infraRows(nodes: readonly { id: string; data?: Record<string, string> }[]): Row[] {
  return nodes.filter((n) => !n.data?.infraRemoved).map((n) => ({ id: n.id, ...(n.data ?? {}) }));
}

export function baseName(ref: string): string {
  const clean = ref.split(/[?#]/)[0].replace(/\/+$/, "");
  return clean.slice(clean.lastIndexOf("/") + 1) || ref;
}
