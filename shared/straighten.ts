// Line nodes up with their neighbours after the layout (pure; tests/straighten.test.ts).
//
// ELK places nodes layer by layer; zones (compound nodes) break its straightening, so arrows
// between nodes that could sit level get two bends. Here each node may slide across the flow
// (vertically in a left-to-right diagram) to the level of a neighbour, when it stays inside its
// zone's content area, keeps clear of the other nodes and zones, and the arrows it has then line
// up better. Greedy, a few sweeps, deterministic. Zones keep their boxes.
import type { Box } from "./geometry";
import type { LayoutInput, LayoutResult } from "./layout";

const GAP = 24;
const ALIGNED = 2;

export interface StraightenOptions {
  /** Ids that must not move (pinned). */
  fixed?: ReadonlySet<string>;
  /** Weight per edge id (main path 2, normal 1, secondary 0.5). */
  weight?: (edgeId: string) => number;
  /** Zone padding and title heights, as the layout used them. */
  zonePad?: number;
}

const overlaps = (a: Box, b: Box, m = 0) => a.x < b.x + b.width + m && b.x < a.x + a.width + m && a.y < b.y + b.height + m && b.y < a.y + a.height + m;

/**
 * Slide nodes across the flow to line them up with their neighbours. Returns the new layout (zones
 * and edges unchanged; edge routes must be made again) and how many nodes moved.
 */
export function straightenLayout(layout: LayoutResult, input: LayoutInput, o: StraightenOptions = {}): { layout: LayoutResult; moved: number } {
  const horizontal = (input.direction ?? "right") === "right" || input.direction === "left";
  const pad = o.zonePad ?? input.zonePadding ?? 24;
  const nodes = new Map([...layout.nodes].map(([id, b]) => [id, { ...b }]));
  const zoneOf = new Map(input.nodes.map((n) => [n.id, n.zone]));
  const zoneIn = new Map((input.zones ?? []).map((z) => [z.id, z]));
  const parentOf = (z: string) => zoneIn.get(z)?.parent;
  const edges = (input.edges ?? []).filter((e) => nodes.has(e.from) && nodes.has(e.to) && e.from !== e.to);
  const w = (id: string) => o.weight?.(id) ?? 1;
  const across = (b: Box) => (horizontal ? b.y + b.height / 2 : b.x + b.width / 2);
  const along = (b: Box) => (horizontal ? { lo: b.x, hi: b.x + b.width } : { lo: b.y, hi: b.y + b.height });

  /** The area a node of zone z may occupy: the zone's box minus padding and title. */
  const areaOf = (z: string | undefined): Box | null => {
    if (!z) return null;
    const b = layout.zones.get(z);
    const zi = zoneIn.get(z);
    if (!b || !zi) return null;
    const top = zi.titleHeight + pad / 2;
    return { x: b.x + pad / 2, y: b.y + top, width: b.width - pad, height: b.height - top - pad / 2 };
  };
  /** Zones a node must stay out of: every zone that is not its own or an ancestor of it. */
  const ancestors = (z: string | undefined) => {
    const out = new Set<string>();
    for (let p = z; p && !out.has(p); p = parentOf(p)) out.add(p);
    return out;
  };

  const cost = (id: string, box: Box): number => {
    let c = 0;
    for (const e of edges) {
      if (e.from !== id && e.to !== id) continue;
      const other = nodes.get(e.from === id ? e.to : e.from)!;
      // Only arrows between nodes that are apart along the flow can be straight.
      const a = along(box);
      const b = along(other);
      if (a.hi + 8 > b.lo && b.hi + 8 > a.lo) continue;
      const d = Math.abs(across(box) - across(other));
      c += w(e.id) * (d < ALIGNED ? 0 : 40 + Math.min(d, 400) * 0.05);
    }
    return c;
  };
  const fits = (id: string, box: Box): boolean => {
    const z = zoneOf.get(id);
    const area = areaOf(z);
    const outer = area ?? layout.bounds;
    if (!area && (box.x < outer.x - 0.5 || box.y < outer.y - 0.5 || box.x + box.width > outer.x + outer.width + 0.5 || box.y + box.height > outer.y + outer.height + 0.5)) return false;
    if (area && (box.x < area.x - 0.5 || box.y < area.y - 0.5 || box.x + box.width > area.x + area.width + 0.5 || box.y + box.height > area.y + area.height + 0.5)) return false;
    for (const [oid, ob] of nodes) if (oid !== id && overlaps(box, ob, GAP)) return false;
    const mine = ancestors(z);
    for (const [zid, zb] of layout.zones) if (!mine.has(zid) && overlaps(box, zb, GAP / 2)) return false;
    return true;
  };

  const degree = (id: string) => edges.filter((e) => e.from === id || e.to === id).length;
  const moved = new Set<string>();
  for (let sweep = 0; sweep < 4; sweep++) {
    let changed = false;
    // Heaviest-connected nodes first: they anchor the others.
    const order = [...nodes.keys()].filter((id) => !o.fixed?.has(id)).sort((p, q) => edges.filter((e) => e.from === q || e.to === q).length - edges.filter((e) => e.from === p || e.to === p).length || (p < q ? -1 : 1));
    for (const id of order) {
      const box = nodes.get(id)!;
      const now = cost(id, box);
      if (now === 0) continue;
      // Neighbours with no other arrow that sit level with this node ride along (a user in front of
      // a load balancer): the node can then line up with its fan without leaving them crooked.
      const riders = edges
        .filter((e) => e.from === id || e.to === id)
        .map((e) => (e.from === id ? e.to : e.from))
        .filter((r) => !o.fixed?.has(r) && degree(r) === 1 && Math.abs(across(nodes.get(r)!) - across(box)) < ALIGNED);
      const groupCost = () => cost(id, nodes.get(id)!) + riders.reduce((a, r) => a + cost(r, nodes.get(r)!), 0);
      const shiftBox = (b: Box, d: number) => (horizontal ? { ...b, y: b.y + d } : { ...b, x: b.x + d });
      let best = { shift: 0, c: now + riders.reduce((a, r) => a + cost(r, nodes.get(r)!), 0) };
      for (const e of edges) {
        if (e.from !== id && e.to !== id) continue;
        const other = nodes.get(e.from === id ? e.to : e.from)!;
        const shift = across(other) - across(box);
        if (Math.abs(shift) < ALIGNED) continue;
        for (const group of riders.length ? [[], riders] : [[]]) {
          if (group.includes(e.from === id ? e.to : e.from)) continue;
          const saved = group.map((r) => [r, nodes.get(r)!] as const);
          for (const [r, b] of saved) nodes.set(r, shiftBox(b, shift));
          const cand = shiftBox(box, shift);
          const ok = fits(id, cand) && saved.every(([r]) => fits(r, nodes.get(r)!));
          let c = Infinity;
          if (ok) {
            nodes.set(id, cand);
            c = groupCost();
            nodes.set(id, box);
          }
          for (const [r, b] of saved) nodes.set(r, b);
          if (c < best.c - 1e-6) best = { shift, c, group } as typeof best & { group: string[] };
        }
      }
      if (best.shift) {
        nodes.set(id, shiftBox(box, best.shift));
        moved.add(id);
        for (const r of (best as { group?: string[] }).group ?? []) {
          nodes.set(r, shiftBox(nodes.get(r)!, best.shift));
          moved.add(r);
        }
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { layout: { ...layout, nodes }, moved: moved.size };
}
