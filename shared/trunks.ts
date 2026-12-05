// Fan-out trunks (tests/trunks.test.ts): a node with three or more arrows of the same look leaving
// one side gets one shared stem, a bus line across the flow and a short branch into each target,
// the way network and architecture diagrams draw a switch or a load balancer feeding its targets,
// instead of a bundle of parallel lines that each jog on their own.
//
// It works on finished routes: each arrow must leave the source from that side and enter its target
// head-on from the far side of the bus. Arrows with labels stay as they are (a label on a shared
// trunk would say nothing about which branch it means). Nothing changes unless every new segment
// stays clear of the other nodes and of zone titles; the caller keeps the result only when the
// diagram measures no worse (measureQuality does not count arrows of one source sharing a trunk).
import { runsCross, segmentsOf, type QRoute } from "./diagramQuality";
import type { Box, Point } from "./geometry";

export interface TrunkInput {
  nodes: ReadonlyMap<string, Box>;
  /** Boxes arrows must not cross (zone titles). */
  walls?: readonly Box[];
  routes: readonly QRoute[];
  /** Arrows bundle only with arrows of the same look (kind, weight, colour). */
  look?: (id: string) => string;
}

export const TRUNK_MIN = 3;
const CLEAR = 4;
const MIN_RUN = 28;
const EPS = 0.5;

type Side = "right" | "left" | "down" | "up";
/** Local frame: u along the way out of the source side, v across it. */
const frames: Record<Side, { to: (p: Point) => Point; from: (p: Point) => Point }> = {
  right: { to: (p) => ({ x: p.x, y: p.y }), from: (p) => ({ x: p.x, y: p.y }) },
  left: { to: (p) => ({ x: -p.x, y: p.y }), from: (p) => ({ x: -p.x, y: p.y }) },
  down: { to: (p) => ({ x: p.y, y: p.x }), from: (p) => ({ x: p.y, y: p.x }) },
  up: { to: (p) => ({ x: -p.y, y: p.x }), from: (p) => ({ x: p.y, y: -p.x }) },
};

/** The way an arrow's last segment travels into its target. */
function entrySide(points: readonly Point[]): Side | null {
  const p = points[points.length - 2];
  const q = points[points.length - 1];
  if (!p || !q) return null;
  if (Math.abs(p.y - q.y) < EPS) return q.x > p.x ? "right" : q.x < p.x ? "left" : null;
  if (Math.abs(p.x - q.x) < EPS) return q.y > p.y ? "down" : q.y < p.y ? "up" : null;
  return null;
}

const hits = (a: Point, b: Point, box: Box) => {
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  return x2 > box.x - CLEAR && x1 < box.x + box.width + CLEAR && y2 > box.y - CLEAR && y1 < box.y + box.height + CLEAR;
};

/** Routes with fan-outs drawn as trunks; the same array (by content) when nothing qualified. */
export function bundleFanouts(input: TrunkInput): { routes: QRoute[]; trunks: number } {
  const out = new Map(input.routes.map((r) => [r.id, r]));
  const look = input.look ?? (() => "");
  let trunks = 0;
  // Arrows of one source and one look.
  const groups = new Map<string, QRoute[]>();
  for (const r of input.routes) {
    if (!input.nodes.has(r.from) || !input.nodes.has(r.to) || r.label || r.endLabels?.length || r.points.length < 2) continue;
    const k = `${r.from}|${look(r.id)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const SIDES: Side[] = ["right", "down", "left", "up"];
  for (const rs of groups.values()) {
    if (rs.length < TRUNK_MIN) continue;
    const s = input.nodes.get(rs[0].from)!;
    // Per side: the arrows whose targets lie beyond it (far enough for a bus between).
    const plans = SIDES.map((side) => {
      const f = frames[side];
      const lo = (b: Box) => {
        const c = [f.to({ x: b.x, y: b.y }), f.to({ x: b.x + b.width, y: b.y + b.height })];
        return { u1: Math.min(c[0].x, c[1].x), u2: Math.max(c[0].x, c[1].x), v1: Math.min(c[0].y, c[1].y), v2: Math.max(c[0].y, c[1].y) };
      };
      const sb = lo(s);
      const members = rs.filter((r) => lo(input.nodes.get(r.to)!).u1 - sb.u2 >= MIN_RUN * 2);
      const already = members.filter((r) => entrySide(r.points) === side).length;
      return { side, f, lo, sb, members, already };
    }).sort((a, b) => b.members.length - a.members.length || b.already - a.already);
    const plan = plans[0];
    if (plan.members.length < TRUNK_MIN || plan.already === 0) continue;
    const { side, f, lo, sb, members } = plan;
    // The gap arrows keep from boxes, measured on one that already enters this way.
    const ref = members.find((r) => entrySide(r.points) === side)!;
    const gap = Math.max(0, Math.min(12, lo(input.nodes.get(ref.to)!).u1 - f.to(ref.points[ref.points.length - 1]).x));
    const ends = members.map((r) => {
      const t = lo(input.nodes.get(r.to)!);
      if (entrySide(r.points) === side) {
        const e = f.to(r.points[r.points.length - 1]);
        return { r, u: e.x, v: e.y };
      }
      return { r, u: t.u1 - gap, v: Math.round((t.v1 + t.v2) / 2) };
    });
    // The stem leaves the middle of the side, or lines up with a target it can reach straight.
    const mid = (sb.v1 + sb.v2) / 2;
    const straight = ends.filter((e) => e.v > sb.v1 + 8 && e.v < sb.v2 - 8).sort((a, b) => Math.abs(a.v - mid) - Math.abs(b.v - mid))[0];
    const vStem = straight ? straight.v : mid;
    const uOut = sb.u2;
    const near = Math.min(...ends.map((e) => e.u));
    const others = [...input.nodes].filter(([id]) => id !== rs[0].from && !members.some((r) => r.to === id)).map(([, b]) => b);
    const blocks = [...others, ...(input.walls ?? [])];
    const targets = new Map(members.map((r) => [r.to, input.nodes.get(r.to)!]));
    const build = (bus: number) =>
      ends.map(({ r, u, v }) => {
        const o = uOut + gap;
        const pts = Math.abs(v - vStem) < EPS ? [{ x: o, y: vStem }, { x: u, y: v }] : [{ x: o, y: vStem }, { x: bus, y: vStem }, { x: bus, y: v }, { x: u, y: v }];
        return { ...r, points: pts.map(f.from) };
      });
    const clear = (cand: QRoute[]) =>
      cand.every((r) => {
        for (let i = 1; i < r.points.length; i++) {
          const a = r.points[i - 1];
          const b = r.points[i];
          if (blocks.some((x) => hits(a, b, x))) return false;
          // A branch passes no other target of the fan-out.
          for (const [id, t] of targets) if (id !== r.to && hits(a, b, t)) return false;
        }
        return true;
      });
    // The bus nearer the targets reads as one line splitting; fall back toward the source. Among
    // clear positions, the one crossing the fewest other arrows.
    const span = near - uOut;
    const rest = input.routes.filter((r) => !members.includes(r)).flatMap((r) => segmentsOf(out.get(r.id)!.points));
    let best: { cand: QRoute[]; cost: number } | null = null;
    for (const [i, at] of [0.6, 0.5, 0.75, 0.35, 0.85, 0.2].entries()) {
      const bus = Math.round(uOut + Math.max(MIN_RUN, Math.min(span - MIN_RUN, span * at)));
      const cand = build(bus);
      if (!clear(cand)) continue;
      const crossings = cand.reduce((n, r) => n + segmentsOf(r.points).reduce((m, p) => m + rest.filter((q) => runsCross(p, q)).length, 0), 0);
      const cost = crossings * 10 + i;
      if (!best || cost < best.cost) best = { cand, cost };
    }
    if (best) {
      for (const r of best.cand) out.set(r.id, r);
      trunks++;
    }
  }
  return { routes: input.routes.map((r) => out.get(r.id)!), trunks };
}
