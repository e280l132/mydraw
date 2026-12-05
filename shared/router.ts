// mydraw's own arrow router for a whole diagram (pure; tests/router.test.ts).
//
// ELK routes arrows while it lays the graph out, one hierarchy level at a time; it does not know
// about the grid (laid out apart) and its routes can pile up on a shared track. This router takes
// the finished positions and routes every arrow again:
// - orthogonal, around every node (routeAround's A* on an obstacle grid), zone title texts as walls;
// - main-path arrows first, then short ones; each pays for crossing or running along the arrows
//   already routed, and for crossing zone outlines it has no business crossing (a zone holding
//   neither end, or leaving and re-entering one that holds both) - inside the search, so it
//   detours when that is cheaper;
// - ports: straight when the sides face each other and overlap, else the next free slot on a side;
// - then every arrow is taken up and routed again against all the others (rip-up and reroute);
// - finally runs that still share a track are slid apart and labels are placed (edgeTidy).
// buildDiagram routes with both ELK and this router and keeps whichever measures better.
import { alignedPorts, portPoint, routeAround, type SoftSegment } from "./avoidRoute";
import { ancestors, coreSegments, type QNode, type QRoute, type QZone } from "./diagramQuality";
import { tidyRoutes } from "./edgeTidy";
import type { Box, Point } from "./geometry";
import { ELBOW_GAP, type Side } from "./routing";

const SIDES: readonly Side[] = ["right", "left", "bottom", "top"];
const OUT: Record<Side, Point> = { right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, bottom: { x: 0, y: 1 }, top: { x: 0, y: -1 } };
/** Positions along a side, used in turn so arrows leaving one side don't share a port. */
const SLOTS = [0.5, 0.3, 0.7, 0.18, 0.82];

/** Prices (px of route length) the search pays: crossing another arrow, per px lying on one, crossing a zone outline it shouldn't. */
export const ROUTER_COSTS = { cross: 120, along: 6, zone: 60, zoneAlong: 3 } as const;

export interface RouterEdge {
  id: string;
  from: string;
  to: string;
  /** 2 main path, 1 normal, 0.5 secondary: main-path arrows are routed first. */
  weight?: number;
  label?: { width: number; height: number };
}

export interface RouterInput {
  nodes: ReadonlyMap<string, QNode>;
  zones: ReadonlyMap<string, QZone>;
  edges: readonly RouterEdge[];
  /** More boxes arrows keep a small distance from (besides the zone titles). */
  walls?: readonly Box[];
  /** Routes already drawn that stay as they are: the new routes pay for crossing or lying along them. */
  fixed?: readonly QRoute[];
}

export interface RouterOptions {
  /** Rip-up and reroute passes (default 2). */
  passes?: number;
  /** Stop rerouting after this many ms (default 2500). */
  budgetMs?: number;
  /** Separate shared runs and place labels afterwards (default true). */
  tidy?: boolean;
  now?: () => number;
}

const centre = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** Sides worth leaving `a` through towards `b`: not the ones facing away from it. */
function sidesToward(a: Box, b: Box): Side[] {
  const d = { x: centre(b).x - centre(a).x, y: centre(b).y - centre(a).y };
  const slack = Math.min(Math.abs(d.x), Math.abs(d.y)) + 1;
  return SIDES.filter((s) => OUT[s].x * d.x + OUT[s].y * d.y > -slack);
}

/**
 * An orthogonal route from box `a` to box `b` that keeps clear of `obstacles` (and, more tightly,
 * of `walls`): the sides that face roughly towards each other are tried, with straight ports when
 * they face and overlap, and the cheapest route wins. `soft` segments are priced inside the search.
 * `slot(end, side)` gives the port position along a side (default the middle).
 */
export function routeBetweenBoxes(
  a: Box,
  b: Box,
  obstacles: readonly Box[],
  slot: (end: "a" | "b", side: Side) => number = () => 0.5,
  opts: { walls?: readonly Box[]; soft?: readonly SoftSegment[]; allSides?: boolean } = {},
): { points: Point[]; startSide: Side; endSide: Side; cost: number } {
  let best: { points: Point[]; cost: number; startSide: Side; endSide: Side } | null = null;
  const starts = opts.allSides ? SIDES : sidesToward(a, b);
  const ends = opts.allSides ? SIDES : sidesToward(b, a);
  // Pass 0: the sides toward each other, middle ports; 1: off-middle ports too, only when pass 0's
  // route is a detour (a zone title right above the port); 2: all sides, when nothing clear was found.
  for (const pass of [0, 1, 2]) {
    if (pass === 1) {
      const found = best as { cost: number; points: Point[] } | null;
      if (!found || found.cost >= 100000) continue;
      const direct = Math.abs(a.x + a.width / 2 - b.x - b.width / 2) + Math.abs(a.y + a.height / 2 - b.y - b.height / 2);
      if (found.cost <= direct * DETOUR_RATIO + DETOUR_SLACK) break;
    }
    const tries: { start: Point; end: Point; s: Side; t: Side; bound: number; extra: number }[] = [];
    for (const s of pass === 2 ? SIDES : starts) {
      for (const t of pass === 2 ? SIDES : ends) {
        const ports: { start: Point; end: Point; extra: number }[] = [];
        if (pass !== 1) {
          ports.push({ start: portPoint(a, s, slot("a", s), ELBOW_GAP), end: portPoint(b, t, slot("b", t), ELBOW_GAP), extra: 0 });
          const al = alignedPorts(a, s, b, t, 0.5, { explicit: false, gap: ELBOW_GAP });
          if (al.straight) ports.unshift({ start: al.start, end: al.end, extra: 0 });
        }
        // Off the side's middle, for when the middle is blocked (a zone title right above a node):
        // straight lines elsewhere in the overlap, and quarter ports. They cost a little more.
        for (const f of OFF_CENTER) {
          // Straight lines elsewhere in the facing overlap: always worth a try (no bends).
          if (pass === 0) {
            const st = straightAt(a, s, b, t, f);
            if (st) ports.push({ ...st, extra: OFF_CENTER_COST });
          }
          if (pass === 1) ports.push({ start: portPoint(a, s, f, ELBOW_GAP), end: portPoint(b, t, f, ELBOW_GAP), extra: 2 * OFF_CENTER_COST });
        }
        // A route costs at least the distance between its stubs' ends (stubs are at most 20 px).
        for (const p of ports) tries.push({ ...p, s, t, bound: p.extra + Math.max(0, Math.abs(p.end.x - p.start.x) + Math.abs(p.end.y - p.start.y) - 2 * STUB_MAX) });
      }
    }
    // Most promising first, so the bound skips the rest (stable: equal bounds keep their order).
    tries.sort((p, q) => p.bound - q.bound);
    for (const p of tries) {
      if (best && p.bound >= best.cost) break;
      const r = routeAround({ start: p.start, startSide: p.s, end: p.end, endSide: p.t, startBox: a, endBox: b, obstacles, walls: opts.walls, soft: opts.soft });
      const cost = r.cost + p.extra + (r.ok ? 0 : 100000);
      if (!best || cost < best.cost) best = { points: r.points, cost, startSide: p.s, endSide: p.t };
    }
    const found = best as { cost: number } | null;
    if (pass >= 1 && found && found.cost < 100000) break;
  }
  return best!;
}

/** Where off-middle ports go (fraction along the side / the overlap), and what one costs. */
const OFF_CENTER = [0.25, 0.75];
const OFF_CENTER_COST = 12;
/** A route costing more than this x the distance between the box centres (+ slack) is a detour worth another try. */
const DETOUR_RATIO = 1.5;
const DETOUR_SLACK = 120;

/** Ports for a straight line between facing sides, at fraction `f` of their overlap (null: not facing). */
function straightAt(a: Box, s: Side, b: Box, t: Side, f: number): { start: Point; end: Point } | null {
  const facing =
    (s === "right" && t === "left" && b.x >= a.x + a.width) ||
    (s === "left" && t === "right" && b.x + b.width <= a.x) ||
    (s === "bottom" && t === "top" && b.y >= a.y + a.height) ||
    (s === "top" && t === "bottom" && b.y + b.height <= a.y);
  if (!facing) return null;
  const horizontal = s === "left" || s === "right";
  const lo = horizontal ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
  const hi = horizontal ? Math.min(a.y + a.height, b.y + b.height) : Math.min(a.x + a.width, b.x + b.width);
  if (hi - lo < 24) return null;
  const v = lo + 8 + (hi - lo - 16) * f;
  const sp = portPoint(a, s, 0.5, ELBOW_GAP);
  const ep = portPoint(b, t, 0.5, ELBOW_GAP);
  return horizontal ? { start: { x: sp.x, y: v }, end: { x: ep.x, y: v } } : { start: { x: v, y: sp.y }, end: { x: v, y: ep.y } };
}

/** routeAround's default straight run out of / into a shape. */
const STUB_MAX = 20;

/** The title text of each zone, as a wall: arrows pass close by, not through. */
export function titleWalls(zones: ReadonlyMap<string, QZone>): Map<string, Box> {
  const out = new Map<string, Box>();
  for (const [id, z] of zones) {
    if (z.titleWidth <= 14 || z.titleHeight <= 8) continue;
    out.set(id, { x: z.x + 10, y: z.y + 6, width: Math.min(z.width - 10, z.titleWidth - 6), height: z.titleHeight - 6 });
  }
  return out;
}

const overlaps = (p: Box, q: Box) => p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;

function outline(z: Box): [Point, Point][] {
  const l = z.x;
  const r = z.x + z.width;
  const t = z.y;
  const b = z.y + z.height;
  return [
    [{ x: l, y: t }, { x: r, y: t }],
    [{ x: r, y: t }, { x: r, y: b }],
    [{ x: l, y: b }, { x: r, y: b }],
    [{ x: l, y: t }, { x: l, y: b }],
  ];
}

/** Route every edge of a diagram (see the top of the file). Edges whose ends are missing are left out. */
export function routeDiagram(input: RouterInput, opts: RouterOptions = {}): QRoute[] {
  const now = opts.now ?? Date.now;
  const t0 = now();
  const budget = opts.budgetMs ?? 2500;
  const boxOf = (id: string): Box | undefined => input.nodes.get(id) ?? input.zones.get(id);
  const walls = titleWalls(input.zones);
  const extraWalls = input.walls ?? [];
  /** Zones that hold an end: its zone chain (for a zone end: the zone itself and its parents). */
  const holders = (id: string): Set<string> => {
    const out = new Set<string>(ancestors(id, input));
    if (input.zones.has(id)) out.add(id);
    return out;
  };
  const span = (e: RouterEdge) => {
    const a = boxOf(e.from);
    const b = boxOf(e.to);
    return a && b ? Math.abs(centre(a).x - centre(b).x) + Math.abs(centre(a).y - centre(b).y) : 0;
  };
  const list = input.edges.filter((e) => e.from !== e.to && boxOf(e.from) && boxOf(e.to)).sort((p, q) => (q.weight ?? 1) - (p.weight ?? 1) || span(p) - span(q));

  // Per edge: what it avoids, and the zone outlines it pays for crossing.
  const plan = new Map(
    list.map((e) => {
      const a = boxOf(e.from)!;
      const b = boxOf(e.to)!;
      const hf = holders(e.from);
      const ht = holders(e.to);
      const zoneSoft: SoftSegment[] = [];
      for (const [zid, z] of input.zones) {
        // Exactly one end inside: the route has to cross this outline (no price for that), but it
        // should not run along it.
        const mustCross = hf.has(zid) !== ht.has(zid);
        for (const [p, q] of outline(z)) zoneSoft.push({ a: p, b: q, cross: mustCross ? 0 : ROUTER_COSTS.zone, along: ROUTER_COSTS.zoneAlong });
      }
      // Nodes inside a zone end are obstacles too; nodes that are ends are not.
      const obstacles = [...input.nodes].filter(([id]) => id !== e.from && id !== e.to).map(([, n]) => n as Box);
      const ws = [...[...walls].filter(([zid]) => zid !== e.from && zid !== e.to).map(([, w]) => w), ...extraWalls].filter((w) => !overlaps(w, a) && !overlaps(w, b));
      return [e.id, { a, b, obstacles, walls: ws, zoneSoft }] as const;
    }),
  );

  const used = new Map<string, number>();
  const key = (id: string, side: Side) => `${id}|${side}`;
  const routes = new Map<string, { points: Point[]; cost: number; sides: [Side, Side] }>();
  const softOf = (points: readonly Point[]): SoftSegment[] => coreSegments(points).map((s) => ({ a: s.a, b: s.b, cross: ROUTER_COSTS.cross, along: ROUTER_COSTS.along }));
  const routeSoft = new Map<string, SoftSegment[]>();
  (input.fixed ?? []).forEach((r, i) => routeSoft.set(`\u0000fixed${i}`, softOf(r.points)));

  const route = (e: RouterEdge) => {
    const p = plan.get(e.id)!;
    const soft = [...p.zoneSoft];
    for (const [id, segs] of routeSoft) if (id !== e.id) soft.push(...segs);
    const slot = (end: "a" | "b", side: Side) => SLOTS[Math.min(used.get(key(end === "a" ? e.from : e.to, side)) ?? 0, SLOTS.length - 1)];
    const r = routeBetweenBoxes(p.a, p.b, p.obstacles, slot, { walls: p.walls, soft });
    return { points: r.points, cost: r.cost, sides: [r.startSide, r.endSide] as [Side, Side] };
  };
  const take = (e: RouterEdge, sides: [Side, Side], d: number) => {
    used.set(key(e.from, sides[0]), (used.get(key(e.from, sides[0])) ?? 0) + d);
    used.set(key(e.to, sides[1]), (used.get(key(e.to, sides[1])) ?? 0) + d);
  };
  /** A route's price against today's neighbours, for comparing an old route with a new one. */
  const priceOf = (e: RouterEdge, points: readonly Point[]): number => {
    const p = plan.get(e.id)!;
    const soft = [...p.zoneSoft];
    for (const [id, segs] of routeSoft) if (id !== e.id) soft.push(...segs);
    return pathPrice(points, soft);
  };

  for (const e of list) {
    const r = route(e);
    routes.set(e.id, r);
    routeSoft.set(e.id, softOf(r.points));
    take(e, r.sides, 1);
  }
  for (let pass = 0; pass < (opts.passes ?? 2); pass++) {
    let changed = false;
    for (const e of list) {
      if (now() - t0 > budget) break;
      const old = routes.get(e.id)!;
      take(e, old.sides, -1);
      const before = priceOf(e, old.points);
      const next = route(e);
      const after = priceOf(e, next.points);
      // Length and bends barely differ between candidates the search found; compare what matters.
      const keep = after + routeLengthBends(next.points) < before + routeLengthBends(old.points) - 1 ? next : old;
      if (keep === next) {
        changed = true;
        routes.set(e.id, next);
        routeSoft.set(e.id, softOf(next.points));
      }
      take(e, keep.sides, 1);
    }
    if (!changed) break;
  }

  const out: QRoute[] = list.map((e) => {
    const p = plan.get(e.id)!;
    const soft = [...p.zoneSoft];
    for (const [id, segs] of routeSoft) if (id !== e.id) soft.push(...segs);
    const points = straightenJogs(routes.get(e.id)!.points, p.a, p.b, [...p.obstacles, ...p.walls], soft);
    return { id: e.id, from: e.from, to: e.to, points, ...(e.label ? { label: e.label } : {}) };
  });
  return opts.tidy === false ? out : tidyRoutes({ nodes: input.nodes, zones: input.zones, routes: out });
}

/** Length plus 40 per bend (the search's own measure). */
function routeLengthBends(points: readonly Point[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  return n + 40 * Math.max(0, points.length - 2);
}

/** What a finished route pays for the soft segments it crosses or runs along. */
export function pathPrice(points: readonly Point[], soft: readonly SoftSegment[]): number {
  let c = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const h = Math.abs(a.y - b.y) < 0.5;
    for (const q of soft) {
      const qh = Math.abs(q.a.y - q.b.y) < 0.5;
      if (h === qh) {
        // Parallel: shared length within a few px.
        const off = h ? Math.abs(a.y - q.a.y) : Math.abs(a.x - q.a.x);
        if (off >= 7) continue;
        const lo = Math.max(h ? Math.min(a.x, b.x) : Math.min(a.y, b.y), h ? Math.min(q.a.x, q.b.x) : Math.min(q.a.y, q.b.y));
        const hi = Math.min(h ? Math.max(a.x, b.x) : Math.max(a.y, b.y), h ? Math.max(q.a.x, q.b.x) : Math.max(q.a.y, q.b.y));
        if (hi > lo) c += q.along * (hi - lo);
      } else {
        // Perpendicular: a proper crossing.
        const v = h ? q : { a, b };
        const w = h ? { a, b } : q;
        const x = v.a.x;
        const y = w.a.y;
        if (x > Math.min(w.a.x, w.b.x) + 0.5 && x < Math.max(w.a.x, w.b.x) - 0.5 && y > Math.min(v.a.y, v.b.y) + 0.5 && y < Math.max(v.a.y, v.b.y) - 0.5) c += q.cross;
      }
    }
  }
  return c;
}

/** A step up to this long between two parallel runs is removed when sliding a port along its side allows it. */
const JOG = 40;

const onSide = (p: Point, b: Box, margin: number): boolean => {
  const gap = ELBOW_GAP + 1;
  const nearX = p.x >= b.x - gap - 0.5 && p.x <= b.x + b.width + gap + 0.5;
  const nearY = p.y >= b.y - gap - 0.5 && p.y <= b.y + b.height + gap + 0.5;
  const alongX = p.x >= b.x + margin && p.x <= b.x + b.width - margin;
  const alongY = p.y >= b.y + margin && p.y <= b.y + b.height - margin;
  const onTopBottom = alongX && nearY && (Math.abs(p.y - (b.y - ELBOW_GAP)) < 1.5 || Math.abs(p.y - (b.y + b.height + ELBOW_GAP)) < 1.5);
  const onLeftRight = alongY && nearX && (Math.abs(p.x - (b.x - ELBOW_GAP)) < 1.5 || Math.abs(p.x - (b.x + b.width + ELBOW_GAP)) < 1.5);
  return onTopBottom || onLeftRight;
};

const hitsAny = (pts: readonly Point[], boxes: readonly Box[]): boolean => {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    for (const r of boxes) {
      const l = Math.min(a.x, b.x);
      const rr = Math.max(a.x, b.x);
      const t = Math.min(a.y, b.y);
      const bt = Math.max(a.y, b.y);
      if (rr > r.x + 1 && l < r.x + r.width - 1 && bt > r.y + 1 && t < r.y + r.height - 1) return true;
    }
  }
  return false;
};

/** Drop repeated points and points in the middle of a straight run. */
function simplify(pts: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) continue;
    out.push(p);
  }
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1];
    const b = out[i + 1];
    return !((Math.abs(a.x - p.x) < 0.5 && Math.abs(p.x - b.x) < 0.5) || (Math.abs(a.y - p.y) < 0.5 && Math.abs(p.y - b.y) < 0.5));
  });
}

/**
 * Remove small jogs (a step of a few px between two parallel runs): the part of the route on one
 * side of the step moves across by the step, which slides that end's port along its side. Kept
 * only when the port stays on the side (away from the corners) and the route stays clear.
 */
export function straightenJogs(points: readonly Point[], startBox: Box, endBox: Box, obstacles: readonly Box[], soft: readonly SoftSegment[] = []): Point[] {
  let pts = simplify(points);
  let price = soft.length ? pathPrice(pts, soft) : 0;
  for (let round = 0; round < 6; round++) {
    let changed = false;
    for (let i = 1; i + 2 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (len >= JOG || len < 0.5) continue;
      const d = { x: b.x - a.x, y: b.y - a.y };
      // Move the start part (points 0..i) by +d, or the end part (i+1..n) by -d.
      const tries = [
        pts.map((p, k) => (k <= i ? { x: p.x + d.x, y: p.y + d.y } : p)),
        pts.map((p, k) => (k >= i + 1 ? { x: p.x - d.x, y: p.y - d.y } : p)),
      ];
      for (const t of tries) {
        if (!onSide(t[0], startBox, 6) || !onSide(t[t.length - 1], endBox, 6)) continue;
        const s = simplify(t);
        if (hitsAny(s, obstacles)) continue;
        // Not at the price of crossing or lying along another arrow (the step may be a deliberate detour).
        const p = soft.length ? pathPrice(s, soft) : 0;
        if (p > price + 1e-6) continue;
        price = p;
        pts = s;
        changed = true;
        break;
      }
      if (changed) break;
    }
    if (!changed) break;
  }
  return pts;
}
