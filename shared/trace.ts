// Path tracing (plan-upgrades item 28): what a node reaches (downstream, "what breaks if it is down"),
// what reaches it (upstream) and every path between two nodes. Pure: built from the scene graph
// (shared/sceneGraph.ts `extractGraph`), so it is the same for the app, the MCP and the tests.
//
// - Arrow direction comes from its heads: one head = that way; no heads or both heads = both ways.
// - An arrow to a zone reaches the zone. With `enterZones` (default on) it also reaches everything in
//   the zone (nested zones too), and the zone's members reach out through the arrows on their zones.
// - `kinds` limits the walk to arrows with those `mydrawKind`s.
import { extractGraph, type SceneEl } from "./sceneGraph";

export type TraceDirection = "down" | "up" | "both";

export interface TraceNode {
  id: string;
  label: string;
  zone: string | null;
  isZone: boolean;
}

export interface TraceArrow {
  id: string;
  from: string;
  to: string;
  /** No heads or both heads: walkable both ways. */
  both: boolean;
  kind?: string;
  label?: string;
}

export interface TraceGraph {
  nodes: Map<string, TraceNode>;
  arrows: TraceArrow[];
  /** Kinds of arrows present in the drawing (sorted), for the HUD's kind chips. */
  kinds: string[];
}

export interface TraceOptions {
  direction?: TraceDirection;
  /** Arrows to follow: 1, 2, ... ; Infinity / undefined = all. */
  depth?: number;
  /** Only arrows of these kinds (empty / undefined = all arrows). */
  kinds?: readonly string[];
  enterZones?: boolean;
}

export interface TraceHit {
  id: string;
  label: string;
  /** Arrows away from the start (0 = the start, or inside a start zone). */
  depth: number;
  isZone: boolean;
  /** How it was reached: the start, downstream or upstream. */
  dir: "start" | "down" | "up";
}

export interface TraceResult {
  start: string[];
  nodes: TraceHit[];
  arrows: string[];
}

export interface TracePath {
  nodes: string[];
  arrows: string[];
}

export function traceGraphOf(elements: readonly SceneEl[]): TraceGraph {
  const g = extractGraph(elements, { ids: true, zoneEdges: true, anyBound: true });
  const nodes = new Map<string, TraceNode>();
  for (const z of g.zones) nodes.set(z.id, { id: z.id, label: z.label, zone: z.parent, isZone: true });
  for (const n of g.nodes) nodes.set(n.id, { id: n.id, label: n.label, zone: n.zone, isZone: false });
  const arrows: TraceArrow[] = g.edges
    .filter((e) => e.id && e.from !== e.to)
    .map((e) => ({ id: e.id!, from: e.from, to: e.to, both: e.arrow !== "end", ...(e.kind ? { kind: e.kind } : {}), ...(e.label ? { label: e.label } : {}) }));
  const kinds = [...new Set(arrows.map((a) => a.kind).filter((k): k is string => !!k))].sort();
  return { nodes, arrows, kinds };
}

/** Zones holding `id`, innermost first. */
export function ancestorZones(graph: TraceGraph, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  for (let z = graph.nodes.get(id)?.zone ?? null; z && !seen.has(z); z = graph.nodes.get(z)?.zone ?? null) {
    seen.add(z);
    out.push(z);
  }
  return out;
}

/** Everything inside a zone (nodes and nested zones, any depth). */
export function zoneContents(graph: TraceGraph, zone: string): string[] {
  const out: string[] = [];
  const todo = [zone];
  const seen = new Set(todo);
  while (todo.length) {
    const z = todo.shift()!;
    for (const n of graph.nodes.values()) {
      if (n.zone !== z || seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n.id);
      if (n.isZone) todo.push(n.id);
    }
  }
  return out;
}

interface Step {
  arrow: string;
  to: string;
}

/** Arrows leaving `id` in direction `dir` (its zones' arrows too, with enterZones). */
function stepsFrom(graph: TraceGraph, id: string, dir: "down" | "up", kinds: ReadonlySet<string> | null, enterZones: boolean, skip?: ReadonlySet<string>): Step[] {
  const sources = enterZones ? [id, ...ancestorZones(graph, id).filter((z) => !skip?.has(z))] : [id];
  const out: Step[] = [];
  for (const s of sources) {
    for (const a of graph.arrows) {
      if (kinds && (!a.kind || !kinds.has(a.kind))) continue;
      const fwd = dir === "down" ? a.from === s : a.to === s;
      const back = a.both && (dir === "down" ? a.to === s : a.from === s);
      if (fwd) out.push({ arrow: a.id, to: dir === "down" ? a.to : a.from });
      else if (back) out.push({ arrow: a.id, to: dir === "down" ? a.from : a.to });
    }
  }
  return out;
}

const kindSet = (kinds: readonly string[] | undefined) => (kinds && kinds.length ? new Set(kinds) : null);
const maxDepth = (d: number | undefined) => (d == null || !Number.isFinite(d) || d <= 0 ? Infinity : Math.floor(d));

function walk(graph: TraceGraph, start: readonly string[], dir: "down" | "up", opts: TraceOptions) {
  const enter = opts.enterZones !== false;
  const kinds = kindSet(opts.kinds);
  const limit = maxDepth(opts.depth);
  const depth = new Map<string, number>();
  const arrows = new Set<string>();
  let frontier: string[] = [];
  const reach = (id: string, d: number, next: string[]) => {
    const add = (x: string) => {
      if (depth.has(x)) return;
      depth.set(x, d);
      next.push(x);
    };
    add(id);
    if (enter && graph.nodes.get(id)?.isZone) for (const m of zoneContents(graph, id)) add(m);
  };
  for (const s of start) if (graph.nodes.has(s)) reach(s, 0, frontier);
  for (let d = 1; d <= limit && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const st of stepsFrom(graph, id, dir, kinds, enter)) {
        arrows.add(st.arrow);
        reach(st.to, d, next);
      }
    }
    frontier = next;
  }
  return { depth, arrows };
}

/** Everything `start` reaches (down), is reached from (up) or both, up to `depth` arrows away. */
export function trace(graph: TraceGraph, start: string | readonly string[], opts: TraceOptions = {}): TraceResult {
  const starts = (typeof start === "string" ? [start] : [...start]).filter((s) => graph.nodes.has(s));
  const dir = opts.direction ?? "down";
  const runs = dir === "both" ? (["down", "up"] as const) : ([dir] as const);
  const hits = new Map<string, TraceHit>();
  const arrows = new Set<string>();
  for (const r of runs) {
    const w = walk(graph, starts, r, opts);
    for (const a of w.arrows) arrows.add(a);
    for (const [id, d] of w.depth) {
      const old = hits.get(id);
      if (old && old.depth <= d) continue;
      const n = graph.nodes.get(id)!;
      hits.set(id, { id, label: n.label, depth: d, isZone: n.isZone, dir: d === 0 ? "start" : r });
    }
  }
  const nodes = [...hits.values()].sort((a, b) => a.depth - b.depth || Number(a.isZone) - Number(b.isZone) || a.label.localeCompare(b.label));
  return { start: starts, nodes, arrows: [...arrows] };
}

/**
 * Simple paths from `a` to `b` following the arrows' direction, shortest first, at most `limit`.
 * Stepping into a zone (to its members) is a step without an arrow; reaching any node inside `b`
 * when `b` is a zone counts as reaching `b`.
 */
export function pathsBetween(graph: TraceGraph, a: string, b: string, opts: { limit?: number; kinds?: readonly string[]; enterZones?: boolean; maxSteps?: number } = {}): TracePath[] {
  if (!graph.nodes.has(a) || !graph.nodes.has(b) || a === b) return [];
  const limit = opts.limit ?? 20;
  const enter = opts.enterZones !== false;
  const kinds = kindSet(opts.kinds);
  const budget = opts.maxSteps ?? 20000;
  const inB = new Set([b, ...(enter && graph.nodes.get(b)!.isZone ? zoneContents(graph, b) : [])]);
  const out: TracePath[] = [];
  const queue: TracePath[] = [{ nodes: [a], arrows: [] }];
  let steps = 0;
  while (queue.length && out.length < limit && steps < budget) {
    const p = queue.shift()!;
    const last = p.nodes[p.nodes.length - 1];
    const onPath = new Set(p.nodes);
    const moves: { arrow: string | null; to: string }[] = stepsFrom(graph, last, "down", kinds, enter, onPath).map((s) => ({ arrow: s.arrow, to: s.to }));
    // Into a zone: its direct members, without an arrow.
    if (enter && graph.nodes.get(last)?.isZone) {
      for (const n of graph.nodes.values()) if (n.zone === last) moves.push({ arrow: null, to: n.id });
    }
    for (const m of moves) {
      steps++;
      if (onPath.has(m.to)) continue;
      const next: TracePath = { nodes: [...p.nodes, m.to], arrows: m.arrow ? [...p.arrows, m.arrow] : p.arrows };
      if (inB.has(m.to)) {
        if (!out.some((o) => o.arrows.join() === next.arrows.join())) out.push(next);
        if (out.length >= limit) break;
        continue;
      }
      queue.push(next);
    }
  }
  return out.sort((x, y) => x.arrows.length - y.arrows.length);
}

/** Ids of every node and arrow on the given paths (the start included). */
export function pathResult(graph: TraceGraph, paths: readonly TracePath[], start: string): TraceResult {
  const depth = new Map<string, number>();
  const arrows = new Set<string>();
  for (const p of paths) {
    p.nodes.forEach((id, i) => depth.set(id, Math.min(depth.get(id) ?? Infinity, i)));
    for (const a of p.arrows) arrows.add(a);
  }
  if (!depth.size) depth.set(start, 0);
  const nodes: TraceHit[] = [...depth].map(([id, d]) => {
    const n = graph.nodes.get(id)!;
    return { id, label: n.label, depth: d, isZone: n.isZone, dir: d === 0 ? "start" : "down" };
  });
  nodes.sort((x, y) => x.depth - y.depth || x.label.localeCompare(y.label));
  return { start: [start], nodes, arrows: [...arrows] };
}

interface LitEl {
  id: string;
  type: string;
  isDeleted?: boolean;
  containerId?: string | null;
  groupIds?: readonly string[];
  customData?: Record<string, unknown> | null;
}

/**
 * Element ids drawn at full strength for a trace: the traced nodes and zones with everything that
 * belongs to them (labels, an icon node's image and caption, subtitles, zone titles) and the traced
 * arrows with their labels, step badges and end labels. Everything else is dimmed.
 */
export function litIds(elements: readonly LitEl[], nodes: Iterable<string>, arrows: Iterable<string>): Set<string> {
  const lit = new Set<string>([...nodes, ...arrows]);
  const byId = new Map(elements.map((e) => [e.id, e]));
  // Groups that make up one node: an icon node, a zone with its title, a panel stencil image + caption.
  const groups = new Set<string>();
  for (const id of lit) {
    const el = byId.get(id);
    const g = el?.groupIds?.[0];
    if (!el || !g || el.type === "arrow" || el.type === "line") continue;
    const cd = el.customData ?? {};
    if (cd.mydrawNode || cd.mydrawZone || el.type === "image") groups.add(g);
  }
  for (const e of elements) {
    if (e.isDeleted || lit.has(e.id)) continue;
    const cd = e.customData ?? {};
    const of = (k: string) => (typeof cd[k] === "string" ? (cd[k] as string) : null);
    const endOf = cd.mydrawEndLabelOf as { arrow?: unknown } | undefined;
    if (
      (e.containerId && lit.has(e.containerId)) ||
      (e.groupIds?.[0] && groups.has(e.groupIds[0])) ||
      [of("mydrawStepOf"), of("mydrawSubtitleOf"), of("mydrawZoneTitle")].some((x) => x && lit.has(x)) ||
      (typeof endOf?.arrow === "string" && lit.has(endOf.arrow))
    ) {
      lit.add(e.id);
    }
  }
  // Labels of everything added through groups (an icon node's container label).
  for (const e of elements) if (e.containerId && lit.has(e.containerId)) lit.add(e.id);
  return lit;
}

/** "Name (depth n)" lines for Copy list. */
export function traceListText(result: TraceResult): string {
  return result.nodes.map((n) => `${n.depth === 0 ? "start" : `${n.dir === "up" ? "↑" : "↓"} ${n.depth}`}\t${n.label}${n.isZone ? " (zone)" : ""}`).join("\n");
}
