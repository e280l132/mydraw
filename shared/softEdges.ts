// Which arrows may be left out of the layered layout (tests/softEdges.test.ts).
//
// ELK layers every arrow: a side arrow (DNS lookups, monitoring, async notifications) pulls its
// target a layer further down the flow, and the main path then has to loop around whatever got in
// between (homelab: Clients -> Pi-hole put the Servers zone under the Clients zone, so Core switch ->
// Servers went the long way round). A "loose" layout candidate is laid out without these arrows; the
// router still draws them, and the quality score decides which layout wins.

export interface SoftEdgeInput {
  id: string;
  from: string;
  to: string;
  /** How loose the arrow is (0 = part of the flow): dotted 3, dashed 2, secondary 1; never primary. Loosest go first. */
  soft: number;
}

/**
 * Soft arrows that can be dropped from layering while every node stays connected to the rest as
 * before (through other arrows or the zones it sits in). Bridges stay: an arrow that alone ties a
 * node to the diagram also places it.
 */
export function droppableEdges(nodes: readonly { id: string; zone?: string }[], zones: readonly { id: string; parent?: string }[], edges: readonly SoftEdgeInput[]): Set<string> {
  const ids = [...nodes.map((n) => n.id), ...zones.map((z) => z.id)];
  const components = (skip: ReadonlySet<string>): number => {
    const up = new Map(ids.map((i) => [i, i]));
    const find = (i: string): string => {
      let r = i;
      while (up.get(r) !== r) r = up.get(r)!;
      up.set(i, r);
      return r;
    };
    const join = (a: string | undefined, b: string | undefined) => {
      if (!a || !b || !up.has(a) || !up.has(b)) return;
      up.set(find(a), find(b));
    };
    for (const n of nodes) join(n.id, n.zone);
    for (const z of zones) join(z.id, z.parent);
    for (const e of edges) if (!skip.has(e.id)) join(e.from, e.to);
    return new Set(nodes.map((n) => find(n.id))).size;
  };
  const base = components(new Set());
  const out = new Set<string>();
  // Loosest first; among equals the later ones (side arrows are usually listed after the flow).
  const order = edges.map((e, i) => ({ e, i })).filter((x) => x.e.soft > 0).sort((a, b) => b.e.soft - a.e.soft || b.i - a.i);
  for (const { e } of order) {
    out.add(e.id);
    if (components(out) > base) out.delete(e.id);
  }
  return out;
}
