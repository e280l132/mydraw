// Path tracing (plan-upgrades item 28), the renderer side: one trace at a time (view state only:
// never saved, never undoable). Pure graph work in shared/trace.ts; here the state, the element
// pipeline's `opacity` stage (id "trace") that dims everything else, and node lookup from a selection.
// The HUD and outline live in TraceHud.tsx; the MCP `trace` / `clear_trace` cases call in here.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { SceneEl } from "../../shared/sceneGraph";
import { litIds, pathResult, pathsBetween, trace, traceGraphOf, type TraceDirection, type TraceGraph, type TracePath, type TraceResult } from "../../shared/trace";
import { registerStage, unregisterStage, type RenderStage } from "./elementPipeline";

/** Opacity factor of what the trace does not reach (like build_diagram views). */
export const TRACE_DIM = 0.18;

export interface TraceRequest {
  from: string[];
  /** Trace between `from[0]` and `to` (paths) instead of up/downstream. */
  to?: string;
  direction: TraceDirection;
  /** 0 = all. */
  depth: number;
  kinds: string[];
}

export interface TraceState extends TraceRequest {
  tabId: string;
  api: ExcalidrawImperativeAPI;
  graph: TraceGraph;
  result: TraceResult;
  paths?: TracePath[];
  /** No path from `from` to `to`, the paths shown go from `to` to `from`. */
  reversed?: boolean;
  /** Element ids drawn at full strength. */
  lit: Set<string>;
  /** Element ids drawn dimmed. */
  dim: Set<string>;
  /** Exports dim too ("Export trace"). */
  inExports: boolean;
}

let state: TraceState | null = null;
const listeners = new Set<() => void>();
/** An export that should show the trace even when `inExports` is off (MCP export {trace: true}). */
let forceExport = 0;

export const getTrace = () => state;

export function onTraceChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// The pipeline stage exists only while a trace is shown (no cost otherwise).
const stage: RenderStage = {
  id: "trace",
  order: 50,
  opacity(el, info) {
    if (!state || !state.dim.has(el.id)) return null;
    if (info?.exporting && !state.inExports && !forceExport) return null;
    return TRACE_DIM;
  },
};

function emit() {
  // Both re-render every drawing (elementPipeline's changed()).
  if (state) registerStage(stage);
  else unregisterStage(stage.id);
  for (const l of listeners) l();
}

const sceneOf = (api: ExcalidrawImperativeAPI) => api.getSceneElements() as unknown as SceneEl[];

/** The trace node an element stands for: itself, its container, its zone, or the node of its group. */
export function traceNodeOf(api: ExcalidrawImperativeAPI, id: string, graph: TraceGraph = traceGraphOf(sceneOf(api))): string | null {
  if (graph.nodes.has(id)) return id;
  const els = sceneOf(api);
  const el = els.find((e) => e.id === id && !e.isDeleted);
  if (!el) return null;
  if (el.containerId && graph.nodes.has(el.containerId)) return el.containerId;
  const cd = el.customData ?? {};
  for (const k of ["mydrawZoneTitle", "mydrawSubtitleOf"]) if (typeof cd[k] === "string" && graph.nodes.has(cd[k] as string)) return cd[k] as string;
  const g = (el as { groupIds?: readonly string[] }).groupIds?.[0];
  if (g) {
    const owner = els.find((e) => !e.isDeleted && graph.nodes.has(e.id) && (e as { groupIds?: readonly string[] }).groupIds?.[0] === g);
    if (owner) return owner.id;
  }
  return null;
}

/** Distinct trace nodes of the current selection, in selection order. */
export function selectedTraceNodes(api: ExcalidrawImperativeAPI): string[] {
  const graph = traceGraphOf(sceneOf(api));
  const out: string[] = [];
  for (const [id, on] of Object.entries(api.getAppState().selectedElementIds)) {
    if (!on) continue;
    const n = traceNodeOf(api, id, graph);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Compute a trace without showing it (MCP `trace` without `show`). */
export function computeTrace(api: ExcalidrawImperativeAPI, req: TraceRequest): { graph: TraceGraph; result: TraceResult; paths?: TracePath[]; reversed?: boolean } {
  const graph = traceGraphOf(sceneOf(api));
  const from = req.from.map((f) => traceNodeOf(api, f, graph) ?? f);
  for (const f of from) if (!graph.nodes.has(f)) throw new Error(`"${f}" is not a node or zone with arrows (see get_scene)`);
  const opts = { kinds: req.kinds };
  if (req.to !== undefined) {
    const to = traceNodeOf(api, req.to, graph) ?? req.to;
    if (!graph.nodes.has(to)) throw new Error(`"${req.to}" is not a node or zone with arrows (see get_scene)`);
    let paths = pathsBetween(graph, from[0], to, opts);
    let reversed = false;
    if (!paths.length) {
      paths = pathsBetween(graph, to, from[0], opts);
      reversed = paths.length > 0;
    }
    return { graph, result: pathResult(graph, paths, reversed ? to : from[0]), paths, reversed };
  }
  return { graph, result: trace(graph, from, { direction: req.direction, depth: req.depth || undefined, kinds: req.kinds }) };
}

/** Show a trace on a drawing (replaces any trace shown before). */
export function startTrace(tabId: string, api: ExcalidrawImperativeAPI, req: TraceRequest, inExports = state?.inExports ?? false): TraceState {
  const c = computeTrace(api, req);
  const els = api.getSceneElements();
  const lit = litIds(els as never, c.result.nodes.map((n) => n.id), c.result.arrows);
  const dim = new Set(els.filter((e) => !e.isDeleted && !lit.has(e.id)).map((e) => e.id));
  state = { ...req, from: req.from.map((f) => traceNodeOf(api, f, c.graph) ?? f), tabId, api, ...c, lit, dim, inExports };
  emit();
  return state;
}

/** Change the direction, depth, kinds or start of the trace shown. */
export function retrace(patch: Partial<TraceRequest>): TraceState | null {
  if (!state) return null;
  const { tabId, api, from, to, direction, depth, kinds, inExports } = state;
  return startTrace(tabId, api, { from, to, direction, depth, kinds, ...patch }, inExports);
}

export function setTraceInExports(on: boolean) {
  if (!state) return;
  state = { ...state, inExports: on };
  emit();
}

export function endTrace() {
  if (!state) return;
  state = null;
  emit();
}

/** Run an export with the trace dimming it (MCP export {trace: true}). */
export async function withTraceInExport<T>(run: () => Promise<T>): Promise<T> {
  forceExport++;
  try {
    return await run();
  } finally {
    forceExport--;
  }
}

/** Plain result for the MCP: nodes with labels and depth, arrow ids, paths. */
export function traceSummary(c: { graph: TraceGraph; result: TraceResult; paths?: TracePath[]; reversed?: boolean }) {
  return {
    nodes: c.result.nodes.map((n) => ({ id: n.id, label: n.label, depth: n.depth, ...(n.isZone ? { zone: true } : {}), ...(n.dir === "up" ? { upstream: true } : {}) })),
    arrows: c.result.arrows,
    ...(c.paths ? { paths: c.paths.map((p) => ({ nodes: p.nodes, labels: p.nodes.map((id) => c.graph.nodes.get(id)?.label ?? id), arrows: p.arrows })) } : {}),
    ...(c.reversed ? { reversed: true, note: "no path from `from` to `to`; these paths go from `to` to `from`" } : {}),
  };
}
