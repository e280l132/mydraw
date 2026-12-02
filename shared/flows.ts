// Flows / story playback (plan-upgrades item 29): named, ordered walks through a diagram. Each step
// has a caption, the elements to highlight (nodes, arrows, zones) and a camera (fit them, or keep the
// view). Playing a step dims everything else. Pure: the app, the MCP, presentation and HTML export
// all go through `stepView`.
//
// Stored in the drawing's "mydrawData" key (shared/drawingMeta.ts) as `flows`; absent = none.
import { litIds, zoneContents, traceGraphOf, type TraceGraph, type TracePath, type TraceResult } from "./trace";
import type { SceneEl } from "./sceneGraph";

export type FlowCamera = "fit" | "keep";

export interface FlowStep {
  caption: string;
  /** Elements to highlight: nodes, zones (with their contents), arrows, any other element. */
  ids: string[];
  camera: FlowCamera;
  /** Id of a more detailed flow this step can open. */
  sub?: string;
}

export interface Flow {
  id: string;
  name: string;
  steps: FlowStep[];
}

export const FLOWS_MAX = 50;
export const STEPS_MAX = 200;
export const CAPTION_MAX = 500;
const NAME_MAX = 80;
const FLOW_ID = /^[A-Za-z0-9_-]{1,64}$/;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "flow";

/** A flow id from its name that none of `taken` has. */
export function newFlowId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = `flow-${slug(name)}`;
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

function normalizeStep(raw: unknown): FlowStep | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const ids = Array.isArray(r.ids) ? [...new Set(r.ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200))] : [];
  const caption = typeof r.caption === "string" ? r.caption.slice(0, CAPTION_MAX) : "";
  const camera: FlowCamera = r.camera === "keep" ? "keep" : "fit";
  const sub = typeof r.sub === "string" && FLOW_ID.test(r.sub) ? r.sub : undefined;
  return { caption, ids, camera, ...(sub ? { sub } : {}) };
}

/** Untrusted value -> valid flows (unique ids, sub-flows that exist and are not the flow itself). */
export function normalizeFlows(raw: unknown): Flow[] {
  if (!Array.isArray(raw)) return [];
  const out: Flow[] = [];
  for (const f of raw.slice(0, FLOWS_MAX)) {
    if (!f || typeof f !== "object") continue;
    const r = f as Record<string, unknown>;
    const name = (typeof r.name === "string" ? r.name.trim() : "").slice(0, NAME_MAX) || "Flow";
    const id = typeof r.id === "string" && FLOW_ID.test(r.id) && !out.some((o) => o.id === r.id) ? r.id : newFlowId(name, out.map((o) => o.id));
    const steps = (Array.isArray(r.steps) ? r.steps : [])
      .slice(0, STEPS_MAX)
      .map(normalizeStep)
      .filter((s): s is FlowStep => !!s);
    out.push({ id, name, steps });
  }
  const ids = new Set(out.map((f) => f.id));
  for (const f of out) for (const s of f.steps) if (s.sub && (s.sub === f.id || !ids.has(s.sub))) delete s.sub;
  return out;
}

/** A flow by id, or by name (case-insensitive). */
export function findFlow(flows: readonly Flow[], ref: string): Flow | null {
  return flows.find((f) => f.id === ref) ?? flows.find((f) => f.name.toLowerCase() === ref.trim().toLowerCase()) ?? null;
}

/** Put `flow` in the list: replaces the one with the same id (or name), else appends. */
export function upsertFlow(flows: readonly Flow[], flow: Omit<Flow, "id"> & { id?: string }): { flows: Flow[]; flow: Flow } {
  const old = (flow.id && flows.find((f) => f.id === flow.id)) || findFlow(flows, flow.name);
  const id = old ? old.id : newFlowId(flow.name, flows.map((f) => f.id));
  const next = normalizeFlows(old ? flows.map((f) => (f.id === old.id ? { ...flow, id } : f)) : [...flows, { ...flow, id }]);
  return { flows: next, flow: next.find((f) => f.id === id)! };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StepView {
  /** Element ids of the step that exist, as given. */
  highlighted: string[];
  /** Nodes outlined while playing: the given nodes and zones (zone contents are lit, not outlined). */
  nodes: string[];
  /** Arrows shown: the ones given plus every arrow between two highlighted nodes. */
  arrows: string[];
  /** Everything drawn at full strength (labels, icon groups, zone titles, badges included). */
  lit: Set<string>;
  /** Everything else (drawn dimmed). */
  dim: Set<string>;
  /** Scene box to fit (camera "fit"), null to keep the view. */
  camera: Box | null;
  /** Ids of the step that are not in the drawing (dropped). */
  missing: string[];
}

type FlowEl = SceneEl & { points?: readonly (readonly [number, number])[] };

/** Scene bounds of some elements (lines and arrows by their points). */
export function boundsOf(els: readonly FlowEl[]): Box | null {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const e of els) {
    const x = e.x ?? 0;
    const y = e.y ?? 0;
    const pts = e.points?.length ? e.points.map(([px, py]) => [x + px, y + py]) : [[x, y], [x + (e.width ?? 0), y + (e.height ?? 0)]];
    for (const [px, py] of pts) {
      x1 = Math.min(x1, px);
      y1 = Math.min(y1, py);
      x2 = Math.max(x2, px);
      y2 = Math.max(y2, py);
    }
  }
  return Number.isFinite(x1) ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
}

/** What step `i` of `flow` shows on a scene. */
export function stepView(flow: Flow, i: number, elements: readonly FlowEl[], graph: TraceGraph = traceGraphOf(elements)): StepView {
  const step = flow.steps[i];
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const highlighted: string[] = [];
  const missing: string[] = [];
  const nodes: string[] = [];
  const arrows: string[] = [];
  const others: string[] = [];
  for (const id of step?.ids ?? []) {
    const el = byId.get(id);
    if (!el) {
      missing.push(id);
      continue;
    }
    highlighted.push(id);
    if (el.type === "arrow") arrows.push(id);
    else if (graph.nodes.has(id)) nodes.push(id);
    else others.push(id);
  }
  // A zone lights everything in it; arrows between lit nodes come along.
  const reach = new Set(nodes);
  for (const n of nodes) if (graph.nodes.get(n)?.isZone) for (const c of zoneContents(graph, n)) reach.add(c);
  for (const a of graph.arrows) if (reach.has(a.from) && reach.has(a.to) && !arrows.includes(a.id)) arrows.push(a.id);
  const lit = litIds(live, [...reach, ...others], arrows);
  const dim = new Set(live.filter((e) => !lit.has(e.id)).map((e) => e.id));
  const camera = step?.camera === "keep" ? null : boundsOf(live.filter((e) => lit.has(e.id)));
  return { highlighted, nodes, arrows, lit, dim, camera, missing };
}

export interface SequenceItem {
  flowId: string;
  index: number;
  step: FlowStep;
  /** Sub-flow depth (0 = the flow itself). */
  depth: number;
}

/**
 * The steps of a flow with every sub-flow played right after the step that opens it (presentation
 * slides, HTML export). A sub-flow already on the way down is not entered again (no cycles).
 */
export function flowSequence(flows: readonly Flow[], flowId: string, path: readonly string[] = []): SequenceItem[] {
  const flow = flows.find((f) => f.id === flowId);
  if (!flow || path.includes(flowId)) return [];
  const out: SequenceItem[] = [];
  flow.steps.forEach((step, index) => {
    out.push({ flowId, index, step, depth: path.length });
    if (step.sub) out.push(...flowSequence(flows, step.sub, [...path, flowId]));
  });
  return out;
}

/**
 * A trace as a flow: a dependency trace becomes one step per depth (the start, then each ring with the
 * arrows that reach it); a path trace one step per hop of its first path.
 */
export function flowFromTrace(name: string, graph: TraceGraph, result: TraceResult, paths?: readonly TracePath[]): Omit<Flow, "id"> {
  const label = (id: string) => graph.nodes.get(id)?.label || id;
  const steps: FlowStep[] = [];
  if (paths?.length) {
    const p = paths[0];
    steps.push({ caption: `Start: ${label(p.nodes[0])}`, ids: [p.nodes[0]], camera: "fit" });
    for (let k = 1; k < p.nodes.length; k++) {
      const arrow = p.arrows[k - 1];
      const a = graph.arrows.find((x) => x.id === arrow);
      steps.push({ caption: `${label(p.nodes[k - 1])} → ${label(p.nodes[k])}${a?.label ? `: ${a.label}` : ""}`, ids: [p.nodes[k - 1], p.nodes[k], ...(arrow ? [arrow] : [])], camera: "fit" });
    }
    return { name, steps };
  }
  const depthOf = new Map(result.nodes.map((n) => [n.id, n.depth]));
  const max = Math.max(0, ...result.nodes.map((n) => n.depth));
  for (let d = 0; d <= max; d++) {
    const ring = result.nodes.filter((n) => n.depth === d);
    if (!ring.length) continue;
    const ringIds = new Set(ring.map((n) => n.id));
    const arrows = result.arrows.filter((id) => {
      const a = graph.arrows.find((x) => x.id === id);
      if (!a) return false;
      const [f, t] = [depthOf.get(a.from), depthOf.get(a.to)];
      return (ringIds.has(a.to) && f === d - 1) || (ringIds.has(a.from) && t === d - 1);
    });
    const prev = d > 0 ? result.nodes.filter((n) => n.depth === d - 1).map((n) => n.id) : [];
    const up = ring.every((n) => n.dir === "up");
    const names = ring.map((n) => n.label || n.id).join(", ");
    steps.push({
      caption: d === 0 ? `Start: ${names}` : `${up ? "Upstream" : "Downstream"} ${d}: ${names}`,
      ids: [...prev, ...ring.map((n) => n.id), ...arrows],
      camera: "fit",
    });
  }
  return { name, steps };
}

/**
 * The numbered steps of a diagram (step badges: customData.mydrawStep on a badge, mydrawStepOf = its
 * arrow) as a flow, one step per number. `captions[n - 1]` (build_diagram `steps`) captions step n;
 * otherwise the arrow's label or "From → To".
 */
export function flowFromStepBadges(elements: readonly SceneEl[], name = "Steps", captions: readonly string[] = []): Omit<Flow, "id"> | null {
  const live = elements.filter((e) => !e.isDeleted);
  const graph = traceGraphOf(live);
  const byNumber = new Map<number, string[]>();
  for (const e of live) {
    const n = e.customData?.mydrawStep;
    const of = e.customData?.mydrawStepOf;
    if (typeof n !== "number" || typeof of !== "string") continue;
    byNumber.set(n, [...(byNumber.get(n) ?? []), of]);
  }
  if (!byNumber.size) return null;
  const label = (id: string) => graph.nodes.get(id)?.label || id;
  const steps: FlowStep[] = [...byNumber.keys()]
    .sort((a, b) => a - b)
    .map((n) => {
      const arrows = byNumber.get(n)!.map((id) => graph.arrows.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
      const ids = [...new Set(arrows.flatMap((a) => [a.from, a.to, a.id]))];
      const fallback = arrows.map((a) => a.label || `${label(a.from)} → ${label(a.to)}`).join("; ");
      return { caption: `${n}. ${captions[n - 1]?.trim() || fallback}`, ids, camera: "fit" as const };
    })
    .filter((s) => s.ids.length);
  return steps.length ? { name, steps } : null;
}

/** Plain flow listing for the MCP: steps with the labels of what they highlight. */
export function flowSummary(flow: Flow, elements: readonly SceneEl[]) {
  const graph = traceGraphOf(elements.filter((e) => !e.isDeleted));
  const exists = new Set(elements.filter((e) => !e.isDeleted).map((e) => e.id));
  return {
    id: flow.id,
    name: flow.name,
    steps: flow.steps.map((s) => ({
      caption: s.caption,
      ids: s.ids,
      labels: s.ids.map((id) => graph.nodes.get(id)?.label ?? graph.arrows.find((a) => a.id === id)?.label ?? ""),
      ...(s.camera === "keep" ? { camera: "keep" } : {}),
      ...(s.sub ? { sub: s.sub } : {}),
      ...(s.ids.some((id) => !exists.has(id)) ? { missing: s.ids.filter((id) => !exists.has(id)) } : {}),
    })),
  };
}
