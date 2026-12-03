// Layers and tags (plan-upgrades item 22). Pure (no DOM, no Excalidraw).
//
// Drawing meta `layers: [{id, name, visible, locked}]` (the file's "mydrawData" key), bottom to top.
// The layer with id "default" always exists (`normalizeLayers` adds it); an element without
// customData.mydrawLayer, or naming a layer that is gone, is in it. A drawing with no layers stored
// has the default layer only and behaves as before.
// Per element: customData.mydrawLayer (layer id) and customData.mydrawTags (free-form labels).
// A bound text is in its container's layer and a zone title in its zone's; an arrow is in its own.
// Hidden layer = not drawn, not hit, not exported (pipeline `skip`); locked layer = drawn but not hit
// (pipeline `noHit`). Neither ever sets Excalidraw's own `locked`.

export const LAYER_KEY = "mydrawLayer";
export const TAGS_KEY = "mydrawTags";
export const DEFAULT_LAYER_ID = "default";
export const MASTER_LAYER_ID = "master";
export const LAYERS_MAX = 50;
const TAGS_MAX = 20;

export interface Layer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
}

export const defaultLayer = (): Layer => ({ id: DEFAULT_LAYER_ID, name: "Layer 1", visible: true, locked: false });

export interface LayerEl {
  id: string;
  type: string;
  isDeleted?: boolean;
  groupIds?: readonly string[];
  containerId?: string | null;
  frameId?: string | null;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  customData?: Record<string, unknown> | null;
}

const cleanName = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, 60) : "");

/** Untrusted `layers` -> valid layers with the default one present (empty input = []: no layers stored). */
export function normalizeLayers(raw: unknown): Layer[] {
  if (!Array.isArray(raw) || !raw.length) return [];
  const out: Layer[] = [];
  for (const l of raw) {
    if (!l || typeof l !== "object") continue;
    const r = l as Record<string, unknown>;
    const id = typeof r.id === "string" && /^[\w.-]{1,64}$/.test(r.id) ? r.id : null;
    const name = cleanName(r.name);
    if (!id || !name || out.some((x) => x.id === id)) continue;
    out.push({ id, name, visible: r.visible !== false, locked: r.locked === true });
    if (out.length >= LAYERS_MAX) break;
  }
  if (!out.length) return [];
  if (!out.some((l) => l.id === DEFAULT_LAYER_ID)) out.unshift(defaultLayer());
  return out;
}

/** The layers in use: the stored ones, or the default layer alone. */
export const layersOf = (stored: readonly Layer[] | null | undefined): Layer[] => (stored?.length ? [...stored] : [defaultLayer()]);

/** True when the stored layers change nothing (one visible, unlocked default layer): not worth saving. */
export const isPlainLayers = (layers: readonly Layer[]) => layers.length <= 1 && (!layers[0] || (layers[0].visible && !layers[0].locked && layers[0].id === DEFAULT_LAYER_ID && layers[0].name === "Layer 1"));

/** Tags of an element: trimmed, unique (case-insensitive), at most 20. */
export function tagsOf(el: { customData?: Record<string, unknown> | null } | null | undefined): string[] {
  return normalizeTags(el?.customData?.[TAGS_KEY]);
}

export function normalizeTags(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const out: string[] = [];
  for (const t of list) {
    if (typeof t !== "string") continue;
    const s = t.trim().replace(/\s+/g, "-").slice(0, 40);
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= TAGS_MAX) break;
  }
  return out;
}

/** customData with the tags set (empty = the key removed). Always an object. */
export function withTags(data: Record<string, unknown> | null | undefined, tags: readonly string[]): Record<string, unknown> {
  const out = { ...(data ?? {}) };
  const t = normalizeTags(tags);
  if (t.length) out[TAGS_KEY] = t;
  else delete out[TAGS_KEY];
  return out;
}

/** customData in layer `id` (the default layer = the key removed). Always an object. */
export function withLayer(data: Record<string, unknown> | null | undefined, id: string): Record<string, unknown> {
  const out = { ...(data ?? {}) };
  if (id === DEFAULT_LAYER_ID) delete out[LAYER_KEY];
  else out[LAYER_KEY] = id;
  return out;
}

/** A layer by id, else by name (case-insensitive). */
export function findLayer(layers: readonly Layer[], ref: string): Layer | undefined {
  const r = ref.trim();
  return layers.find((l) => l.id === r) ?? layers.find((l) => l.name.toLowerCase() === r.toLowerCase());
}

/** "layer-2", "layer-3", ... unique; names "Layer 2", ... unique. */
export function newLayer(layers: readonly Layer[], name?: string): Layer {
  let n = layers.length + 1;
  while (layers.some((l) => l.id === `layer-${n}` || l.name.toLowerCase() === `layer ${n}`)) n++;
  const want = cleanName(name);
  let nm = want || `Layer ${n}`;
  for (let i = 2; layers.some((l) => l.name.toLowerCase() === nm.toLowerCase()); i++) nm = `${want || "Layer"} ${i}`;
  return { id: `layer-${n}`, name: nm, visible: true, locked: false };
}

/** Raw layer id of an element (the default when missing or unknown). */
export function ownLayer(el: LayerEl, known: ReadonlySet<string>): string {
  const v = el.customData?.[LAYER_KEY];
  return typeof v === "string" && known.has(v) ? v : DEFAULT_LAYER_ID;
}

/** Layer of every live element: bound text -> its container's, zone title -> its zone's, an icon node's image and caption -> the node's. */
export function layerMap(elements: readonly LayerEl[], layers: readonly Layer[]): Map<string, string> {
  const known = new Set(layersOf(layers).map((l) => l.id));
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const nodeOfGroup = new Map<string, LayerEl>();
  for (const e of live) if (e.customData?.mydrawNode === "icon" && e.groupIds?.[0]) nodeOfGroup.set(e.groupIds[0], e);
  const out = new Map<string, string>();
  for (const e of live) {
    let owner = e;
    const node = e.groupIds?.[0] ? nodeOfGroup.get(e.groupIds[0]) : undefined;
    if (node) owner = node;
    if (e.type === "text" && e.containerId && byId.has(e.containerId)) owner = byId.get(e.containerId)!;
    const zone = e.customData?.mydrawZoneTitle;
    if (typeof zone === "string" && byId.has(zone)) owner = byId.get(zone)!;
    out.set(e.id, ownLayer(owner, known));
  }
  return out;
}

/** Elements per layer id (bound texts and zone titles not counted: they are part of something). */
export function layerCounts(elements: readonly LayerEl[], layers: readonly Layer[]): Record<string, number> {
  const map = layerMap(elements, layers);
  const out: Record<string, number> = Object.fromEntries(layersOf(layers).map((l) => [l.id, 0]));
  for (const e of elements) {
    if (e.isDeleted || (e.type === "text" && e.containerId) || e.customData?.mydrawZoneTitle) continue;
    const l = map.get(e.id);
    if (l) out[l] = (out[l] ?? 0) + 1;
  }
  return out;
}

const isLinear = (e: LayerEl) => e.type === "arrow" || e.type === "line";
const isFrame = (e: LayerEl) => e.type === "frame" || e.type === "magicframe";

/**
 * Ids not shown: elements in hidden layers, and with a tag filter (any of the tags, case-insensitive)
 * everything that does not match. A match brings its whole outermost group and its label; a zone
 * shows when it or something in it matches; an arrow without the tag shows when both its ends show;
 * frames (pages) always show.
 */
export function hiddenIds(elements: readonly LayerEl[], layers: readonly Layer[], tagFilter?: readonly string[] | null): Set<string> {
  const list = layersOf(layers);
  const vis = new Map(list.map((l) => [l.id, l.visible]));
  const map = layerMap(elements, list);
  const live = elements.filter((e) => !e.isDeleted);
  const hidden = new Set<string>();
  for (const e of live) if (vis.get(map.get(e.id)!) === false) hidden.add(e.id);
  const filter = (tagFilter ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!filter.length) return hidden;
  const byId = new Map(live.map((e) => [e.id, e]));
  const matches = (e: LayerEl) => tagsOf(e).some((t) => filter.includes(t.toLowerCase()));
  const shown = new Set<string>();
  const groups = new Map<string, LayerEl[]>();
  for (const e of live) {
    const g = e.groupIds?.at(-1);
    if (g) groups.set(g, [...(groups.get(g) ?? []), e]);
  }
  const show = (e: LayerEl) => {
    if (shown.has(e.id)) return;
    shown.add(e.id);
    const g = e.groupIds?.at(-1);
    for (const m of g ? (groups.get(g) ?? []) : []) shown.add(m.id);
  };
  for (const e of live) if (isFrame(e) || matches(e)) show(e);
  // Zones (inner ones first: a zone is shown when anything in it is).
  const zones = live.filter((e) => e.customData?.mydrawZone);
  for (let pass = 0; pass < 4; pass++)
    for (const z of zones) if (!shown.has(z.id) && live.some((e) => e.customData?.mydrawZoneId === z.id && shown.has(e.id))) show(z);
  for (const e of live) {
    if (shown.has(e.id) || !isLinear(e)) continue;
    const a = e.startBinding?.elementId;
    const b = e.endBinding?.elementId;
    if (a && b && shown.has(a) && shown.has(b)) show(e);
  }
  for (const e of live) {
    const owner = (e.type === "text" && e.containerId && byId.get(e.containerId)) || (typeof e.customData?.mydrawZoneTitle === "string" && byId.get(e.customData.mydrawZoneTitle as string)) || null;
    if (owner && shown.has(owner.id)) shown.add(e.id);
  }
  for (const e of live) if (!shown.has(e.id)) hidden.add(e.id);
  return hidden;
}

/** Ids in locked layers (drawn, not selectable). */
export function lockedIds(elements: readonly LayerEl[], layers: readonly Layer[]): Set<string> {
  const list = layersOf(layers);
  const locked = new Set(list.filter((l) => l.locked).map((l) => l.id));
  const out = new Set<string>();
  if (!locked.size) return out;
  for (const [id, l] of layerMap(elements, list)) if (locked.has(l)) out.add(id);
  return out;
}

/** Ids an export leaves out: "visible" = what the screen hides, "all" = nothing, a list = layers not named. */
export function exportHidden(elements: readonly LayerEl[], layers: readonly Layer[], tagFilter: readonly string[] | null | undefined, which: "visible" | "all" | readonly string[]): Set<string> {
  if (which === "all") return new Set();
  if (which === "visible") return hiddenIds(elements, layers, tagFilter);
  const list = layersOf(layers);
  const keep = new Set(which.map((r) => findLayer(list, r)?.id).filter((x): x is string => !!x));
  const out = new Set<string>();
  for (const [id, l] of layerMap(elements, list)) if (!keep.has(l)) out.add(id);
  return out;
}

/**
 * Element ids in stacking order by layer (bottom layer first), keeping the order inside a layer.
 * Frames stay at the bottom. Returns null when the order does not change.
 */
export function orderByLayers(elements: readonly LayerEl[], layers: readonly Layer[]): string[] | null {
  const list = layersOf(layers);
  const rank = new Map(list.map((l, i) => [l.id, i]));
  const map = layerMap(elements, list);
  const live = elements.filter((e) => !e.isDeleted);
  const keyed = live.map((e, i) => ({ id: e.id, i, r: isFrame(e) ? -1 : (rank.get(map.get(e.id) ?? DEFAULT_LAYER_ID) ?? 0) }));
  const sorted = [...keyed].sort((a, b) => a.r - b.r || a.i - b.i);
  return sorted.every((s, i) => s.id === keyed[i].id) ? null : sorted.map((s) => s.id);
}

/** Every tag used in the drawing, sorted, with counts. */
export function allTags(elements: readonly LayerEl[]): Array<{ tag: string; count: number }> {
  const m = new Map<string, { tag: string; count: number }>();
  for (const e of elements) {
    if (e.isDeleted) continue;
    for (const t of tagsOf(e)) {
      const k = t.toLowerCase();
      const cur = m.get(k);
      if (cur) cur.count++;
      else m.set(k, { tag: t, count: 1 });
    }
  }
  return [...m.values()].sort((a, b) => a.tag.localeCompare(b.tag));
}

/** Move a layer to `index` (bottom = 0). */
export function moveLayer(layers: readonly Layer[], id: string, index: number): Layer[] {
  const list = layersOf(layers);
  const from = list.findIndex((l) => l.id === id);
  if (from < 0) return list;
  const out = [...list];
  const [l] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, index)), 0, l);
  return out;
}
