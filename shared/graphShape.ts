// What shape a diagram's graph has (pure; tests/graphShape.test.ts), so build_diagram can also try
// the layout that suits it when the spec names neither a type nor an algorithm: a hub with spokes
// reads best radially, a ring of steps on a circle, a branching hierarchy as a tree. Conservative on
// purpose: a plain chain or a typical architecture (entry -> ... -> data, with side arrows) is
// "general" and keeps the layered flow.
import type { LayoutAlgorithm } from "./layout";

export type GraphShape = "tree" | "hub" | "cycle" | "general";

export interface ShapeInput {
  nodes: readonly { id: string }[];
  edges: readonly { from: string; to: string }[];
}

export function classifyGraph(g: ShapeInput): GraphShape {
  const ids = new Set(g.nodes.map((n) => n.id));
  const edges = g.edges.filter((e) => e.from !== e.to && ids.has(e.from) && ids.has(e.to));
  const n = ids.size;
  if (n < 5 || !edges.length) return "general";
  const deg = new Map<string, number>();
  const outs = new Map<string, number>();
  const ins = new Map<string, number>();
  for (const e of edges) {
    deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
    deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
    outs.set(e.from, (outs.get(e.from) ?? 0) + 1);
    ins.set(e.to, (ins.get(e.to) ?? 0) + 1);
  }
  // Hub: one node on most edges with many spokes, the spokes barely linked to each other.
  const [hub, hubDeg] = [...deg].sort((a, b) => b[1] - a[1])[0];
  const others = edges.filter((e) => e.from !== hub && e.to !== hub).length;
  if (hubDeg >= 5 && hubDeg >= edges.length * 0.75 && others <= Math.max(1, hubDeg / 4)) return "hub";
  // Cycle: every node one in, one out, all on one ring.
  if (edges.length === n && [...ids].every((id) => ins.get(id) === 1 && outs.get(id) === 1)) {
    const next = new Map(edges.map((e) => [e.from, e.to]));
    const start = [...ids][0];
    let cur = start;
    let steps = 0;
    do {
      cur = next.get(cur)!;
      steps++;
    } while (cur !== start && steps <= n);
    if (steps === n) return "cycle";
  }
  // Tree: one root, every other node exactly one parent, all reached, and it actually branches
  // (two or more nodes with two or more children), so a chain stays a flow.
  const roots = [...ids].filter((id) => !ins.get(id));
  const branching = [...outs.values()].filter((c) => c >= 2).length;
  if (roots.length === 1 && edges.length === n - 1 && [...ids].every((id) => id === roots[0] || ins.get(id) === 1) && branching >= 2) return "tree";
  return "general";
}

/** The layout a shape suggests (none for a general graph). */
export function algorithmForShape(shape: GraphShape): LayoutAlgorithm | null {
  return shape === "tree" ? "orgchart" : shape === "hub" ? "radial" : shape === "cycle" ? "circle" : null;
}
