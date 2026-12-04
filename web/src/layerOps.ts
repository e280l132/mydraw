// Layers and tags, the renderer side. The model is pure in shared/layers.ts;
// the layer list lives in the drawing meta (web/src/drawingMeta.ts getLayers / setLayers, not part of
// undo). Per drawing (session only): the active layer (new elements land in it) and the tag filter.
// One pipeline stage "layers": skip = hidden layers and the tag filter (on screen; exports ask through
// `withLayersExport`), noHit = locked layers. Never touches Excalidraw's own `locked`.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import { isPressing } from "./pointerState";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  DEFAULT_LAYER_ID,
  exportHidden,
  findLayer,
  hiddenIds,
  LAYER_KEY,
  layersOf,
  lockedIds,
  MASTER_LAYER_ID,
  moveLayer,
  newLayer,
  orderByLayers,
  withLayer,
  withTags,
  tagsOf,
  type Layer,
} from "../../shared/layers";
import { changed, registerStage, unregisterStage, type RenderStage } from "./elementPipeline";
import { getLayers, setLayers } from "./drawingMeta";
import { withGroupsAndLabels, type El } from "./agent/sceneOps";
import { AFTER_COMMIT } from "./afterCommit";

type Loose = Record<string, unknown>;

interface LayerState {
  active: string;
  tagFilter: string[];
  hidden: Set<string>;
  locked: Set<string>;
  /** Ids seen so far (new ones land in the active layer). */
  known: Set<string> | null;
}

const states = new Map<ExcalidrawImperativeAPI, LayerState>();
let exportOverride: Set<string> | null = null;
const listeners = new Set<() => void>();

export function onLayersChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
const emit = () => {
  for (const l of listeners) l();
};

function stateOf(api: ExcalidrawImperativeAPI): LayerState {
  let s = states.get(api);
  if (!s) states.set(api, (s = { active: DEFAULT_LAYER_ID, tagFilter: [], hidden: new Set(), locked: new Set(), known: null }));
  return s;
}

/** Drop a closed drawing's state. */
export function forgetLayers(api: ExcalidrawImperativeAPI): void {
  if (states.delete(api)) updateStage();
}

const stage: RenderStage = {
  id: "layers",
  order: 5,
  skip(el, info) {
    if (info?.exporting && exportOverride) return exportOverride.has(el.id);
    for (const s of states.values()) if (s.hidden.has(el.id)) return true;
    return false;
  },
  noHit(el) {
    for (const s of states.values()) if (s.locked.has(el.id)) return true;
    return false;
  },
};
let registered = false;

/** The stage is registered only while something is hidden or locked (it costs every element a lookup). */
function updateStage() {
  const need = !!exportOverride || [...states.values()].some((s) => s.hidden.size || s.locked.size);
  if (need && !registered) {
    registered = true;
    registerStage(stage);
  } else if (!need && registered) {
    registered = false;
    unregisterStage(stage.id);
  } else if (need) changed();
}

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** Recompute what the drawing hides and locks; repaints when that changed. */
export function refreshLayers(api: ExcalidrawImperativeAPI, elements?: readonly ExcalidrawElement[]): void {
  const s = stateOf(api);
  const els = (elements ?? api.getSceneElements()) as unknown as El[];
  const layers = getLayers(api);
  if (!layers.some((l) => l.id === s.active)) s.active = DEFAULT_LAYER_ID;
  const plain = layers.every((l) => l.visible && !l.locked) && !s.tagFilter.length;
  const hidden = plain ? new Set<string>() : hiddenIds(els as never, layers, s.tagFilter);
  const locked = plain ? new Set<string>() : lockedIds(els as never, layers);
  if (sameSet(hidden, s.hidden) && sameSet(locked, s.locked)) return;
  s.hidden = hidden;
  s.locked = locked;
  updateStage();
  emit();
}

/** App onChange: new elements land in the active layer; hidden / locked sets follow the scene. */
export function syncLayers(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], st: AppState): void {
  const s = stateOf(api);
  const busy = !!(st.newElement || st.editingTextElement || (st as AppState & { multiElement?: unknown }).multiElement || isPressing(st));
  if (!busy) {
    const ids = new Set(elements.map((e) => e.id));
    const prev = s.known;
    s.known = ids;
    if (prev && s.active !== DEFAULT_LAYER_ID) {
      const fresh = elements.filter((e) => !e.isDeleted && !prev.has(e.id) && e.customData?.[LAYER_KEY] === undefined && !(e.type === "text" && (e as ExcalidrawElement & { containerId?: string | null }).containerId));
      if (fresh.length) {
        const active = s.active;
        setTimeout(() => {
          const byId = new Map(fresh.map((e) => [e.id, e]));
          const els = api.getSceneElementsIncludingDeleted().map((e) => (byId.has(e.id) && e.customData?.[LAYER_KEY] === undefined ? newElementWith(e, { customData: withLayer(e.customData as Loose, active) } as never) : e));
          api.updateScene({ elements: els, captureUpdate: AFTER_COMMIT });
        }, 0);
      }
    }
  }
  if (!states.has(api) || getLayers(api).length > 1 || !getLayers(api)[0].visible || getLayers(api)[0].locked || s.tagFilter.length || s.hidden.size || s.locked.size) refreshLayers(api, elements);
}

// ---------- state ----------

export interface LayerView {
  layers: Layer[];
  active: string;
  tagFilter: string[];
}

export function layerView(api: ExcalidrawImperativeAPI): LayerView {
  const s = stateOf(api);
  return { layers: getLayers(api), active: s.active, tagFilter: [...s.tagFilter] };
}

export function setActiveLayer(api: ExcalidrawImperativeAPI, ref: string): Layer {
  const l = findLayer(getLayers(api), ref);
  if (!l) throw new Error(`no layer "${ref}" (see list_layers)`);
  stateOf(api).active = l.id;
  emit();
  return l;
}

export function setTagFilter(api: ExcalidrawImperativeAPI, tags: readonly string[]): void {
  stateOf(api).tagFilter = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  refreshLayers(api);
  emit();
}

/** True when the element is hidden by its layer or the tag filter on this drawing's screen. */
export const isLayerHidden = (api: ExcalidrawImperativeAPI, id: string) => stateOf(api).hidden.has(id);

// ---------- commands (layer list: meta, not undoable; membership: customData, not undoable) ----------

function commitData(api: ExcalidrawImperativeAPI, changedEls: readonly El[], capture: (typeof CaptureUpdateAction)[keyof typeof CaptureUpdateAction] = CaptureUpdateAction.IMMEDIATELY) {
  if (!changedEls.length) return;
  const byId = new Map(changedEls.map((e) => [e.id, e]));
  api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e), captureUpdate: capture });
}

function saveLayers(api: ExcalidrawImperativeAPI, layers: Layer[]): Layer[] {
  const out = setLayers(api, layers);
  refreshLayers(api);
  emit();
  return out;
}

export function addLayer(api: ExcalidrawImperativeAPI, name?: string): Layer {
  const list = getLayers(api);
  const l = newLayer(list, name);
  saveLayers(api, [...list, l]);
  stateOf(api).active = l.id;
  emit();
  return l;
}

export function patchLayer(api: ExcalidrawImperativeAPI, ref: string, patch: Partial<Pick<Layer, "name" | "visible" | "locked">>): Layer {
  const list = getLayers(api);
  const l = findLayer(list, ref);
  if (!l) throw new Error(`no layer "${ref}" (see list_layers)`);
  const name = patch.name?.trim();
  if (name !== undefined && !name) throw new Error("a layer needs a name");
  if (name && list.some((x) => x.id !== l.id && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`there is already a layer named "${name}"`);
  const next = { ...l, ...(name ? { name } : {}), ...(patch.visible !== undefined ? { visible: patch.visible } : {}), ...(patch.locked !== undefined ? { locked: patch.locked } : {}) };
  saveLayers(api, list.map((x) => (x.id === l.id ? next : x)));
  return next;
}

/** Delete a layer: what is in it moves to the default layer. The default layer cannot go. */
export function deleteLayer(api: ExcalidrawImperativeAPI, ref: string): number {
  const list = getLayers(api);
  const l = findLayer(list, ref);
  if (!l) throw new Error(`no layer "${ref}" (see list_layers)`);
  if (l.id === DEFAULT_LAYER_ID) throw new Error("the default layer cannot be deleted");
  const moved = api.getSceneElements().filter((e) => e.customData?.[LAYER_KEY] === l.id) as El[];
  commitData(api, moved.map((e) => newElementWith(e as ExcalidrawElement, { customData: withLayer(e.customData as Loose, DEFAULT_LAYER_ID) } as never) as El));
  if (stateOf(api).active === l.id) stateOf(api).active = DEFAULT_LAYER_ID;
  saveLayers(api, list.filter((x) => x.id !== l.id));
  return moved.length;
}

/** Put elements (with their groups and labels) in a layer. Returns how many changed. */
export function moveToLayer(api: ExcalidrawImperativeAPI, ref: string, ids: readonly string[]): number {
  const l = findLayer(getLayers(api), ref);
  if (!l) throw new Error(`no layer "${ref}" (see list_layers)`);
  const els = withGroupsAndLabels(ids, api.getSceneElements() as El[], { contents: false });
  const out = els.filter((e) => (e.customData?.[LAYER_KEY] ?? DEFAULT_LAYER_ID) !== l.id).map((e) => newElementWith(e as ExcalidrawElement, { customData: withLayer(e.customData as Loose, l.id) } as never) as El);
  commitData(api, out);
  refreshLayers(api);
  return out.length;
}

/** Reorder a layer (bottom = 0): its elements are stacked again in layer order (one undo step). */
export function reorderLayer(api: ExcalidrawImperativeAPI, ref: string, index: number): Layer[] {
  const list = getLayers(api);
  const l = findLayer(list, ref);
  if (!l) throw new Error(`no layer "${ref}" (see list_layers)`);
  const next = saveLayers(api, moveLayer(list, l.id, index));
  restack(api);
  return next;
}

/** Stack elements in layer order. */
export function restack(api: ExcalidrawImperativeAPI): void {
  const all = api.getSceneElementsIncludingDeleted();
  const order = orderByLayers(all as never, getLayers(api));
  if (!order) return;
  const byId = new Map(all.map((e) => [e.id, e]));
  const live = order.map((id) => ({ ...byId.get(id)!, index: null }) as unknown as ExcalidrawElement);
  const gone = all.filter((e) => e.isDeleted);
  api.updateScene({ elements: [...live, ...gone], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

/** Set (or with `add` / `remove`, change) the tags of elements' owners. */
export function setTags(api: ExcalidrawImperativeAPI, ids: readonly string[], tags: readonly string[], mode: "set" | "add" | "remove" = "set"): number {
  const all = api.getSceneElements() as El[];
  const byId = new Map(all.map((e) => [e.id, e]));
  const out: El[] = [];
  for (const id of new Set(ids)) {
    const e = byId.get(id);
    if (!e) continue;
    const cur = tagsOf(e);
    const lower = tags.map((t) => t.toLowerCase());
    const next = mode === "set" ? [...tags] : mode === "add" ? [...cur, ...tags] : cur.filter((t) => !lower.includes(t.toLowerCase()));
    out.push(newElementWith(e as ExcalidrawElement, { customData: withTags(e.customData as Loose, next) } as never) as El);
  }
  commitData(api, out);
  refreshLayers(api);
  return out.length;
}

/** The "Master" layer for the master page's copies (item 21), added when missing. */
export function ensureMasterLayer(api: ExcalidrawImperativeAPI): void {
  const list = getLayers(api);
  if (list.some((l) => l.id === MASTER_LAYER_ID)) return;
  saveLayers(api, [...list, { id: MASTER_LAYER_ID, name: list.some((l) => l.name.toLowerCase() === "master") ? "Master page" : "Master", visible: true, locked: false }]);
}

/**
 * Run an export with `which` layers: "visible" (default: what the screen shows), "all", or layer
 * names / ids. The screen is not affected (the stage answers exports separately).
 */
export async function withLayersExport<T>(api: ExcalidrawImperativeAPI, which: "visible" | "all" | readonly string[] | undefined, fn: () => Promise<T>): Promise<T> {
  const s = stateOf(api);
  const set = exportHidden(api.getSceneElements() as never, getLayers(api), s.tagFilter, which ?? "visible");
  const prev = exportOverride;
  exportOverride = set;
  updateStage();
  try {
    return await fn();
  } finally {
    exportOverride = prev;
    updateStage();
  }
}

export const layersSummary = (api: ExcalidrawImperativeAPI) => layersOf(getLayers(api));

/** A layer id for `ref` (a name or id); with `create`, a missing name becomes a new layer (not made active). */
export function resolveLayer(api: ExcalidrawImperativeAPI, ref: string, create = true): string {
  const list = getLayers(api);
  const found = findLayer(list, ref);
  if (found) return found.id;
  if (!create) throw new Error(`no layer "${ref}" (see list_layers)`);
  const l = newLayer(list, ref.trim());
  saveLayers(api, [...list, l]);
  return l.id;
}

/** Rewrite `layer` names to ids in agent skeletons / updates (creating missing layers). */
export function resolveLayerRefs<T>(api: ExcalidrawImperativeAPI, items: readonly T[]): T[] {
  return items.map((it) => {
    const r = it as Record<string, unknown> | null;
    return r && typeof r === "object" && typeof r.layer === "string" ? ({ ...r, layer: resolveLayer(api, r.layer) } as T) : it;
  });
}

/** Stamp build_diagram output: each node / zone (and what belongs to it) gets its spec layer and tags. */
export function stampDiagramLayers<E extends El>(api: ExcalidrawImperativeAPI, added: readonly E[], specs: ReadonlyArray<{ id: string; layer?: string; tags?: string[] }>): E[] {
  const want = new Map<string, { layer?: string; tags?: string[] }>();
  for (const s of specs) if (s.layer || s.tags?.length) want.set(s.id, { layer: s.layer ? resolveLayer(api, s.layer) : undefined, tags: s.tags });
  if (!want.size) return [...added];
  return added.map((e) => {
    const w = want.get(e.id);
    if (!w) return e;
    let d = { ...(e.customData ?? {}) } as Record<string, unknown>;
    if (w.layer) d = withLayer(d, w.layer);
    if (w.tags) d = withTags(d, w.tags);
    return { ...e, customData: d } as E;
  });
}
