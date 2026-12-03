// Drafts / future state (plan-upgrades item 31, IcePanel drafts). A draft is a set of changes to a
// drawing kept apart from it until the user applies or discards it: stored in the drawing's file
// ("mydrawData" `drafts`) as a delta against the scene it was made from:
//   added    elements the draft adds (whole elements)
//   changed  elements the draft edits (whole elements, the draft's version)
//   removed  ids of elements the draft deletes
//   base     fingerprint of each changed / removed element as it was when the draft took it, so an
//            element edited in the drawing meanwhile shows up as a conflict when the draft is applied
//   baseHash hash of the whole base scene (tells whether the drawing changed since the draft was stored)
// Pure (no DOM, no Excalidraw); tests/drafts.test.ts. The renderer glue is web/src/drafts.ts.

export interface DraftEl {
  id: string;
  type?: string;
  isDeleted?: boolean;
  version?: number;
  versionNonce?: number;
  boundElements?: readonly { id: string; type: string }[] | null;
  containerId?: string | null;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  fileId?: string | null;
  [k: string]: unknown;
}

export interface Draft {
  id: string;
  name: string;
  /** ms since 1970. */
  created: number;
  baseHash: string;
  base: Record<string, string>;
  added: DraftEl[];
  changed: DraftEl[];
  removed: string[];
  /** Image files only the draft's elements use (id -> Excalidraw BinaryFileData). */
  files?: Record<string, unknown>;
  /**
   * Drawing data the draft tab changed (rules, flows, layers, components, data sources): per list,
   * the drawing's list when the draft took it and the draft's list. Apply merges them by item id.
   */
  meta?: DraftMeta;
}

/** The drawing-data lists a draft carries back (items have an `id`). */
export const DRAFT_META_KEYS = ["rules", "flows", "layers", "components", "dataSources"] as const;
export type DraftMetaKey = (typeof DRAFT_META_KEYS)[number];
export type MetaLists = Partial<Record<DraftMetaKey, readonly unknown[]>>;
export type DraftMeta = Partial<Record<DraftMetaKey, { base: unknown[]; draft: unknown[] }>>;

const itemId = (v: unknown): string | null => (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);

/**
 * What the draft tab changed in the drawing data: lists that differ from `base` (the drawing's when
 * the tab opened). A list the draft already carried keeps its first base. Undefined = none.
 */
export function draftMetaDelta(base: MetaLists, current: MetaLists, prev?: DraftMeta): DraftMeta | undefined {
  const out: DraftMeta = {};
  for (const k of DRAFT_META_KEYS) {
    const b = [...(base[k] ?? [])];
    const c = [...(current[k] ?? [])];
    const first = prev?.[k]?.base ?? b;
    if (JSON.stringify(c) === JSON.stringify(first)) continue;
    if (JSON.stringify(c) === JSON.stringify(b) && !prev?.[k]) continue;
    out[k] = { base: first, draft: c };
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Three-way merge of one list by item id: what the draft added, changed or removed (against `base`)
 * wins; items the drawing added or changed meanwhile are kept. Order: the draft's, then the
 * drawing's new items.
 */
export function mergeMetaList(base: readonly unknown[], draft: readonly unknown[], current: readonly unknown[]): unknown[] {
  const json = (v: unknown) => JSON.stringify(v);
  const baseById = new Map(base.map((v) => [itemId(v), v]));
  const draftIds = new Set(draft.map(itemId));
  const curById = new Map(current.map((v) => [itemId(v), v]));
  const out: unknown[] = [];
  for (const d of draft) {
    const id = itemId(d);
    const b = baseById.get(id);
    const c = curById.get(id);
    // Unchanged in the draft: the drawing's version (it may have changed it); gone from the drawing: gone.
    if (b !== undefined && json(b) === json(d)) {
      if (c !== undefined) out.push(c);
    } else out.push(d);
  }
  for (const c of current) {
    const id = itemId(c);
    if (draftIds.has(id)) continue;
    // Removed in the draft: stays removed. New in the drawing: kept.
    if (baseById.has(id)) continue;
    out.push(c);
  }
  return out;
}

/** The drawing's lists with the draft's changes merged in (only the lists the draft changed). */
export function applyDraftMeta(current: MetaLists, meta: DraftMeta | undefined): MetaLists {
  const out: MetaLists = {};
  if (!meta) return out;
  for (const k of DRAFT_META_KEYS) {
    const m = meta[k];
    if (m) out[k] = mergeMetaList(m.base, m.draft, current[k] ?? []);
  }
  return out;
}

export type ConflictKind = "edited" | "deleted";

/** An element the draft changes or removes that the drawing also changed since the draft took it. */
export interface DraftConflict {
  id: string;
  /** edited = changed in the drawing too; deleted = the drawing deleted what the draft edits. */
  kind: ConflictKind;
  /** What the draft does to it. */
  draft: "changed" | "removed";
}

export type Resolution = "draft" | "current";

export const DRAFTS_MAX = 50;
const NAME_MAX = 80;

/** Bookkeeping that does not make an element different. */
const IGNORED = new Set(["version", "versionNonce", "updated", "seed", "index", "boundElements"]);

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** What an element looks like and holds, without Excalidraw's bookkeeping (8 hex digits). */
export function fingerprint(el: DraftEl): string {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(el)) if (!IGNORED.has(k)) o[k] = v;
  return fnv(stable(o));
}

const isLive = (e: DraftEl) => !e.isDeleted;
const liveMap = (els: readonly DraftEl[]) => new Map(els.filter(isLive).map((e) => [e.id, e]));

/** One hash for a whole scene (live elements, any order). */
export function sceneFingerprint(els: readonly DraftEl[]): string {
  return fnv(
    els
      .filter(isLive)
      .map((e) => `${e.id}:${fingerprint(e)}`)
      .sort()
      .join("|"),
  );
}

const boundKey = (e: DraftEl) =>
  (e.boundElements ?? [])
    .map((b) => b.id)
    .sort()
    .join(",");

export function cleanDraftName(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
  return s || "Draft";
}

export function newDraftId(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

/**
 * The draft that turns `base` into `edited`. `prev` = the draft being edited: elements it already
 * touched keep their original base fingerprint, so a conflict found earlier is not lost by re-storing.
 */
export function draftFromScenes(
  base: readonly DraftEl[],
  edited: readonly DraftEl[],
  opts: { id?: string; name?: string; created?: number; prev?: Draft | null; files?: Record<string, unknown> } = {},
): Draft {
  const b = liveMap(base);
  const e = liveMap(edited);
  const prev = opts.prev ?? null;
  const added: DraftEl[] = [];
  const changed: DraftEl[] = [];
  const removed: string[] = [];
  const fp: Record<string, string> = {};
  for (const [id, el] of e) {
    const old = b.get(id);
    if (!old) {
      // The drawing deleted an element the draft edits: still a change (a conflict on apply), not an add.
      if (prev?.base[id] !== undefined && prev.changed.some((c) => c.id === id)) {
        changed.push(el);
        fp[id] = prev.base[id];
      } else added.push(el);
      continue;
    }
    if (fingerprint(old) !== fingerprint(el) || boundKey(old) !== boundKey(el)) {
      changed.push(el);
      fp[id] = prev?.base[id] ?? fingerprint(old);
    }
  }
  for (const [id, old] of b) {
    if (e.has(id)) continue;
    removed.push(id);
    fp[id] = prev?.base[id] ?? fingerprint(old);
  }
  return {
    id: opts.id ?? prev?.id ?? newDraftId(),
    name: cleanDraftName(opts.name ?? prev?.name),
    created: opts.created ?? prev?.created ?? Date.now(),
    baseHash: sceneFingerprint(base),
    base: fp,
    added,
    changed,
    removed,
    ...(opts.files && Object.keys(opts.files).length ? { files: opts.files } : {}),
  };
}

/** True when the draft changes nothing. */
export const isEmptyDraft = (d: Draft) => !d.added.length && !d.changed.length && !d.removed.length && !d.meta;

/** Elements the drawing changed (or deleted) since the draft took them, among those the draft changes or removes. */
export function draftConflicts(scene: readonly DraftEl[], draft: Draft): DraftConflict[] {
  const cur = liveMap(scene);
  const out: DraftConflict[] = [];
  for (const el of draft.changed) {
    const now = cur.get(el.id);
    if (!now) out.push({ id: el.id, kind: "deleted", draft: "changed" });
    else if (draft.base[el.id] !== undefined && fingerprint(now) !== draft.base[el.id] && fingerprint(now) !== fingerprint(el)) out.push({ id: el.id, kind: "edited", draft: "changed" });
  }
  for (const id of draft.removed) {
    const now = cur.get(id);
    if (now && draft.base[id] !== undefined && fingerprint(now) !== draft.base[id]) out.push({ id, kind: "edited", draft: "removed" });
  }
  return out;
}

const bump = <T extends DraftEl>(el: T, over: DraftEl | undefined, nonce: () => number): T => ({ ...el, version: Math.max(el.version ?? 1, over?.version ?? 1) + 1, versionNonce: nonce() });

/**
 * Bindings made whole after a merge: an arrow's start / end shape and a label's container list
 * them in `boundElements`; entries pointing at elements that are gone are dropped. Returns the
 * elements (changed ones bumped) in the same order.
 */
export function repairBindings<T extends DraftEl>(elements: readonly T[], nonce: () => number = randomNonce): T[] {
  const live = liveMap(elements);
  const want = new Map<string, Map<string, string>>();
  const need = (owner: string, id: string, type: string) => {
    if (!live.has(owner)) return;
    let m = want.get(owner);
    if (!m) want.set(owner, (m = new Map()));
    m.set(id, type);
  };
  for (const el of live.values()) {
    if (el.type === "arrow" || el.type === "line") {
      if (el.startBinding?.elementId) need(el.startBinding.elementId, el.id, "arrow");
      if (el.endBinding?.elementId) need(el.endBinding.elementId, el.id, "arrow");
    }
    if (el.type === "text" && el.containerId) need(el.containerId, el.id, "text");
  }
  return elements.map((el) => {
    if (el.isDeleted) return el;
    let next: T = el;
    // Arrows bound to shapes that are gone lose the binding.
    if (el.startBinding?.elementId && !live.has(el.startBinding.elementId)) next = { ...next, startBinding: null };
    if (el.endBinding?.elementId && !live.has(el.endBinding.elementId)) next = { ...next, endBinding: null };
    const have = el.boundElements ?? [];
    const kept = have.filter((b) => {
      const other = live.get(b.id);
      if (!other) return false;
      if (b.type === "text") return other.containerId === el.id;
      return other.startBinding?.elementId === el.id || other.endBinding?.elementId === el.id || b.type !== "arrow";
    });
    const missing = [...(want.get(el.id) ?? new Map<string, string>())].filter(([id]) => !kept.some((b) => b.id === id)).map(([id, type]) => ({ id, type }));
    if (kept.length !== have.length || missing.length) next = { ...next, boundElements: kept.length || missing.length ? [...kept, ...missing] : null };
    return next === el ? el : bump(next, el, nonce);
  });
}

function randomNonce(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export interface AppliedDraft<T extends DraftEl> {
  elements: T[];
  conflicts: DraftConflict[];
  /** Ids the draft put in: added + changed (as chosen) + restored. */
  touched: string[];
  removed: string[];
}

/**
 * `scene` with the draft applied. Conflicts are settled by `resolve[id]`, else `prefer`
 * ("draft" = the draft wins). Changed elements keep their place in the scene order, added ones go on
 * top (index cleared so Excalidraw re-derives it), removed ones are marked deleted. Versions go up.
 */
export function applyDraft<T extends DraftEl>(
  scene: readonly T[],
  draft: Draft,
  opts: { resolve?: Record<string, Resolution>; prefer?: Resolution; nonce?: () => number } = {},
): AppliedDraft<T> {
  const nonce = opts.nonce ?? randomNonce;
  const prefer = opts.prefer ?? "draft";
  const conflicts = draftConflicts(scene, draft);
  const conflicted = new Map(conflicts.map((c) => [c.id, c]));
  const choose = (id: string): Resolution => (conflicted.has(id) ? (opts.resolve?.[id] ?? prefer) : "draft");
  const changed = new Map(draft.changed.map((e) => [e.id, e]));
  const removed = new Set(draft.removed);
  const added = new Map(draft.added.map((e) => [e.id, e]));
  const touched: string[] = [];
  const gone: string[] = [];
  const seen = new Set<string>();
  const out: T[] = scene.map((el) => {
    seen.add(el.id);
    const c = changed.get(el.id) ?? added.get(el.id);
    if (c) {
      if (choose(el.id) === "current") return el;
      touched.push(el.id);
      // Shapes keep the arrows bound to them in the drawing as well as the draft's.
      const bound = [...(c.boundElements ?? [])];
      for (const b of el.boundElements ?? []) if (!bound.some((x) => x.id === b.id)) bound.push(b);
      return bump({ ...(c as T), isDeleted: false, boundElements: bound.length ? bound : null }, el, nonce);
    }
    if (removed.has(el.id) && !el.isDeleted) {
      if (choose(el.id) === "current") return el;
      gone.push(el.id);
      return bump({ ...el, isDeleted: true }, el, nonce);
    }
    return el;
  });
  for (const c of draft.changed) {
    if (seen.has(c.id) || choose(c.id) === "current") continue;
    touched.push(c.id);
    out.push({ ...(c as T), isDeleted: false, index: null });
  }
  for (const a of draft.added) {
    if (seen.has(a.id)) continue;
    touched.push(a.id);
    out.push({ ...(a as T), isDeleted: false, index: null });
  }
  return { elements: repairBindings(out, nonce), conflicts, touched, removed: gone };
}

/** "2 added, 1 removed, 3 changed" (labels count as their own elements here; see diffScenes for the folded view). */
export function draftSummary(d: Pick<Draft, "added" | "changed" | "removed"> & { meta?: DraftMeta }): string {
  const metaWords: Record<DraftMetaKey, string> = { rules: "rules", flows: "flows", layers: "layers", components: "components", dataSources: "data sources" };
  const parts = [
    d.added.length && `${d.added.length} added`,
    d.removed.length && `${d.removed.length} removed`,
    d.changed.length && `${d.changed.length} changed`,
    ...DRAFT_META_KEYS.filter((k) => d.meta?.[k]).map((k) => `${metaWords[k]} edited`),
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
}

function elArray(raw: unknown): DraftEl[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is DraftEl => !!e && typeof e === "object" && typeof (e as DraftEl).id === "string" && typeof (e as DraftEl).type === "string");
}

/** Untrusted `drafts` from a file -> valid drafts (at most DRAFTS_MAX, unique ids). */
export function normalizeDrafts(raw: unknown): Draft[] {
  if (!Array.isArray(raw)) return [];
  const out: Draft[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const d = r as Record<string, unknown>;
    if (typeof d.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(d.id) || out.some((x) => x.id === d.id)) continue;
    const base: Record<string, string> = {};
    if (d.base && typeof d.base === "object") for (const [k, v] of Object.entries(d.base as Record<string, unknown>)) if (typeof v === "string") base[k] = v;
    const files = d.files && typeof d.files === "object" && !Array.isArray(d.files) ? (d.files as Record<string, unknown>) : undefined;
    out.push({
      id: d.id,
      name: cleanDraftName(d.name),
      created: typeof d.created === "number" && Number.isFinite(d.created) ? d.created : 0,
      baseHash: typeof d.baseHash === "string" ? d.baseHash : "",
      base,
      added: elArray(d.added),
      changed: elArray(d.changed),
      removed: Array.isArray(d.removed) ? d.removed.filter((x): x is string => typeof x === "string") : [],
      ...(files && Object.keys(files).length ? { files } : {}),
      ...(normalizeDraftMeta(d.meta) ? { meta: normalizeDraftMeta(d.meta) } : {}),
    });
    if (out.length >= DRAFTS_MAX) break;
  }
  return out;
}

function normalizeDraftMeta(raw: unknown): DraftMeta | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: DraftMeta = {};
  for (const k of DRAFT_META_KEYS) {
    const m = (raw as Record<string, unknown>)[k] as { base?: unknown; draft?: unknown } | undefined;
    if (m && Array.isArray(m.base) && Array.isArray(m.draft)) out[k] = { base: m.base, draft: m.draft };
  }
  return Object.keys(out).length ? out : undefined;
}

/** File ids the draft's elements use. */
export function draftFileIds(d: Pick<Draft, "added" | "changed">): string[] {
  return [...new Set([...d.added, ...d.changed].map((e) => e.fileId).filter((f): f is string => typeof f === "string" && !!f))];
}
