// Flows / story playback (plan-upgrades item 29), the renderer side: one flow plays at a time on one
// drawing (view state only: never saved, never undoable). Pure step maths in shared/flows.ts; here the
// playback state, the element pipeline's `opacity` stage (id "flowplay") that dims what a step does not
// show, the camera, and dimmed exports for presentation / HTML slides. The caption bar and outlines live
// in FlowPlayer.tsx. A flow and a trace never show together (each ends the other).
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { stepView, type Flow, type StepView } from "../../shared/flows";
import type { SceneEl } from "../../shared/sceneGraph";
import { getFlows } from "./drawingMeta";
import { registerStage, unregisterStage, type RenderStage } from "./elementPipeline";
import { endTrace, getTrace, onTraceChange, TRACE_DIM, traceNodeOf } from "./traceOps";
import { traceGraphOf } from "../../shared/trace";

/** Opacity factor of what a step does not show (same as a trace). */
export const FLOW_DIM = TRACE_DIM;

export interface FlowFrame {
  flowId: string;
  index: number;
}

export interface FlowPlayState {
  tabId: string;
  api: ExcalidrawImperativeAPI;
  /** The flow being played last; earlier entries are the flows a sub-flow was opened from. */
  stack: FlowFrame[];
  flow: Flow;
  index: number;
  view: StepView;
  /** The view before playing, restored at the end. */
  saved: { scrollX: number; scrollY: number; zoom: number };
}

let state: FlowPlayState | null = null;
const listeners = new Set<() => void>();
/** Ids an export should draw dimmed (presentation / HTML slides of a flow), whatever plays on screen. */
let exportDim: ReadonlySet<string> | null = null;

export const getFlowPlay = () => state;

export function onFlowPlayChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// Registered only while a flow plays or a flow export renders (registering repaints every drawing).
const stage: RenderStage = {
  id: "flowplay",
  order: 50,
  opacity(el, info) {
    if (info?.exporting) return exportDim?.has(el.id) ? FLOW_DIM : null;
    return state?.view.dim.has(el.id) ? FLOW_DIM : null;
  },
};

function sync() {
  if (state || exportDim) registerStage(stage);
  else unregisterStage(stage.id);
}

function emit() {
  sync();
  for (const l of listeners) l();
}

// A trace that starts ends the flow.
onTraceChange(() => {
  if (getTrace() && state) endFlow();
});

const sceneOf = (api: ExcalidrawImperativeAPI) => api.getSceneElements() as unknown as SceneEl[];

function frameOf(api: ExcalidrawImperativeAPI, flowId: string): Flow {
  const flow = getFlows(api).find((f) => f.id === flowId);
  if (!flow) throw new Error(`no flow "${flowId}" in this drawing (see list_flows)`);
  if (!flow.steps.length) throw new Error(`flow "${flow.name}" has no steps`);
  return flow;
}

function moveCamera(api: ExcalidrawImperativeAPI, view: StepView, animate: boolean) {
  if (!view.camera) return;
  const els = api.getSceneElements().filter((e) => view.lit.has(e.id)) as ExcalidrawElement[];
  if (els.length) api.scrollToContent(els, { fitToViewport: true, viewportZoomFactor: 0.75, animate, duration: 350 });
}

function show(stack: FlowFrame[], animate = true) {
  if (!state) return;
  const top = stack[stack.length - 1];
  const flow = frameOf(state.api, top.flowId);
  const index = Math.max(0, Math.min(flow.steps.length - 1, top.index));
  stack[stack.length - 1] = { flowId: flow.id, index };
  const view = stepView(flow, index, sceneOf(state.api));
  state = { ...state, stack, flow, index, view };
  moveCamera(state.api, view, animate);
  emit();
}

/** Start playing a flow on a drawing (ends a trace or another flow). */
export function playFlow(tabId: string, api: ExcalidrawImperativeAPI, flowId: string, index = 0, opts: { animate?: boolean } = {}): FlowPlayState {
  frameOf(api, flowId);
  if (getTrace()) endTrace();
  const st = api.getAppState();
  const saved = state && state.api === api ? state.saved : { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value };
  state = { tabId, api, stack: [], flow: null as unknown as Flow, index: 0, view: null as unknown as StepView, saved };
  show([{ flowId, index }], opts.animate ?? true);
  return state!;
}

/** Go to step `i` of the flow shown. */
export function flowGo(i: number, opts: { animate?: boolean } = {}) {
  if (!state) return;
  show([...state.stack.slice(0, -1), { flowId: state.flow.id, index: i }], opts.animate ?? true);
}

/** Next step; past the last step of a sub-flow, back to the step that opened it. */
export function flowNext() {
  if (!state) return;
  if (state.index < state.flow.steps.length - 1) return flowGo(state.index + 1);
  if (state.stack.length > 1) flowBack();
}

/** Previous step; before the first step of a sub-flow, back to the step that opened it. */
export function flowPrev() {
  if (!state) return;
  if (state.index > 0) return flowGo(state.index - 1);
  if (state.stack.length > 1) flowBack();
}

/** Open the sub-flow of the current step. */
export function flowOpenSub() {
  if (!state) return;
  const sub = state.flow.steps[state.index]?.sub;
  if (!sub || state.stack.some((f) => f.flowId === sub)) return;
  show([...state.stack, { flowId: sub, index: 0 }]);
}

/** Back from a sub-flow to the step that opened it. */
export function flowBack() {
  if (!state || state.stack.length < 2) return;
  show(state.stack.slice(0, -1));
}

/** Stop playing and put the view back. */
export function endFlow(restoreView = true) {
  if (!state) return;
  const { api, saved } = state;
  state = null;
  emit();
  if (restoreView) api.updateScene({ appState: { scrollX: saved.scrollX, scrollY: saved.scrollY, zoom: { value: saved.zoom as never } }, captureUpdate: CaptureUpdateAction.NEVER });
}

/** The flows of a drawing changed: re-show the step (or end when the flow is gone). */
export function refreshFlow(api: ExcalidrawImperativeAPI) {
  if (!state || state.api !== api) return;
  const ok = state.stack.every((f) => getFlows(api).some((g) => g.id === f.flowId && g.steps.length));
  if (!ok) endFlow();
  else show([...state.stack], false);
}

/**
 * What a step made from the selection shows: arrows as they are, a label / icon part / zone title as
 * its node or zone, other elements (free text, a shape without arrows) as they are. Labels of a
 * selected shape are left out (they come with it).
 */
export function selectionForFlow(api: ExcalidrawImperativeAPI): string[] {
  const els = api.getSceneElements();
  const graph = traceGraphOf(els as unknown as SceneEl[]);
  const byId = new Map(els.map((e) => [e.id, e]));
  const out: string[] = [];
  for (const [id, on] of Object.entries(api.getAppState().selectedElementIds)) {
    const el = byId.get(id);
    if (!on || !el || el.isDeleted) continue;
    const pick = el.type === "arrow" ? id : (traceNodeOf(api, id, graph) ?? (el.type === "text" && el.containerId ? null : id));
    if (pick && !out.includes(pick)) out.push(pick);
  }
  return out;
}

/** Run exports with `dim` drawn dimmed (one call per step; registers the stage once around them). */
export async function withFlowExport<T>(run: (setDim: (dim: ReadonlySet<string> | null) => void) => Promise<T>): Promise<T> {
  exportDim = new Set();
  sync();
  try {
    return await run((dim) => {
      exportDim = dim ?? new Set();
    });
  } finally {
    exportDim = null;
    sync();
  }
}
