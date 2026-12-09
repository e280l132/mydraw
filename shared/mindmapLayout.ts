// Two layouts ELK has no good answer for (pure; tests/mindmapLayout.test.ts):
//
// mindmap: the central idea in the middle, its topics split into a right and a left side (balanced
//   by how tall each topic's subtree is, in reading order: the first topics on the right, top to
//   bottom, the rest on the left), each subtree a tidy tree growing away from the centre.
// timeline: the nodes in order along a horizontal axis, cards alternating above and below it, with
//   phases (zones) as bands around their events. The renderer draws the axis (LayoutResult.axis).
//
// Zones are boxes around their members (mind maps rarely have any). Edge routes are straight lines
// between centres; the renderer draws the connectors (curved for mind maps).
import type { Box, Point } from "./geometry";
import type { LayoutInput, LayoutResult } from "./layout";

type Size = { width: number; height: number };

/** Boxes around each zone's members (zones in zones too), innermost first. */
function zonesAround(input: LayoutInput, nodes: Map<string, Box>, pad: number): Map<string, Box> {
  const zones = input.zones ?? [];
  const out = new Map<string, Box>();
  const parentOf = new Map(zones.map((z) => [z.id, z.parent]));
  const depth = (id: string): number => {
    let d = 0;
    for (let p = parentOf.get(id); p && d < 50; p = parentOf.get(p)) d++;
    return d;
  };
  for (const z of [...zones].sort((a, b) => depth(b.id) - depth(a.id))) {
    const members: Box[] = [
      ...input.nodes.filter((n) => n.zone === z.id).map((n) => nodes.get(n.id)!),
      ...zones.filter((c) => c.parent === z.id).map((c) => out.get(c.id)).filter((b): b is Box => !!b),
    ];
    if (!members.length) {
      out.set(z.id, { x: 0, y: 0, width: z.minWidth, height: z.titleHeight + pad * 2 });
      continue;
    }
    const x0 = Math.min(...members.map((b) => b.x)) - pad;
    const y0 = Math.min(...members.map((b) => b.y)) - pad - z.titleHeight;
    const x1 = Math.max(...members.map((b) => b.x + b.width)) + pad;
    const y1 = Math.max(...members.map((b) => b.y + b.height)) + pad;
    out.set(z.id, { x: x0, y: y0, width: Math.max(z.minWidth, x1 - x0), height: y1 - y0 });
  }
  return out;
}

export function boundsOf(boxes: Iterable<Box>): Box {
  const all = [...boxes];
  if (!all.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...all.map((b) => b.x));
  const y = Math.min(...all.map((b) => b.y));
  return { x, y, width: Math.max(...all.map((b) => b.x + b.width)) - x, height: Math.max(...all.map((b) => b.y + b.height)) - y };
}

export function straightEdges(input: LayoutInput, nodes: Map<string, Box>, zones: Map<string, Box>): Map<string, Point[]> {
  const centre = (id: string): Point => {
    const b = nodes.get(id) ?? zones.get(id) ?? { x: 0, y: 0, width: 0, height: 0 };
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  return new Map((input.edges ?? []).map((e) => [e.id, [centre(e.from), centre(e.to)]]));
}

// ---------- mind map ----------

/** The centre: the first node nothing points at (in input order), else the first node. */
export function mindmapRoot(input: LayoutInput): string | undefined {
  const into = new Set((input.edges ?? []).filter((e) => e.from !== e.to).map((e) => e.to));
  return (input.nodes.find((n) => !into.has(n.id)) ?? input.nodes[0])?.id;
}

export function mindmapLayout(input: LayoutInput): LayoutResult {
  const spacing = input.spacing ?? 36;
  const hGap = Math.max(48, Math.round(spacing * 1.6));
  const vGap = Math.max(12, Math.round(spacing * 0.45));
  const pad = input.zonePadding ?? 24;
  const size = new Map<string, Size>(input.nodes.map((n) => [n.id, { width: n.width, height: n.height }]));
  const order = new Map(input.nodes.map((n, i) => [n.id, i]));
  const root = mindmapRoot(input);
  const nodes = new Map<string, Box>();
  if (!root) return { nodes, zones: new Map(), edges: new Map(), orthogonal: false, bounds: { x: 0, y: 0, width: 0, height: 0 } };

  // A tree from the centre (arrows either way; the first path found wins).
  const adj = new Map<string, string[]>(input.nodes.map((n) => [n.id, []]));
  for (const e of input.edges ?? []) {
    if (e.from === e.to || !adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from)!.push(e.to);
    adj.get(e.to)!.push(e.from);
  }
  const children = new Map<string, string[]>();
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const id = queue.shift()!;
    const kids = [...new Set(adj.get(id) ?? [])].filter((k) => !seen.has(k)).sort((a, b) => order.get(a)! - order.get(b)!);
    for (const k of kids) seen.add(k);
    children.set(id, kids);
    queue.push(...kids);
  }
  // Nodes not connected to the centre become topics of their own.
  const loose = input.nodes.map((n) => n.id).filter((id) => !seen.has(id));
  children.set(root, [...(children.get(root) ?? []), ...loose]);
  for (const id of loose) children.set(id, []);

  const span = new Map<string, number>();
  const spanOf = (id: string): number => {
    if (span.has(id)) return span.get(id)!;
    const kids = children.get(id) ?? [];
    const inner = kids.length ? kids.reduce((s, k) => s + spanOf(k), 0) + vGap * (kids.length - 1) : 0;
    const v = Math.max(size.get(id)!.height, inner);
    span.set(id, v);
    return v;
  };
  const topics = children.get(root) ?? [];
  const total = topics.reduce((s, k) => s + spanOf(k), 0);
  // Reading order: the right side top to bottom first, then the left side.
  const right: string[] = [];
  const left: string[] = [];
  let acc = 0;
  for (const t of topics) {
    if (topics.length > 1 && acc >= total / 2 && right.length) left.push(t);
    else right.push(t);
    acc += spanOf(t);
  }
  // Left topics read top to bottom too (clockwise round the centre would put them bottom-up).
  const rs = size.get(root)!;
  nodes.set(root, { x: -rs.width / 2, y: -rs.height / 2, ...rs });

  /** Place a subtree whose vertical band starts at `top`, growing to `dir` from the parent's side at `edgeX`. */
  const place = (id: string, top: number, edgeX: number, dir: 1 | -1) => {
    const s = size.get(id)!;
    const band = spanOf(id);
    const cy = top + band / 2;
    const x = dir === 1 ? edgeX : edgeX - s.width;
    nodes.set(id, { x, y: cy - s.height / 2, ...s });
    const kids = children.get(id) ?? [];
    const inner = kids.reduce((t, k) => t + spanOf(k), 0) + vGap * Math.max(0, kids.length - 1);
    let y = cy - inner / 2;
    const nextEdge = dir === 1 ? x + s.width + hGap : x - hGap;
    for (const k of kids) {
      place(k, y, nextEdge, dir);
      y += spanOf(k) + vGap;
    }
  };
  const side = (list: string[], dir: 1 | -1) => {
    const h = list.reduce((t, k) => t + spanOf(k), 0) + vGap * 2 * Math.max(0, list.length - 1);
    let y = -h / 2;
    const edgeX = dir === 1 ? rs.width / 2 + hGap * 1.3 : -rs.width / 2 - hGap * 1.3;
    for (const k of list) {
      place(k, y, edgeX, dir);
      y += spanOf(k) + vGap * 2;
    }
  };
  side(right, 1);
  side(left, -1);

  const zones = zonesAround(input, nodes, pad);
  const edges = straightEdges(input, nodes, zones);
  return { nodes, zones, edges, orthogonal: false, bounds: boundsOf([...nodes.values(), ...zones.values()]) };
}

// ---------- timeline ----------

export interface TimelineAxis {
  y: number;
  x1: number;
  x2: number;
  /** Where each event meets the axis, and whether its card is above. */
  ticks: { node: string; x: number; above: boolean }[];
}

export function timelineLayout(input: LayoutInput): LayoutResult & { axis: TimelineAxis } {
  const spacing = input.spacing ?? 60;
  const gap = Math.max(16, Math.round(spacing * 0.4));
  const minStep = Math.max(70, Math.round(spacing * 1.4));
  const stem = Math.max(36, Math.round(spacing * 0.7));
  const pad = input.zonePadding ?? 24;
  const list = input.nodes;
  const cx: number[] = [];
  let maxRight = -Infinity;
  for (let i = 0; i < list.length; i++) {
    const w = list[i].width;
    let c = i === 0 ? w / 2 : cx[i - 1] + minStep;
    // Same side as two back: their cards must not overlap.
    if (i >= 2) c = Math.max(c, cx[i - 2] + (list[i - 2].width + w) / 2 + gap);
    // A new phase starts clear of every card of the phases before it, with room for both zones' padding.
    if (i > 0 && list[i].zone !== list[i - 1].zone) c = Math.max(c, maxRight + pad * 2 + gap + w / 2);
    cx.push(c);
    maxRight = Math.max(maxRight, c + w / 2);
  }
  const nodes = new Map<string, Box>();
  const ticks: TimelineAxis["ticks"] = [];
  list.forEach((n, i) => {
    const above = i % 2 === 0;
    const y = above ? -stem - n.height : stem;
    nodes.set(n.id, { x: cx[i] - n.width / 2, y, width: n.width, height: n.height });
    ticks.push({ node: n.id, x: cx[i], above });
  });
  // Phases span the full height so the bands line up.
  const zones = zonesAround(input, nodes, pad);
  if (zones.size) {
    const top = Math.min(...[...zones.values()].map((b) => b.y));
    const bottom = Math.max(...[...zones.values()].map((b) => b.y + b.height));
    for (const b of zones.values()) {
      b.height = bottom - top;
      b.y = top;
    }
  }
  const all = [...nodes.values()];
  const x1 = (all.length ? Math.min(...all.map((b) => b.x)) : 0) - 30;
  const x2 = (all.length ? Math.max(...all.map((b) => b.x + b.width)) : 0) + 50;
  const edges = straightEdges(input, nodes, zones);
  const bounds = boundsOf([...all, ...zones.values(), { x: x1, y: -2, width: x2 - x1, height: 4 }]);
  return { nodes, zones, edges, orthogonal: false, bounds, axis: { y: 0, x1, x2, ticks } };
}

// ---------- radial (hub and spokes) ----------

/**
 * Rings around the first node: a tree from it with arrows either way (ELK's radial layout reads arrow
 * direction, so spokes pointing INTO the hub became separate roots on top of each other). Each subtree
 * gets a wedge in proportion to its leaves; each ring is far enough out that the nodes on it, and in
 * every wedge, have room. Nodes not connected to the first one hang off it too.
 */
export function radialLayout(input: LayoutInput): LayoutResult {
  const spacing = input.spacing ?? 60;
  const pad = input.zonePadding ?? 24;
  const nodes = new Map<string, Box>();
  const first = input.nodes[0];
  if (!first) return { nodes, zones: new Map(), edges: new Map(), orthogonal: false, bounds: { x: 0, y: 0, width: 0, height: 0 } };
  const size = new Map<string, Size>(input.nodes.map((n) => [n.id, { width: n.width, height: n.height }]));
  const adj = new Map<string, string[]>(input.nodes.map((n) => [n.id, []]));
  for (const e of input.edges ?? []) {
    if (e.from === e.to || !adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from)!.push(e.to);
    adj.get(e.to)!.push(e.from);
  }
  const children = new Map<string, string[]>(input.nodes.map((n) => [n.id, []]));
  const depth = new Map<string, number>([[first.id, 0]]);
  const queue = [first.id];
  while (queue.length) {
    const id = queue.shift()!;
    for (const next of adj.get(id)!) {
      if (depth.has(next)) continue;
      depth.set(next, depth.get(id)! + 1);
      children.get(id)!.push(next);
      queue.push(next);
    }
  }
  for (const n of input.nodes) {
    if (depth.has(n.id)) continue;
    depth.set(n.id, 1);
    children.get(first.id)!.push(n.id);
  }
  const leaves = new Map<string, number>();
  const countLeaves = (id: string): number => {
    const kids = children.get(id)!;
    const n = kids.length ? kids.reduce((s, k) => s + countLeaves(k), 0) : 1;
    leaves.set(id, n);
    return n;
  };
  countLeaves(first.id);
  // Wedges: [start, end) angles per node, clockwise from the top.
  const wedge = new Map<string, [number, number]>([[first.id, [-Math.PI / 2, (3 * Math.PI) / 2]]]);
  const assign = (id: string) => {
    const [a0, a1] = wedge.get(id)!;
    const kids = children.get(id)!;
    const total = kids.reduce((s, k) => s + leaves.get(k)!, 0);
    let a = a0;
    for (const k of kids) {
      const span = ((a1 - a0) * leaves.get(k)!) / total;
      wedge.set(k, [a, a + span]);
      a += span;
      assign(k);
    }
  };
  assign(first.id);
  const room = (id: string) => Math.hypot(size.get(id)!.width, size.get(id)!.height) + spacing * 0.5;
  const maxDepth = Math.max(...depth.values());
  const radius = [0];
  for (let d = 1; d <= maxDepth; d++) {
    const ring = input.nodes.filter((n) => depth.get(n.id) === d).map((n) => n.id);
    const outer = Math.max(...ring.map((id) => room(id)));
    const inner = Math.max(...input.nodes.filter((n) => depth.get(n.id) === d - 1).map((n) => room(n.id)));
    let r = radius[d - 1] + (inner + outer) / 2 + spacing * 0.5;
    r = Math.max(r, ring.reduce((s, id) => s + room(id), 0) / (2 * Math.PI));
    for (const id of ring) {
      const [a0, a1] = wedge.get(id)!;
      r = Math.max(r, room(id) / Math.max(a1 - a0, 1e-3));
    }
    radius.push(Math.round(r));
  }
  for (const n of input.nodes) {
    const d = depth.get(n.id)!;
    const [a0, a1] = wedge.get(n.id)!;
    const a = d === 0 ? 0 : (a0 + a1) / 2;
    const cx = Math.cos(a) * radius[d];
    const cy = Math.sin(a) * radius[d];
    nodes.set(n.id, { x: Math.round(cx - n.width / 2), y: Math.round(cy - n.height / 2), width: n.width, height: n.height });
  }
  const zones = zonesAround(input, nodes, pad);
  const edges = straightEdges(input, nodes, zones);
  return { nodes, zones, edges, orthogonal: false, bounds: boundsOf([...nodes.values(), ...zones.values()]) };
}
