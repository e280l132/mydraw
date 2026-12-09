// Graph layout with ELK (Eclipse Layout Kernel, via elkjs). Pure: takes node sizes, zone nesting and
// edges, returns absolute boxes and edge routes. Used by build_diagram, mermaid_to_scene,
// apply_template and auto_layout. Runs in the renderer and in tests (Node).
import { hubZonesLayout } from "./hubZones";
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { Box, Point } from "./geometry";
import { mindmapLayout, radialLayout, timelineLayout, type TimelineAxis } from "./mindmapLayout";

export type LayoutDirection = "right" | "down" | "left" | "up";
export type LayoutAlgorithm = "layered" | "tree" | "radial" | "force" | "grid" | "circle" | "orgchart" | "mindmap" | "timeline";

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
  /** Zone the node sits in. */
  zone?: string;
  /** Layered only: keep the node in the first or last layer of its graph (entry points, data stores). */
  layer?: "first" | "last";
}

export interface LayoutZoneInput {
  id: string;
  parent?: string;
  /** Space above the contents for the zone title. */
  titleHeight: number;
  /** Minimum width (e.g. so the title fits). */
  minWidth: number;
  /** Padding inside this zone (default: the layout's zonePadding). */
  padding?: number;
}

export interface LayoutEdgeInput {
  id: string;
  from: string;
  to: string;
  /** Size of the edge label, so the layout leaves room for it. */
  label?: { width: number; height: number };
}

export interface LayoutInput {
  nodes: LayoutNodeInput[];
  zones?: LayoutZoneInput[];
  edges?: LayoutEdgeInput[];
  direction?: LayoutDirection;
  algorithm?: LayoutAlgorithm;
  /** Space between nodes (default 60). Space between layers is 1.5x this. */
  spacing?: number;
  /** Padding inside zones (default 24). */
  zonePadding?: number;
  /** ELK options applied last (the variants `layoutBest` tries). */
  elkOptions?: Record<string, string>;
  /**
   * Layered: lay each zone out on its own and place it as one block in its parent (ELK
   * SEPARATE_CHILDREN), every arrow lifted to the level where its ends meet. A zone then takes one
   * layer of its parent's flow instead of spreading its inner layers across the whole diagram. The
   * lifted arrows get no routes (callers route them).
   */
  nested?: boolean;
  /**
   * Layered and tree layouts: nodes with no edges follow the flow in input order instead of sharing
   * one layer (which runs ACROSS the flow, so "flow right" would stack them in a column). The Layout
   * commands set it; build_diagram and Re-layout keep ELK's own placement.
   */
  chainIsolated?: boolean;
}

export interface LayoutResult {
  nodes: Map<string, Box>;
  zones: Map<string, Box>;
  /** Edge routes from start to end, absolute. Orthogonal for the layered algorithm. */
  edges: Map<string, Point[]>;
  /** True when edge routes are orthogonal (layered); other algorithms give straight lines. */
  orthogonal: boolean;
  bounds: Box;
  /** Timeline layout: the axis the renderer draws (shared/mindmapLayout.ts). */
  axis?: TimelineAxis;
}

const ELK_ALGORITHM: Record<LayoutAlgorithm, string> = {
  layered: "layered",
  tree: "mrtree",
  radial: "radial",
  force: "force",
  grid: "rectpacking",
  // Own placement (circleLayout below); the entry is only used for zones' inner algorithm.
  circle: "rectpacking",
  // An org chart: a top-down tree, compacted so subtrees sit close together.
  orgchart: "mrtree",
  // Own placements (shared/mindmapLayout.ts); the entries are only used for zones' inner algorithm.
  mindmap: "mrtree",
  timeline: "rectpacking",
};

const ELK_DIRECTION: Record<LayoutDirection, string> = { right: "RIGHT", down: "DOWN", left: "LEFT", up: "UP" };

let elk: InstanceType<typeof ELK> | null = null;

/** Ids of the hidden edges `chainIsolated` adds (never returned). */
const CHAIN_PREFIX = "__chain:";
const LIFT_PREFIX = "__lift:";

/** Check zone nesting and membership; throws with an agent-readable message. */
export function checkLayoutInput(input: LayoutInput): void {
  const ids = new Set<string>();
  const zones = new Map((input.zones ?? []).map((z) => [z.id, z]));
  for (const x of [...input.nodes, ...(input.zones ?? [])]) {
    if (ids.has(x.id)) throw new Error(`duplicate id "${x.id}"`);
    ids.add(x.id);
  }
  for (const n of input.nodes) if (n.zone && !zones.has(n.zone)) throw new Error(`node "${n.id}": no zone "${n.zone}"`);
  for (const z of zones.values()) {
    if (z.parent && !zones.has(z.parent)) throw new Error(`zone "${z.id}": no parent zone "${z.parent}"`);
    const seen = new Set<string>([z.id]);
    for (let p = z.parent; p; p = zones.get(p)?.parent) {
      if (seen.has(p)) throw new Error(`zone "${z.id}" is nested inside itself`);
      seen.add(p);
    }
  }
  for (const e of input.edges ?? []) {
    if (!ids.has(e.from)) throw new Error(`edge "${e.id}": no node or zone "${e.from}"`);
    if (!ids.has(e.to)) throw new Error(`edge "${e.id}": no node or zone "${e.to}"`);
  }
}

const GROUP_PREFIX = "__group:";
/** Nested layouts: a zone with up to this many items lays unconnected ones out in one row. */
const ROW_PEERS = 5;
/** ELK alignment that puts a node at the start of its layer, per flow direction. */
const LAYER_START: Record<LayoutDirection, string> = { right: "LEFT", left: "RIGHT", down: "TOP", up: "BOTTOM" };

/**
 * Nested layouts: a chain hanging off a branch point (switch -> AP -> Clients zone, next to a tall
 * Servers zone) becomes an invisible zone, so it is laid out as one block in its parent's layer
 * instead of its second element waiting for the layer after the tall neighbour.
 */
export function groupChains(input: LayoutInput): LayoutInput {
  const zones = [...(input.zones ?? [])];
  const zoneParent = new Map(zones.map((z) => [z.id, z.parent]));
  const nodeZone = new Map(input.nodes.map((n) => [n.id, n.zone]));
  const containerOf = (id: string) => (nodeZone.has(id) ? nodeZone.get(id) : zoneParent.get(id));
  const chainOf = (id: string): string[] => {
    const out = [id];
    for (let z = containerOf(id); z; z = zoneParent.get(z)) out.push(z);
    return out;
  };
  // Arrows lifted to the level where their ends meet, per container (undefined = root).
  const succ = new Map<string, Set<string>>();
  const pred = new Map<string, Set<string>>();
  const levelOf = new Map<string, string | undefined>();
  for (const e of input.edges ?? []) {
    const a = chainOf(e.from);
    const b = chainOf(e.to);
    const common = a.slice(1).find((z) => b.includes(z));
    const from = common ? a[a.indexOf(common) - 1] : a[a.length - 1];
    const to = common ? b[b.indexOf(common) - 1] : b[b.length - 1];
    if (from === to || from === common || to === common || from === undefined || to === undefined) continue;
    if (!succ.has(from)) succ.set(from, new Set());
    if (!pred.has(to)) pred.set(to, new Set());
    succ.get(from)!.add(to);
    pred.get(to)!.add(from);
    levelOf.set(from, common);
    levelOf.set(to, common);
  }
  const groupOf = new Map<string, string>();
  let k = 0;
  for (const [x, ins] of pred) {
    if (ins.size !== 1 || groupOf.has(x)) continue;
    const p = [...ins][0];
    if ((succ.get(p)?.size ?? 0) < 2) continue;
    const chain = [x];
    let cur = x;
    while ((succ.get(cur)?.size ?? 0) === 1) {
      const n = [...succ.get(cur)!][0];
      if (pred.get(n)?.size !== 1 || groupOf.has(n) || chain.includes(n)) break;
      chain.push(n);
      cur = n;
    }
    if (chain.length < 2) continue;
    const id = `${GROUP_PREFIX}${k++}`;
    zones.push({ id, parent: levelOf.get(x), titleHeight: 0, minWidth: 0, padding: 0 });
    for (const m of chain) groupOf.set(m, id);
  }
  if (!groupOf.size) return input;
  return {
    ...input,
    nodes: input.nodes.map((n) => (groupOf.has(n.id) ? { ...n, zone: groupOf.get(n.id) } : n)),
    zones: zones.map((z) => (groupOf.has(z.id) ? { ...z, parent: groupOf.get(z.id) } : z)),
  };
}

export async function layoutGraph(input: LayoutInput): Promise<LayoutResult> {
  checkLayoutInput(input);
  if (input.nested && (input.algorithm ?? "layered") === "layered" && input.zones?.length) {
    const out = await layoutOnce(groupChains(input));
    for (const id of [...out.zones.keys()]) if (id.startsWith(GROUP_PREFIX)) out.zones.delete(id);
    return out;
  }
  return layoutOnce(input);
}

async function layoutOnce(input: LayoutInput): Promise<LayoutResult> {
  const algorithm = input.algorithm ?? "layered";
  if (algorithm === "circle") return circleLayout(input);
  if (algorithm === "mindmap") return mindmapLayout(input);
  // Zones need ELK's compound layout; a flat graph gets rings that ignore arrow direction.
  if (algorithm === "radial" && !input.zones?.length) return radialLayout(input);
  // With zones and a hub outside them (a network map): zones in the quadrants around the hub (shared/hubZones.ts).
  if (algorithm === "radial") {
    const hz = await hubZonesLayout(input, layoutOnce);
    if (hz) return hz;
  }
  if (algorithm === "timeline") return timelineLayout(input);
  const spacing = input.spacing ?? 60;
  const pad = input.zonePadding ?? 24;
  const layered = algorithm === "layered";

  const layoutOptions: Record<string, string> = {
    "elk.algorithm": ELK_ALGORITHM[algorithm],
    "elk.direction": ELK_DIRECTION[input.direction ?? "right"],
    "elk.spacing.nodeNode": String(spacing),
    "elk.layered.spacing.nodeNodeBetweenLayers": String(Math.round(spacing * 1.5)),
    "elk.spacing.edgeNode": String(Math.round(spacing / 2.5)),
    "elk.layered.spacing.edgeNodeBetweenLayers": String(Math.round(spacing / 2.5)),
    "elk.spacing.edgeEdge": "16",
    "elk.spacing.edgeLabel": "6",
    "elk.spacing.componentComponent": String(spacing),
    "elk.edgeRouting": layered ? "ORTHOGONAL" : "POLYLINE",
    "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    "elk.edgeLabels.placement": "CENTER",
    "elk.json.shapeCoords": "ROOT",
    "elk.json.edgeCoords": "ROOT",
    "elk.radial.compactor": "WEDGE_COMPACTION",
    "elk.force.iterations": "300",
    "elk.rectpacking.widthApproximation.targetWidth": "-1",
    ...(algorithm === "orgchart" ? { "elk.direction": ELK_DIRECTION[input.direction ?? "down"], "elk.mrtree.compaction": "true", "elk.mrtree.weighting": "DESCENDANTS" } : {}),
    ...(layered ? input.elkOptions : {}),
  };

  // Spacing is read per compound node: zones get the root's,
  // else everything inside a zone is laid out with ELK's tight defaults (20 px between layers).
  const inherited = Object.fromEntries(
    Object.entries(layoutOptions).filter(([k]) => k.startsWith("elk.spacing.") || k.startsWith("elk.layered.spacing.")),
  );

  const nested = layered && !!input.nested && !!input.zones?.length;
  if (nested) layoutOptions["elk.hierarchyHandling"] = "SEPARATE_CHILDREN";
  // Nested: every zone is a layout of its own, with the root's options (direction, spacing, ...).
  const own = nested ? Object.fromEntries(Object.entries(layoutOptions).filter(([k]) => !k.startsWith("elk.json."))) : {};

  const childCount = (zone: string) => input.nodes.filter((n) => n.zone === zone).length + (input.zones ?? []).filter((z) => z.parent === zone).length;

  // Build the nested ELK graph: zones are compound nodes.
  const byId = new Map<string, ElkNode>();
  const root: ElkNode = { id: "__root", layoutOptions, children: [], edges: [] };
  for (const z of input.zones ?? []) {
    byId.set(z.id, {
      id: z.id,
      children: [],
      edges: [],
      width: z.minWidth,
      height: z.titleHeight + (z.padding ?? pad) * 2,
      layoutOptions: {
        ...own,
        ...(layered ? inherited : {}),
        "elk.padding": `[top=${z.titleHeight + (z.padding ?? pad)},left=${z.padding ?? pad},bottom=${z.padding ?? pad},right=${z.padding ?? pad}]`,
        "elk.nodeSize.constraints": "[MINIMUM_SIZE]",
        "elk.nodeSize.minimum": `(${z.minWidth},${z.titleHeight + (z.padding ?? pad) * 2})`,
        ...(nested ? { "elk.alignment": LAYER_START[input.direction ?? "right"] } : {}),
        // A few unconnected peers (Laptops, Phones, TV) read as one row, not a packed square.
        ...(nested && childCount(z.id) <= ROW_PEERS ? { "elk.separateConnectedComponents": "false" } : {}),
        ...(layered ? {} : { "elk.algorithm": ELK_ALGORITHM[algorithm] }),
      },
    });
  }
  // Nested: a node beside a tall zone block sits at the start of the layer, not halfway down it.
  const align = nested ? { layoutOptions: { "elk.alignment": LAYER_START[input.direction ?? "right"] } } : {};
  for (const n of input.nodes) {
    const opts = { ...(align.layoutOptions ?? {}), ...(n.layer && layered ? { "elk.layered.layering.layerConstraint": n.layer === "first" ? "FIRST" : "LAST" } : {}) };
    byId.set(n.id, { id: n.id, width: n.width, height: n.height, ...(Object.keys(opts).length ? { layoutOptions: opts } : {}) });
  }
  const parentOf = (zoneOrNode?: string) => (zoneOrNode ? byId.get(zoneOrNode)! : root);
  for (const z of input.zones ?? []) parentOf(z.parent).children!.push(byId.get(z.id)!);
  for (const n of input.nodes) parentOf(n.zone).children!.push(byId.get(n.id)!);
  // Where each node or zone sits: its chain of enclosing zones, innermost first.
  const zoneParent = new Map((input.zones ?? []).map((z) => [z.id, z.parent]));
  const nodeZone = new Map(input.nodes.map((n) => [n.id, n.zone]));
  const chainOf = (id: string): string[] => {
    const out = [id];
    let z = nodeZone.has(id) ? nodeZone.get(id) : zoneParent.get(id);
    while (z) {
      out.push(z);
      z = zoneParent.get(z);
    }
    return out;
  };
  const lifted = new Set<string>();
  for (const e of input.edges ?? []) {
    if (!nested) {
      const edge: ElkExtendedEdge = { id: e.id, sources: [e.from], targets: [e.to] };
      if (e.label && layered) edge.labels = [{ id: `${e.id}__label`, text: " ", width: e.label.width, height: e.label.height }];
      root.edges!.push(edge);
      continue;
    }
    // Lift both ends to the children of the innermost zone holding both.
    const a = chainOf(e.from);
    const b = chainOf(e.to);
    const common = a.slice(1).find((z) => b.includes(z));
    const from = common ? a[a.indexOf(common) - 1] : a[a.length - 1];
    const to = common ? b[b.indexOf(common) - 1] : b[b.length - 1];
    if (from === to || from === common || to === common) continue;
    const same = from === e.from && to === e.to;
    const id = same ? e.id : `${LIFT_PREFIX}${from}>${to}`;
    if (lifted.has(id)) continue;
    lifted.add(id);
    const edge: ElkExtendedEdge = { id, sources: [from], targets: [to] };
    if (same && e.label) edge.labels = [{ id: `${e.id}__label`, text: " ", width: e.label.width, height: e.label.height }];
    (common ? byId.get(common)! : root).edges!.push(edge);
  }
  // Unconnected nodes along the flow: hidden edges chain them, per zone, in input order.
  if (input.chainIsolated && (layered || algorithm === "tree")) {
    const linked = new Set((input.edges ?? []).flatMap((e) => [e.from, e.to]));
    const byZone = new Map<string | undefined, string[]>();
    for (const n of input.nodes) if (!linked.has(n.id)) byZone.set(n.zone, [...(byZone.get(n.zone) ?? []), n.id]);
    let k = 0;
    for (const [zone, ids] of byZone) {
      // Nested layouts keep every edge inside its own zone's graph.
      const owner = nested && zone ? byId.get(zone)! : root;
      for (let i = 1; i < ids.length; i++) owner.edges!.push({ id: `${CHAIN_PREFIX}${k++}`, sources: [ids[i - 1]], targets: [ids[i]] });
    }
  }

  elk ??= new ELK();
  const out = await elk.layout(root);

  const nodes = new Map<string, Box>();
  const zones = new Map<string, Box>();
  const zoneIds = new Set((input.zones ?? []).map((z) => z.id));
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      const box = { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 };
      (zoneIds.has(c.id) ? zones : nodes).set(c.id, box);
      walk(c);
    }
  };
  walk(out);

  // ELK sometimes ignores a compound node's minimum size with cross-hierarchy edges: widen such
  // zones to the right (inner zones first) and keep every parent around its children.
  const zoneList = input.zones ?? [];
  const depth = (id: string): number => {
    const p = zoneList.find((z) => z.id === id)?.parent;
    return p ? depth(p) + 1 : 0;
  };
  for (const z of [...zoneList].sort((a, b) => depth(b.id) - depth(a.id))) {
    const box = zones.get(z.id)!;
    if (box.width < z.minWidth) box.width = z.minWidth;
    if (z.parent) {
      const p = zones.get(z.parent)!;
      const right = box.x + box.width + pad;
      if (right > p.x + p.width) p.width = right - p.x;
    }
  }

  const edges = new Map<string, Point[]>();
  const collect = (n: ElkNode) => {
    for (const e of (n.edges ?? []) as ElkExtendedEdge[]) {
      if (e.id.startsWith(CHAIN_PREFIX) || e.id.startsWith(LIFT_PREFIX)) continue;
      const s = e.sections?.[0];
      if (!s) continue;
      edges.set(e.id, [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => ({ x: p.x, y: p.y })));
    }
    for (const c of n.children ?? []) collect(c);
  };
  collect(out);

  if (layered) {
    const strips = zoneList.map((z) => {
      const b = zones.get(z.id)!;
      return { id: z.id, rect: { x: b.x, y: b.y, width: Math.min(z.minWidth, b.width), height: z.titleHeight }, zone: b };
    });
    for (const e of input.edges ?? []) {
      const route = edges.get(e.id);
      if (!route) continue;
      edges.set(e.id, avoidTitleStrips(route, strips, nodes.get(e.from) ?? zones.get(e.from), nodes.get(e.to) ?? zones.get(e.to)));
    }
  }

  const all = [...nodes.values(), ...zones.values()];
  const x1 = Math.min(...all.map((b) => b.x));
  const y1 = Math.min(...all.map((b) => b.y));
  const x2 = Math.max(...all.map((b) => b.x + b.width));
  const y2 = Math.max(...all.map((b) => b.y + b.height));
  const bounds = all.length ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : { x: 0, y: 0, width: 0, height: 0 };
  return { nodes, zones, edges, orthogonal: layered, bounds };
}

// ---------- circle ----------

const CIRCLE_START = -Math.PI / 2;

/**
 * Nodes on a circle (in each zone too: a zone's contents on their own circle, the zone then one
 * item on its parent's). Neighbours along the arrows sit next to each other (depth-first order from
 * the first item, so a ring of arrows goes round once); the radius grows until no two items overlap.
 * Arrows are straight lines between centres.
 */
export function circleLayout(input: LayoutInput): LayoutResult {
  const spacing = input.spacing ?? 60;
  const pad = input.zonePadding ?? 24;
  const zones = input.zones ?? [];
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const containerOf = new Map<string, string | undefined>();
  for (const n of input.nodes) containerOf.set(n.id, n.zone);
  for (const z of zones) containerOf.set(z.id, z.parent);
  const children = new Map<string | undefined, string[]>();
  for (const id of [...zones.map((z) => z.id), ...input.nodes.map((n) => n.id)]) {
    const c = containerOf.get(id);
    children.set(c, [...(children.get(c) ?? []), id]);
  }
  // Keep the caller's order (nodes first in their given order, then zones).
  for (const [c, ids] of children) {
    const order = new Map([...input.nodes.map((n) => n.id), ...zones.map((z) => z.id)].map((id, i) => [id, i]));
    children.set(c, [...ids].sort((a, b) => order.get(a)! - order.get(b)!));
  }
  /** The child of `container` that holds `id` (itself when it is a direct child). */
  const childOf = (id: string, container: string | undefined): string | undefined => {
    const seen = new Set<string>();
    for (let cur: string | undefined = id; cur !== undefined && !seen.has(cur); cur = containerOf.get(cur)) {
      seen.add(cur);
      if (containerOf.get(cur) === container) return cur;
    }
    return undefined;
  };
  const size = new Map<string, { width: number; height: number }>(input.nodes.map((n) => [n.id, { width: n.width, height: n.height }]));
  /** Relative boxes of a container's children (top-left of their union at 0,0). */
  const local = new Map<string | undefined, Map<string, Box>>();

  const arrange = (container: string | undefined) => {
    const ids = children.get(container) ?? [];
    // Depth-first order along the arrows between these children.
    const adj = new Map(ids.map((id) => [id, [] as string[]]));
    for (const e of input.edges ?? []) {
      const a = childOf(e.from, container);
      const b = childOf(e.to, container);
      if (!a || !b || a === b) continue;
      adj.get(a)!.push(b);
      adj.get(b)!.push(a);
    }
    const order: string[] = [];
    const seen = new Set<string>();
    const visit = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      order.push(id);
      for (const n of [...adj.get(id)!].sort((x, y) => ids.indexOf(x) - ids.indexOf(y))) visit(n);
    };
    for (const id of ids) visit(id);
    const sz = order.map((id) => size.get(id)!);
    const boxes = new Map<string, Box>();
    if (order.length === 1) boxes.set(order[0], { x: 0, y: 0, ...sz[0] });
    else if (order.length > 1) {
      const reach = sz.map((s) => Math.max(s.width, s.height) / 2);
      const circ = reach.reduce((a, r) => a + r * 2 + spacing, 0);
      let radius = order.length === 2 ? (reach[0] + reach[1] + spacing) / 2 : circ / (2 * Math.PI);
      const place = () => {
        boxes.clear();
        let arc = 0;
        order.forEach((id, i) => {
          const a = CIRCLE_START + ((arc + reach[i] + spacing / 2) / circ) * 2 * Math.PI;
          arc += reach[i] * 2 + spacing;
          boxes.set(id, { x: radius * Math.cos(a) - sz[i].width / 2, y: radius * Math.sin(a) - sz[i].height / 2, ...sz[i] });
        });
      };
      const clash = () => {
        const all = [...boxes.values()];
        const gap = spacing / 3;
        return all.some((a, i) => all.slice(i + 1).some((b) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap));
      };
      place();
      for (let i = 0; i < 40 && clash(); i++) {
        radius *= 1.1;
        place();
      }
    }
    // Normalise to the union's top-left.
    const all = [...boxes.values()];
    const x0 = all.length ? Math.min(...all.map((b) => b.x)) : 0;
    const y0 = all.length ? Math.min(...all.map((b) => b.y)) : 0;
    for (const b of all) {
      b.x -= x0;
      b.y -= y0;
    }
    local.set(container, boxes);
    if (container !== undefined) {
      const z = zoneById.get(container)!;
      const w = all.length ? Math.max(...all.map((b) => b.x + b.width)) : 0;
      const h = all.length ? Math.max(...all.map((b) => b.y + b.height)) : 0;
      size.set(container, { width: Math.max(z.minWidth, w + pad * 2), height: h + z.titleHeight + pad * 2 });
    }
  };
  const depth = (id: string): number => {
    const p = zoneById.get(id)?.parent;
    return p ? depth(p) + 1 : 0;
  };
  for (const z of [...zones].sort((a, b) => depth(b.id) - depth(a.id))) arrange(z.id);
  arrange(undefined);

  // Absolute boxes, outermost first.
  const nodes = new Map<string, Box>();
  const zoneBoxes = new Map<string, Box>();
  const placeIn = (container: string | undefined, ox: number, oy: number) => {
    for (const [id, b] of local.get(container) ?? []) {
      const abs = { ...b, x: b.x + ox, y: b.y + oy };
      if (zoneById.has(id)) {
        zoneBoxes.set(id, abs);
        placeIn(id, abs.x + pad, abs.y + zoneById.get(id)!.titleHeight + pad);
      } else nodes.set(id, abs);
    }
  };
  placeIn(undefined, 0, 0);

  const centre = (id: string) => {
    const b = nodes.get(id) ?? zoneBoxes.get(id)!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const edges = new Map<string, Point[]>((input.edges ?? []).map((e) => [e.id, [centre(e.from), centre(e.to)]]));
  const all = [...nodes.values(), ...zoneBoxes.values()];
  const bounds = all.length
    ? { x: Math.min(...all.map((b) => b.x)), y: Math.min(...all.map((b) => b.y)), width: 0, height: 0 }
    : { x: 0, y: 0, width: 0, height: 0 };
  if (all.length) {
    bounds.width = Math.max(...all.map((b) => b.x + b.width)) - bounds.x;
    bounds.height = Math.max(...all.map((b) => b.y + b.height)) - bounds.y;
  }
  return { nodes, zones: zoneBoxes, edges, orthogonal: false, bounds };
}

/** Move a layout so its top-left corner is at `origin`. */
export function translateLayout(r: LayoutResult, origin: Point): LayoutResult {
  const dx = origin.x - r.bounds.x;
  const dy = origin.y - r.bounds.y;
  const mv = (b: Box): Box => ({ ...b, x: b.x + dx, y: b.y + dy });
  return {
    nodes: new Map([...r.nodes].map(([k, b]) => [k, mv(b)])),
    zones: new Map([...r.zones].map(([k, b]) => [k, mv(b)])),
    edges: new Map([...r.edges].map(([k, pts]) => [k, pts.map((p) => ({ x: p.x + dx, y: p.y + dy }))])),
    orthogonal: r.orthogonal,
    bounds: mv(r.bounds),
    ...(r.axis ? { axis: { y: r.axis.y + dy, x1: r.axis.x1 + dx, x2: r.axis.x2 + dx, ticks: r.axis.ticks.map((t) => ({ ...t, x: t.x + dx })) } } : {}),
  };
}

// ---------- keeping edges out of zone title strips ----------

const STRIP_MARGIN = 8;

interface Strip {
  id: string;
  rect: Box;
  zone: Box;
}

function crosses(a: Point, b: Point, r: Box): boolean {
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  return x2 > r.x && x1 < r.x + r.width && y2 > r.y && y1 < r.y + r.height;
}

/**
 * ELK knows nothing about the zone title text, so an orthogonal route can run through it. Nudge the
 * offending segment just past the title (down for a horizontal run, right for a vertical one),
 * moving its neighbours with it. A segment that touches the route's start or end is only moved
 * along its node's side, so the arrow never detaches; if no clean move exists the route is kept.
 */
export function avoidTitleStrips(route: Point[], strips: Strip[], fromBox?: Box, toBox?: Box): Point[] {
  let pts = route.map((p) => ({ ...p }));
  for (let round = 0; round < 6; round++) {
    let moved = false;
    for (const strip of strips) {
      const r = strip.rect;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!crosses(a, b, r)) continue;
        const horizontal = Math.abs(a.y - b.y) < 0.5;
        const vertical = Math.abs(a.x - b.x) < 0.5;
        const first = i === 0;
        const last = i + 1 === pts.length - 1;
        if (horizontal) {
          const y = r.y + r.height + STRIP_MARGIN;
          if (y > strip.zone.y + strip.zone.height - STRIP_MARGIN) continue;
          // End points stay on their node: only move a point that is an interior bend.
          if (first || last) continue;
          a.y = y;
          b.y = y;
          moved = true;
        } else if (vertical) {
          const x = r.x + r.width + STRIP_MARGIN;
          if (x > strip.zone.x + strip.zone.width - STRIP_MARGIN) continue;
          const okEnd = (box: Box | undefined) => !!box && x > box.x + 4 && x < box.x + box.width - 4;
          if ((first && !okEnd(fromBox)) || (last && !okEnd(toBox))) {
            // An end point is pinned to its node: jog around the title instead of sliding the run.
            const down = b.y > a.y;
            const above = r.y - STRIP_MARGIN;
            const below = r.y + r.height + STRIP_MARGIN;
            const y1 = down ? above : below;
            const y2 = down ? below : above;
            if ((down && (a.y >= above || b.y <= below)) || (!down && (a.y <= below || b.y >= above))) continue;
            pts.splice(i + 1, 0, { x: a.x, y: y1 }, { x, y: y1 }, { x, y: y2 }, { x: a.x, y: y2 });
            moved = true;
            break;
          }
          a.x = x;
          b.x = x;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  // Drop points that became collinear or duplicated.
  return pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const q = pts[i - 1];
    const n = pts[i + 1];
    const same = Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5;
    const line = (Math.abs(q.x - p.x) < 0.5 && Math.abs(p.x - n.x) < 0.5) || (Math.abs(q.y - p.y) < 0.5 && Math.abs(p.y - n.y) < 0.5);
    return !same && !line;
  });
}
