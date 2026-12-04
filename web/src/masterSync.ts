// Master page, the renderer side. The model is pure in shared/master.ts: a
// component flagged `master` is shown on every frame as a locked instance (members carry
// customData.mydrawMasterOf = frame id). `syncMaster` runs in App's onChange and keeps the instances
// in step (new frames, deleted frames, frames moved or resized, page numbers, a new definition):
// EVENTUALLY in a setTimeout(0), so it joins the change that caused it (like zone membership).
// Commands (set / remove / anchor / fields / on-off) apply it at once as one undo step.
import { LAYER_KEY, MASTER_LAYER_ID } from "../../shared/layers";
import { ensureMasterLayer } from "./layerOps";
import { CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  activeMaster,
  blockBounds,
  anchorFrom,
  anchorPosition,
  DEFAULT_ANCHOR,
  defTextOf,
  fieldValues,
  formatDate,
  masterDef,
  masterOf,
  masterText,
  MASTER_OF_KEY,
  NO_MASTER_KEY,
  normalizeAnchor,
  pageFrames,
  planIsEmpty,
  planMaster,
  templateSkeletons,
  TEMPLATE_NAMES,
  withMaster,
  type DrawingInfo,
  type FieldValues,
  type MasterAnchor,
  type MasterFields,
  type MasterPlanEl,
  type MasterSpec,
  type MasterTemplate,
} from "../../shared/master";
import { componentFromElements, elementBounds, findComponent, instanceRef, instancesOf, INSTANCE_KEY, type CompEl, type ComponentDef } from "../../shared/components";
import { addComponentFilesFor, filesOf, fitTexts, getEdit, instanceElements, setMasterRebuild, startEdit } from "./componentOps";
import { getComponents, setComponents } from "./drawingMeta";
import { withGroupsAndLabels, type El } from "./agent/sceneOps";
import { AFTER_COMMIT } from "./afterCommit";

type Loose = Record<string, unknown>;
type Capture = (typeof CaptureUpdateAction)[keyof typeof CaptureUpdateAction];
/** mydrawMasterOf of a copy on no frame (Edit master without frames, exports): never kept in the scene. */
const OFF_FRAME = "-";

// ---------- drawing info ({file}, {version}) ----------

const infos = new WeakMap<ExcalidrawImperativeAPI, { file: string; version: string }>();

/** App tells each drawing its file name and latest named version (for {file}, {title}, {version}). */
export function setMasterInfo(api: ExcalidrawImperativeAPI, info: { file: string; version: string }): void {
  const old = infos.get(api);
  infos.set(api, info);
  if (old && old.file === info.file && old.version === info.version) return;
  if (activeMaster(getComponents(api))) applyMaster(api, CaptureUpdateAction.NEVER);
}

export function drawingInfo(api: ExcalidrawImperativeAPI): DrawingInfo {
  const i = infos.get(api);
  return { file: i?.file ?? "Untitled", version: i?.version ?? "", date: formatDate(new Date()) };
}

// ---------- keeping instances in step ----------

const live = (api: ExcalidrawImperativeAPI) => api.getSceneElements().filter((e) => !e.isDeleted) as El[];

/** The frame whose instance is being edited in Edit component mode (left alone meanwhile). */
function editingFrame(api: ExcalidrawImperativeAPI): string | null | undefined {
  const e = getEdit();
  if (!e || e.api !== api) return undefined;
  const m = [...e.before.values()][0];
  return masterOf(m) ?? undefined;
}

/** A text member showing `text` (re-measured, kept aligned). */
function withText(el: El, text: string): El {
  const [fitted] = fitTexts([{ ...el, text, originalText: text } as El]);
  return newElementWith(el as ExcalidrawElement, { text: (fitted as El & { text: string }).text, originalText: text, x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height } as never) as El;
}

/** Elements of a new instance on `frameId` (or none: export time) at the bounds' top-left `at`. */
export function masterInstance(def: ComponentDef, at: { x: number; y: number }, values: FieldValues, frameId: string | null): El[] {
  const b = blockBounds(def);
  const byKey = new Map(def.elements.map((d) => [d.id, d]));
  const els = instanceElements(def, { x: at.x - b.x, y: at.y - b.y });
  return els.map((e) => {
    const key = instanceRef(e as unknown as CompEl)?.key;
    const d = key ? byKey.get(key) : undefined;
    let out = { ...e, locked: true, frameId, customData: { ...(e.customData ?? {}), [MASTER_OF_KEY]: frameId ?? OFF_FRAME, [LAYER_KEY]: MASTER_LAYER_ID } } as El;
    if (out.type === "text" && d) {
      const text = masterText(defTextOf(d), values);
      const [fitted] = fitTexts([{ ...out, text, originalText: text } as El]);
      out = fitted;
    }
    return out;
  });
}

/** Changed + added elements that bring the master in step (empty = nothing to do). */
export function masterChanges(api: ExcalidrawImperativeAPI, scene?: readonly El[]): { changed: El[]; added: El[] } {
  const all = scene ? scene.filter((e) => !e.isDeleted) : live(api);
  const def = masterDef(getComponents(api));
  const hasMembers = all.some((e) => masterOf(e));
  if (!def && !hasMembers) return { changed: [], added: [] };
  const editing = editingFrame(api);
  const plan = planMaster(all as unknown as MasterPlanEl[], def, drawingInfo(api), editing);
  if (planIsEmpty(plan)) return { changed: [], added: [] };
  const byId = new Map(all.map((e) => [e.id, e]));
  const out = new Map<string, El>();
  const cur = (id: string) => out.get(id) ?? byId.get(id)!;
  for (const id of plan.remove) out.set(id, newElementWith(byId.get(id)! as ExcalidrawElement, { isDeleted: true } as never) as El);
  for (const m of plan.move)
    for (const id of m.ids) {
      const e = cur(id);
      out.set(id, newElementWith(e as ExcalidrawElement, { x: e.x + m.dx, y: e.y + m.dy } as never) as El);
    }
  for (const t of plan.texts) out.set(t.id, withText(cur(t.id), t.text));
  for (const f of plan.fix) out.set(f.id, newElementWith(cur(f.id) as ExcalidrawElement, { ...(f.locked !== undefined ? { locked: f.locked } : {}), ...(f.frameId !== undefined ? { frameId: f.frameId } : {}) } as never) as El);
  const added = def ? plan.add.flatMap((a) => masterInstance(def, a.at, a.values, a.frameId)) : [];
  if (def && added.length) addComponentFilesFor(api, def);
  return { changed: [...out.values()], added };
}

/** Bring the master in step now (`capture`: IMMEDIATELY for a command, EVENTUALLY to join one). */
export function applyMaster(api: ExcalidrawImperativeAPI, capture: Capture = CaptureUpdateAction.IMMEDIATELY, extra: { changed?: El[]; added?: El[] } = {}): number {
  const r = masterChanges(api);
  const changed = [...(extra.changed ?? []), ...r.changed];
  const added = [...(extra.added ?? []), ...r.added];
  if (!changed.length && !added.length) return 0;
  const byId = new Map(changed.map((e) => [e.id, e]));
  const els = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  api.updateScene({ elements: [...els, ...added], captureUpdate: capture });
  return r.changed.length + r.added.length;
}

const pending = new WeakSet<ExcalidrawImperativeAPI>();

/** App onChange: keep the master in step after the user's change (not while dragging or typing). */
export function syncMaster(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], st: AppState): void {
  if (st.cursorButton === "down" || st.newElement || st.editingTextElement || st.resizingElement || st.selectedElementsAreBeingDragged) return;
  if (pending.has(api)) return;
  if (!getComponents(api).some((d) => d.master) && !elements.some((e) => !e.isDeleted && masterOf(e as never))) return;
  pending.add(api);
  setTimeout(() => {
    pending.delete(api);
    const s = api.getAppState();
    if (s.cursorButton === "down" || s.editingTextElement || s.newElement) return;
    applyMaster(api, AFTER_COMMIT);
  }, 0);
}

// ---------- commands ----------

export interface MasterState {
  def: ComponentDef | null;
  spec: MasterSpec | null;
  frames: number;
  instances: number;
}

export function masterState(api: ExcalidrawImperativeAPI): MasterState {
  const def = masterDef(getComponents(api));
  const all = live(api);
  return {
    def,
    spec: def?.master ?? null,
    frames: pageFrames(all as unknown as MasterPlanEl[]).length,
    instances: new Set(all.filter((e) => masterOf(e)).map((e) => masterOf(e))).size,
  };
}

function uniqueName(base: string, defs: readonly ComponentDef[]): string {
  let n = base;
  for (let i = 2; defs.some((d) => d.name.toLowerCase() === n.toLowerCase()); i++) n = `${base} ${i}`;
  return n;
}

/** A starter title block as a new component (not placed). */
export function templateComponent(api: ExcalidrawImperativeAPI, t: MasterTemplate): ComponentDef {
  const els = convertToExcalidrawElements(templateSkeletons(t) as never) as unknown as CompEl[];
  return componentFromElements(els.map((e) => ({ ...e, locked: false }) as CompEl), uniqueName(TEMPLATE_NAMES[t], getComponents(api)), getComponents(api));
}

export interface SetMasterOptions {
  /** Shapes to turn into the master (they leave the canvas: the master shows them on every frame). */
  ids?: readonly string[];
  /** A starter title block. */
  template?: MasterTemplate;
  /** An existing component (name or id). */
  component?: string;
  anchor?: Partial<MasterAnchor> | null;
  fields?: MasterFields | null;
  enabled?: boolean;
  name?: string;
}

/**
 * Make (or change) the master; one undo step for the scene. Without ids / template / component the
 * current master's anchor, fields or on/off change.
 */
export function setMaster(api: ExcalidrawImperativeAPI, o: SetMasterOptions): { def: ComponentDef; instances: number } {
  let defs = getComponents(api);
  const current = masterDef(defs);
  let def: ComponentDef | null = null;
  let anchor: MasterAnchor | null = null;
  const removed: El[] = [];
  if (o.template) {
    def = templateComponent(api, o.template);
    defs = [...defs, def];
  } else if (o.component) {
    def = findComponent(defs, o.component) ?? null;
    if (!def) throw new Error(`no component "${o.component}" (see list_components)`);
  } else if (o.ids?.length) {
    const all = live(api);
    const els = withGroupsAndLabels(o.ids, all, { contents: false }).filter((e) => !masterOf(e));
    if (!els.length) throw new Error("none of those ids can become the master");
    const inst = instancesOf(els as unknown as CompEl[], defs);
    if (inst.length === 1 && inst[0].members.length === els.length) {
      def = findComponent(defs, inst[0].component) ?? null;
    }
    if (!def) {
      const name = uniqueName(o.name?.trim() || "Title block", defs);
      def = componentFromElements(els.map((e) => ({ ...e, customData: stripPlace(e.customData) }) as unknown as CompEl), name, defs);
      const files = filesOf(api, els);
      if (Object.keys(files).length) def = { ...def, files };
      defs = [...defs, def];
    }
    // Where it sits in its frame becomes the anchor.
    const frameId = els.find((e) => e.frameId)?.frameId;
    const frame = frameId ? all.find((e) => e.id === frameId) : undefined;
    if (frame) {
      const [x1, y1, x2, y2] = getCommonBounds(els as readonly ExcalidrawElement[]);
      anchor = anchorFrom(frame, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    }
    removed.push(...els.map((e) => newElementWith(e as ExcalidrawElement, { isDeleted: true } as never) as El));
  } else {
    def = current;
    if (!def) throw new Error("there is no master page yet: give ids, template or component");
  }
  const base = def.id === current?.id ? current.master : undefined;
  const spec: MasterSpec = {
    anchor: o.anchor ? normalizeAnchor({ ...(anchor ?? base?.anchor ?? DEFAULT_ANCHOR), ...o.anchor }) : (anchor ?? base?.anchor ?? DEFAULT_ANCHOR),
    enabled: o.enabled ?? (def.id === current?.id ? current.master!.enabled : true),
    ...(o.fields === null ? {} : o.fields ? cleanFields({ ...(base?.fields ?? current?.master?.fields ?? {}), ...o.fields }) : base?.fields ? { fields: base.fields } : current?.master?.fields ? { fields: current.master.fields } : {}),
  };
  setComponents(api, withMaster(defs, def.id, spec));
  addComponentFilesFor(api, def);
  // Layers (item 22): the copies live in their own "Master" layer (hide or lock them all at once).
  ensureMasterLayer(api);
  applyMaster(api, CaptureUpdateAction.IMMEDIATELY, { changed: removed });
  const next = masterDef(getComponents(api))!;
  return { def: next, instances: masterState(api).instances };
}

function cleanFields(f: MasterFields): { fields?: MasterFields } {
  const out: MasterFields = {};
  if (f.title?.trim()) out.title = f.title.trim();
  if (f.author?.trim()) out.author = f.author.trim();
  return Object.keys(out).length ? { fields: out } : {};
}

function stripPlace(data: Loose | null | undefined): Loose {
  const out: Loose = { ...(data ?? {}) };
  delete out.mydrawZoneId;
  delete out.mydrawPinned;
  return out;
}

/** No master any more: the component stays (a plain component), every page loses the title block. */
export function removeMaster(api: ExcalidrawImperativeAPI): number {
  const had = masterState(api).instances;
  setComponents(api, withMaster(getComponents(api), null, null));
  applyMaster(api, CaptureUpdateAction.IMMEDIATELY);
  return had;
}

/** A frame shows the master or not (customData.mydrawNoMaster). */
export function setFrameMaster(api: ExcalidrawImperativeAPI, frameId: string, show: boolean): void {
  const f = live(api).find((e) => e.id === frameId);
  if (!f) throw new Error(`no frame "${frameId}"`);
  const data: Loose = { ...(f.customData ?? {}) };
  if (show) delete data[NO_MASTER_KEY];
  else data[NO_MASTER_KEY] = true;
  applyMaster(api, CaptureUpdateAction.IMMEDIATELY, { changed: [newElementWith(f as ExcalidrawElement, { customData: data } as never) as El] });
}

/**
 * Edit the master in Edit component mode, on the first page's instance (or, with no frames, a copy in
 * the middle of the view that goes away afterwards). Its texts show the fields ({page}) while editing.
 */
export function editMaster(tabId: string, api: ExcalidrawImperativeAPI, memberId?: string): string | null {
  const def = masterDef(getComponents(api));
  if (!def) return "there is no master page yet";
  if (getEdit()) return "already editing a component: press Done or Cancel first";
  let all = live(api);
  let members = memberId ? all.filter((e) => masterOf(e) && masterOf(e) === masterOf(all.find((x) => x.id === memberId))) : [];
  if (!members.length) {
    const first = pageFrames(all as unknown as MasterPlanEl[]).find((f) => all.some((e) => masterOf(e) === f.id));
    members = first ? all.filter((e) => masterOf(e) === first.id) : [];
  }
  if (!members.length || members.some((m) => instanceRef(m as unknown as CompEl)?.component !== def.id)) {
    // No frames: a temporary copy to edit in the middle of the view (removed when editing ends).
    const st = api.getAppState();
    const b = elementBounds(def.elements);
    const c = { x: st.width / 2 / st.zoom.value - st.scrollX - b.width / 2, y: st.height / 2 / st.zoom.value - st.scrollY - b.height / 2 };
    members = masterInstance(def, c, fieldValues(def.master, drawingInfo(api), 1, 1), null);
    api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), ...members], captureUpdate: CaptureUpdateAction.NEVER });
    all = live(api);
  }
  // Unlocked, texts showing their fields.
  const byKey = new Map(def.elements.map((d) => [d.id, d]));
  const ready = members.map((m) => {
    const d = byKey.get(instanceRef(m as unknown as CompEl)?.key ?? "");
    let e = newElementWith(m as ExcalidrawElement, { locked: false } as never) as El;
    if (e.type === "text" && d) e = withText(e, defTextOf(d));
    return e;
  });
  const byId = new Map(ready.map((e) => [e.id, e]));
  api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e), captureUpdate: CaptureUpdateAction.NEVER });
  return startEdit(tabId, api, ready.find((e) => e.type !== "text")?.id ?? ready[0].id);
}

/** Export of a drawing without frames: the master around the whole picture (not added to the scene). */
export function withExportMaster<T extends { id: string; isDeleted?: boolean; frameId?: string | null; customData?: Loose | null; type: string }>(api: ExcalidrawImperativeAPI, elements: T[]): T[] {
  const def = activeMaster(getComponents(api));
  if (!def || !elements.length) return elements;
  const all = live(api);
  if (pageFrames(all as unknown as MasterPlanEl[]).length) return elements;
  const content = elements.filter((e) => !masterOf(e));
  if (!content.length) return elements;
  const [x1, y1, x2, y2] = getCommonBounds(content as unknown as readonly ExcalidrawElement[]);
  const b = blockBounds(def);
  // The drawing's bounds grown so the title block sits beside the content, not on top of it.
  const a = def.master!.anchor;
  const box = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 + b.height + 2 * a.dy };
  if (a.corner === "tl" || a.corner === "tr") box.y -= b.height + 2 * a.dy;
  box.width = Math.max(box.width, b.width + 2 * a.dx);
  const at = anchorPosition(box, b, a);
  const extra = masterInstance(def, at, fieldValues(def.master, drawingInfo(api), 1, 1), null).map((e) => ({ ...e, id: `master-export-${e.id}` }));
  return [...content, ...(extra as unknown as T[])];
}

/** get_scene: the master and where it is shown. */
export function masterSummary(api: ExcalidrawImperativeAPI) {
  const s = masterState(api);
  if (!s.def || !s.spec) return null;
  return { component: s.def.name, id: s.def.id, version: s.def.version, anchor: s.spec.anchor, enabled: s.spec.enabled, ...(s.spec.fields ? { fields: s.spec.fields } : {}), pages: s.frames, instances: s.instances };
}

// A saved edit of the master (Done, MCP update_component): its instances are rebuilt from the new
// definition in the same undo step (componentOps.syncComponent asks through this hook).
setMasterRebuild((api, scene) => masterChanges(api, scene));

export { INSTANCE_KEY };
