// Arrow emphasis for build_diagram (pure; tests/edgeInference.test.ts). When a spec says nothing
// about arrow weights, the main path should still stand out: the longest chain of arrows from an
// entry point (users, internet, DNS) to a data store becomes "primary", and arrows to or from
// monitoring / management nodes become "secondary". A spec that sets any weight (on an edge or a
// kind) is left alone: the author decided.
import type { NodeRole } from "./nodeRoles";
import type { EdgeWeight, KindStyle } from "./diagramLook";

export interface EmphasisEdge {
  id?: string;
  from: string;
  to: string;
  weight?: EdgeWeight;
  kind?: string;
}

/** Words in an edge's kind that make it a side path (secondary) rather than the main one. */
const SIDE_KIND = /\b(monitor(ing)?|metrics?|logs?|logging|manage(ment)?|admin|backup|telemetry|alert(s|ing)?|audit|health)\b/i;
const START: ReadonlySet<NodeRole> = new Set(["entry"]);
const END: ReadonlySet<NodeRole> = new Set(["data", "storage", "queue"]);
const SIDE: ReadonlySet<NodeRole> = new Set(["monitoring"]);
/** Cap on path search steps: big diagrams keep what was found by then. */
const MAX_STEPS = 20_000;

/**
 * Weights to add: edge id -> weight. Empty when the spec already sets a weight anywhere or has
 * fewer than 3 edges. `roleOf` gives each node id's role (zones have none).
 */
export function inferEdgeWeights(edges: readonly EmphasisEdge[], roleOf: (id: string) => NodeRole | null, kinds: Readonly<Record<string, KindStyle>> = {}): Map<string, EdgeWeight> {
  const out = new Map<string, EdgeWeight>();
  if (edges.length < 3) return out;
  if (edges.some((e) => e.weight) || Object.values(kinds).some((k) => k.weight)) return out;
  const side = (e: EmphasisEdge) => SIDE.has(roleOf(e.from) as NodeRole) || SIDE.has(roleOf(e.to) as NodeRole) || (!!e.kind && SIDE_KIND.test(e.kind));
  for (const e of edges) if (e.id && side(e)) out.set(e.id, "secondary");

  // Longest simple path over the main (non-side) arrows, from an entry point (else a node nothing
  // points to) to a data store (else wherever it ends).
  const main = edges.filter((e) => e.id && !out.has(e.id));
  const next = new Map<string, EmphasisEdge[]>();
  const incoming = new Set<string>();
  for (const e of main) {
    next.set(e.from, [...(next.get(e.from) ?? []), e]);
    incoming.add(e.to);
  }
  const nodes = [...new Set(main.flatMap((e) => [e.from, e.to]))];
  let starts = nodes.filter((n) => START.has(roleOf(n) as NodeRole));
  if (!starts.length) starts = nodes.filter((n) => !incoming.has(n));
  if (!starts.length) return out;
  let best: EmphasisEdge[] = [];
  let bestEndsWell = false;
  let steps = 0;
  const seen = new Set<string>();
  const path: EmphasisEdge[] = [];
  const walk = (at: string) => {
    if (++steps > MAX_STEPS) return;
    const endsWell = END.has(roleOf(at) as NodeRole);
    // A path that reaches a data store beats a longer one that doesn't.
    if (path.length && ((endsWell && !bestEndsWell) || (endsWell === bestEndsWell && path.length > best.length))) {
      best = [...path];
      bestEndsWell = endsWell;
    }
    seen.add(at);
    for (const e of next.get(at) ?? []) {
      if (seen.has(e.to)) continue;
      path.push(e);
      walk(e.to);
      path.pop();
    }
    seen.delete(at);
  };
  for (const s of starts) walk(s);
  // A single arrow is not a "main path" worth thickening.
  if (best.length >= 2) for (const e of best) out.set(e.id!, "primary");
  return out;
}
