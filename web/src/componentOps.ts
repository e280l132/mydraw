// Components (plan-upgrades item 19), the renderer side: creating, placing, syncing, detaching and
// the Edit component mode. The model is pure in shared/components.ts; definitions live in the
// drawing meta (web/src/drawingMeta.ts getComponents / setComponents, not part of undo). Every scene
// change here is one undo step.
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { AppState, BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  adoptAsInstance,
  componentFromElements,
  defElementsFrom,
  detachMembers,
  elementBounds,
  findComponent,
  instanceOfElement,
  instanceRef,
  instancesOf,
  instantiate,
  memberOverrides,
  syncInstance,
  upsertComponent,
  INSTANCE_KEY,
  type CompEl,
  type ComponentDef,
  type IdGen,
  type Instance,
  type InstantiateOptions,
  type Overrides,
} from "../../shared/components";
import { getComponents, setComponents } from "./drawingMeta";
import { measureText, reroute, withGroupsAndLabels, type El, type ElMap } from "./agent/sceneOps";
import { cloneForInsert, randomId, randomInt } from "./library/stencilContent";
import { registerStage, unregisterStage, type RenderStage } from "./elementPipeline";
import { selectInApp } from "./selectOps";

export const gen = (): IdGen => ({ id: randomId, int: randomInt, now: Date.now() });

const live = (api: ExcalidrawImperativeAPI) => api.getSceneElements().filter((e) => !e.isDeleted) as El[];
const asComp = (els: readonly El[]) => els as unknown as CompEl[];
const asEl = (els: readonly CompEl[]) => els as unknown as El[];

/** Changed + added elements as one undoable update (added go on top). */
export function commitScene(api: ExcalidrawImperativeAPI, changed: readonly El[], added: readonly El[] = [], appState?: Partial<AppState>): void {
  if (!changed.length && !added.length && !appState) return;
  const byId = new Map(changed.map((e) => [e.id, e]));
  const els = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  api.updateScene({ elements: [...els, ...added], ...(appState ? { appState: appState as AppState } : {}), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

/** The image files `elements` use (for a definition to carry). */
export function filesOf(api: ExcalidrawImperativeAPI, elements: readonly { type: string; fileId?: unknown }[]): Record<string, BinaryFileData> {
  const files = api.getFiles();
  const out: Record<string, BinaryFileData> = {};
  for (const e of elements) if (e.type === "image" && typeof e.fileId === "string" && files[e.fileId]) out[e.fileId] = files[e.fileId];
  return out;
}

export function addComponentFilesFor(api: ExcalidrawImperativeAPI, def: ComponentDef): void {
  addDefFiles(api, def);
}

function addDefFiles(api: ExcalidrawImperativeAPI, def: ComponentDef) {
  const have = api.getFiles();
  const missing = Object.entries(def.files ?? {}).filter(([id]) => !have[id]).map(([, f]) => f as BinaryFileData);
  if (missing.length) api.addFiles(missing);
}

/**
 * Text members measured again (an instance's own label, a definition whose text changed size) and
 * kept aligned where the definition put them (centre / right, middle / bottom).
 */
export function fitTexts(els: El[]): El[] {
  return els.map((e) => {
    if (e.type !== "text" || e.isDeleted) return e;
    const t = e as El & { text: string; originalText?: string; fontSize: number; fontFamily: number; textAlign?: string; verticalAlign?: string; containerId?: string | null };
    const text = t.originalText ?? t.text;
    const m = measureText(text, t.fontSize, t.fontFamily);
    if (Math.abs(m.width - e.width) < 0.5 && Math.abs(m.height - e.height) < 0.5) return e;
    const dx = t.textAlign === "center" ? (e.width - m.width) / 2 : t.textAlign === "right" ? e.width - m.width : 0;
    const dy = t.containerId && t.verticalAlign === "middle" ? (e.height - m.height) / 2 : t.containerId && t.verticalAlign === "bottom" ? e.height - m.height : 0;
    return { ...e, text, x: e.x + dx, y: e.y + dy, width: m.width, height: m.height } as El;
  });
}

/** Arrows from outside bound to these members, routed again to where the members are now. */
function rerouteOutside(api: ExcalidrawImperativeAPI, updated: readonly El[]): El[] {
  const map: ElMap = new Map(live(api).map((e) => [e.id, e]));
  for (const e of updated) map.set(e.id, e);
  const ours = new Set(updated.map((e) => e.id));
  const arrows = new Set<string>();
  for (const e of updated) for (const b of e.boundElements ?? []) if (b.type === "arrow" && !ours.has(b.id)) arrows.add(b.id);
  const out: El[] = [];
  for (const id of arrows) {
    const a = map.get(id);
    if (!a || a.isDeleted) continue;
    try {
      for (const r of reroute(a, map)) {
        map.set(r.id, r);
        out.push(r);
      }
    } catch {
      // An arrow we can't route keeps its points.
    }
  }
  return out;
}

// ---------- create / place / detach ----------

/** The selection (with groups and labels) becomes a component and its first instance. */
export function createComponent(api: ExcalidrawImperativeAPI, ids: readonly string[], name: string): { def: ComponentDef; members: El[] } {
  if (!ids.length) throw new Error("select the shapes that make up the component first");
  const els = withGroupsAndLabels(ids, live(api), { contents: false });
  const list = getComponents(api);
  const def = { ...componentFromElements(asComp(els), name, list) };
  const files = filesOf(api, els);
  if (Object.keys(files).length) def.files = files;
  const adopted = asEl(adoptAsInstance(asComp(els), def, gen()));
  commitScene(api, adopted);
  setComponents(api, [...list, def]);
  return { def, members: adopted };
}

export interface PlaceOptions extends InstantiateOptions {
  /** Top-left of the instance (default: middle of the view). */
  at?: { x: number; y: number };
  /** Centre instead of top-left. */
  center?: { x: number; y: number };
  frameId?: string | null;
  zone?: string | null;
  select?: boolean;
}

/** Elements of a new instance (not yet in the scene). */
export function instanceElements(def: ComponentDef, at: { x: number; y: number }, opts: InstantiateOptions = {}): El[] {
  return fitTexts(asEl(instantiate(def, at, gen(), opts)));
}

/** A new instance of `def` in the drawing (one undo step). */
export function placeComponent(api: ExcalidrawImperativeAPI, def: ComponentDef, opts: PlaceOptions = {}): El[] {
  const b = elementBounds(def.elements);
  const s = opts.scale && opts.scale > 0 ? opts.scale : 1;
  const st = api.getAppState();
  const c = opts.center ?? (opts.at ? null : { x: st.width / 2 / st.zoom.value - st.scrollX, y: st.height / 2 / st.zoom.value - st.scrollY });
  const at = c ? { x: c.x - (b.width * s) / 2, y: c.y - (b.height * s) / 2 } : opts.at!;
  let els = instanceElements(def, at, opts);
  if (opts.frameId !== undefined || opts.zone) els = els.map((e) => ({ ...e, frameId: opts.frameId ?? e.frameId, ...(opts.zone ? { customData: { ...e.customData, mydrawZoneId: opts.zone } } : {}) }) as El);
  const group = els[0]?.groupIds.at(-1);
  commitScene(api, [], els, opts.select === false ? undefined : { selectedElementIds: Object.fromEntries(els.map((e) => [e.id, true])), selectedGroupIds: group ? { [group]: true } : {} } as Partial<AppState>);
  addDefFiles(api, def);
  return els;
}

/** Instances touched by these element ids. */
export function instancesOfIds(api: ExcalidrawImperativeAPI, ids: readonly string[]): Instance[] {
  const els = asComp(live(api));
  const all = instancesOf(els, getComponents(api));
  return all.filter((i) => i.members.some((m) => ids.includes(m.id)));
}

export function selectedIds(api: ExcalidrawImperativeAPI): string[] {
  const sel = api.getAppState().selectedElementIds;
  return Object.keys(sel).filter((id) => sel[id]);
}

/** Selected instances become plain shapes (one undo step). Returns how many. */
export function detachInstances(api: ExcalidrawImperativeAPI, ids: readonly string[]): number {
  const insts = instancesOfIds(api, ids);
  const changed = insts.flatMap((i) => asEl(detachMembers(i.members, gen())));
  commitScene(api, changed);
  return insts.length;
}

/** Select every instance of the components the given elements belong to. Returns how many instances. */
export function selectAllInstances(api: ExcalidrawImperativeAPI, ids: readonly string[]): number {
  const comps = new Set(instancesOfIds(api, ids).map((i) => i.component));
  const insts = instancesOf(asComp(live(api)), getComponents(api)).filter((i) => comps.has(i.component));
  selectInApp(api, insts.flatMap((i) => i.members.map((m) => m.id)));
  return insts.length;
}

/** Component and instance of a scene element (null = not an instance). */
export function instanceInfo(api: ExcalidrawImperativeAPI, id: string): { def: ComponentDef | null; ref: NonNullable<ReturnType<typeof instanceRef>>; instance: Instance | null } | null {
  const el = api.getSceneElements().find((e) => e.id === id);
  const ref = instanceRef(el as unknown as CompEl);
  if (!ref) return null;
  const defs = getComponents(api);
  return { def: findComponent(defs, ref.component) ?? null, ref, instance: instanceOfElement(id, asComp(live(api)), defs) };
}

// ---------- updating every instance ----------

const MASTER_OF = "mydrawMasterOf";
type MasterRebuild = (api: ExcalidrawImperativeAPI, scene: readonly El[]) => { changed: El[]; added: El[] };
let masterRebuild: MasterRebuild | null = null;
/** web/src/masterSync.ts: rebuild the master page instances after the master's definition changed. */
export function setMasterRebuild(fn: MasterRebuild): void {
  masterRebuild = fn;
}

/**
 * Every instance of `old` brought to `next` (one undo step) and the definition saved. `edited`: the
 * instance the new definition was made from, with elements added to it while editing.
 */
export function syncComponent(api: ExcalidrawImperativeAPI, old: ComponentDef, next: ComponentDef, offset: { x: number; y: number }, edited?: { key: string; added: El[] }, appState?: Partial<AppState>): { instances: number } {
  const els = asComp(live(api));
  const insts = instancesOf(els, getComponents(api), old.id);
  const changed: El[] = [];
  const added: El[] = [];
  const g = gen();
  for (const inst of insts) {
    if (masterRebuild && inst.members.some((m) => m.customData?.[MASTER_OF])) {
      // Master page (item 21): its instances are rebuilt below, with what was drawn while editing.
      const gone = [...asEl(inst.members), ...(edited && inst.key === edited.key ? edited.added : [])];
      changed.push(...gone.map((e) => ({ ...e, isDeleted: true, version: e.version + 1, versionNonce: randomInt() }) as El));
      continue;
    }
    let members = inst.members;
    if (edited && inst.key === edited.key) {
      // New elements join the instance under their own id as key (defElementsFrom used it).
      members = [...members, ...asComp(edited.added.map((e) => ({ ...e, customData: { ...e.customData, [INSTANCE_KEY]: { component: old.id, version: old.version, key: e.id } } }) as El))];
    }
    const r = syncInstance(members, next, g, { old, offset });
    changed.push(...fitTexts(asEl(r.changed)), ...asEl(r.removed));
    added.push(...fitTexts(asEl(r.added)));
  }
  const arrows = rerouteOutside(api, [...changed, ...added]);
  setComponents(api, upsertComponent(getComponents(api), next));
  addDefFiles(api, next);
  if (masterRebuild && next.master) {
    const byId = new Map([...changed, ...arrows].map((e) => [e.id, e]));
    const scene = [...live(api).map((e) => byId.get(e.id) ?? e), ...added];
    const m = masterRebuild(api, scene);
    const seen = new Set(changed.map((e) => e.id));
    changed.push(...m.changed.filter((e) => !seen.has(e.id)));
    added.push(...m.added);
  }
  commitScene(api, [...changed, ...arrows], added, appState);
  return { instances: insts.length };
}

/** A new definition from an instance edited in place (MCP update_component; Edit mode's Done). */
export function definitionFrom(api: ExcalidrawImperativeAPI, old: ComponentDef, members: readonly El[], opts: { before?: Map<string, CompEl>; overrides?: Map<string, Overrides> } = {}): { next: ComponentDef; offset: { x: number; y: number } } {
  const { elements, offset } = defElementsFrom(asComp(members), { old, ...opts });
  const files = filesOf(api, elements);
  const next: ComponentDef = { id: old.id, name: old.name, version: old.version + 1, elements, ...(Object.keys(files).length ? { files } : {}), ...(old.master ? { master: old.master } : {}) };
  return { next, offset };
}

/** MCP update_component: the instance holding `ids` (plus any plain ids given, added to it) becomes the definition. */
export function updateComponentFrom(api: ExcalidrawImperativeAPI, ref: string, ids: readonly string[]): { component: ComponentDef; instances: number } {
  const old = findComponent(getComponents(api), ref);
  if (!old) throw new Error(`no component "${ref}" (see list_components)`);
  const scene = live(api);
  const inst = instancesOfIds(api, ids).find((i) => i.component === old.id);
  if (!inst) throw new Error(`none of those ids is part of an instance of "${old.name}"`);
  const memberIds = new Set(inst.members.map((m) => m.id));
  const extra = withGroupsAndLabels(ids.filter((id) => !memberIds.has(id)), scene, { contents: false }).filter((e) => !memberIds.has(e.id));
  if (extra.some((e) => instanceRef(e as unknown as CompEl))) throw new Error("an element given is part of another component instance");
  const { next, offset } = definitionFrom(api, old, [...asEl(inst.members), ...extra]);
  const r = syncComponent(api, old, next, offset, { key: inst.key, added: extra });
  return { component: next, instances: r.instances };
}

// ---------- Edit component mode ----------

export interface EditState {
  tabId: string;
  api: ExcalidrawImperativeAPI;
  component: string;
  name: string;
  instanceKey: string;
  /** Members when editing started. */
  before: Map<string, CompEl>;
  overrides: Map<string, Overrides>;
  /** Everything in the drawing when editing started that is not part of the instance: dimmed. */
  outside: Set<string>;
  /** Every id in the drawing when editing started (anything newer belongs to the component). */
  start: Set<string>;
  group: string | null;
}

let edit: EditState | null = null;
const listeners = new Set<() => void>();
export const EDIT_DIM = 0.25;

export const getEdit = () => edit;
export function onEditChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const stage: RenderStage = {
  id: "component-edit",
  order: 50,
  opacity(el, info) {
    if (!edit || info?.exporting || !edit.outside.has(el.id)) return null;
    return EDIT_DIM;
  },
};

function emit() {
  if (edit) registerStage(stage);
  else unregisterStage(stage.id);
  for (const l of listeners) l();
}

/** Start editing the component of the instance holding `id`. Returns an error text or null. */
export function startEdit(tabId: string, api: ExcalidrawImperativeAPI, id: string): string | null {
  if (edit) return `already editing “${edit.name}”: press Done or Cancel first`;
  const info = instanceInfo(api, id);
  if (!info?.instance) return "that is not a component instance";
  if (!info.def) return "this instance's component is not in this drawing (detach it to keep it as plain shapes)";
  const def = info.def;
  const members = info.instance.members;
  const oldByKey = new Map(def.elements.map((e) => [e.id, e]));
  const before = new Map(members.map((m) => [m.id, JSON.parse(JSON.stringify(m)) as CompEl]));
  const overrides = new Map(members.map((m) => [m.id, memberOverrides(m, oldByKey.get(instanceRef(m)!.key))]));
  const all = live(api);
  const mine = new Set(members.map((m) => m.id));
  const anchor = members.find((m) => oldByKey.has(instanceRef(m)!.key));
  const group = anchor ? (anchor.groupIds[oldByKey.get(instanceRef(anchor)!.key)!.groupIds.length] ?? null) : null;
  edit = {
    tabId,
    api,
    component: def.id,
    name: def.name,
    instanceKey: info.instance.key,
    before,
    overrides,
    outside: new Set(all.filter((e) => !mine.has(e.id)).map((e) => e.id)),
    start: new Set(api.getSceneElementsIncludingDeleted().map((e) => e.id)),
    group,
  };
  // Inside the instance's group, so a click picks one member (like double-clicking into a group).
  api.updateScene({ appState: { editingGroupId: group, selectedElementIds: mine.has(id) ? { [id]: true } : {}, selectedGroupIds: {} } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER });
  emit();
  return null;
}

/** The elements being edited now: the instance's members still there plus anything drawn since. */
function editedElements(e: EditState): { members: El[]; added: El[] } {
  const all = live(e.api);
  return { members: all.filter((x) => e.before.has(x.id)), added: all.filter((x) => !e.start.has(x.id)) };
}

/** Done (save = true: definition + every instance, one undo step) or Cancel (the instance as it was). */
export function finishEdit(save: boolean): { ok: boolean; message: string } {
  const e = edit;
  if (!e) return { ok: false, message: "not editing a component" };
  const exit = { editingGroupId: null, selectedElementIds: {}, selectedGroupIds: {} } as Partial<AppState>;
  edit = null;
  emit();
  const def = findComponent(getComponents(e.api), e.component);
  const { members, added } = editedElements(e);
  if (!save || !def) {
    // Members back as they were, anything drawn while editing removed.
    const ids = new Set(e.api.getSceneElementsIncludingDeleted().map((x) => x.id));
    const restored = [...e.before.values()].filter((m) => ids.has(m.id)).map((m) => ({ ...m, isDeleted: false, version: ((e.api.getSceneElementsIncludingDeleted().find((x) => x.id === m.id)?.version ?? 1) as number) + 1 }) as unknown as El);
    const removed = added.map((x) => ({ ...x, isDeleted: true, version: x.version + 1 }) as El);
    commitScene(e.api, [...restored, ...removed], [], exit);
    return { ok: true, message: def ? `Edit of “${e.name}” cancelled` : `“${e.name}” is no longer in this drawing; edit cancelled` };
  }
  if (!members.length && !added.length) {
    commitScene(e.api, [], [], exit);
    return { ok: false, message: "the instance was deleted while editing; nothing saved" };
  }
  const { next, offset } = definitionFrom(e.api, def, [...members, ...added], { before: e.before, overrides: e.overrides });
  const r = syncComponent(e.api, def, next, offset, { key: e.instanceKey, added }, exit);
  return { ok: true, message: `Saved “${def.name}” v${next.version}: ${r.instances} instance${r.instances === 1 ? "" : "s"} updated` };
}

/** End editing without touching the scene (the drawing closed or was replaced). */
export function dropEdit(tabId?: string) {
  if (!edit || (tabId && edit.tabId !== tabId)) return;
  edit = null;
  emit();
}

// ---------- library ----------

/** A plain (unlinked) copy of the definition for the stencil library. */
export function stencilCopy(def: ComponentDef): { elements: ExcalidrawElement[]; files: Record<string, unknown> } {
  return { elements: cloneForInsert(def.elements as unknown as ExcalidrawElement[]), files: { ...(def.files ?? {}) } };
}

/** Rename a component (names stay unique). */
export function renameComponent(api: ExcalidrawImperativeAPI, id: string, name: string): void {
  const n = name.trim();
  const list = getComponents(api);
  if (!n) throw new Error("a component needs a name");
  if (list.some((c) => c.id !== id && c.name.toLowerCase() === n.toLowerCase())) throw new Error(`there is already a component named "${n}"`);
  setComponents(api, list.map((c) => (c.id === id ? { ...c, name: n } : c)));
}

/** Remove a component: its instances become plain shapes (one undo step for them). */
export function deleteComponent(api: ExcalidrawImperativeAPI, id: string): number {
  const insts = instancesOf(asComp(live(api)), getComponents(api), id);
  commitScene(api, insts.flatMap((i) => asEl(detachMembers(i.members, gen()))));
  setComponents(api, getComponents(api).filter((c) => c.id !== id));
  return insts.length;
}
