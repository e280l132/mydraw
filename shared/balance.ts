// Centres nodes over what they feed (pure; tests/balance.test.ts).
//
// ELK's layered layout packs every layer toward one edge, so a spine (internet -> firewall -> switch)
// ends up hugging the left of a wide row of zones below it, and a load balancer sits at the top of
// the column of servers it feeds. Here each node slides across the flow to the middle of its fan:
// the span of the nodes and zones its arrows lead to (or, when fewer than two leave it, the span
// of two or more that lead to it). Downstream nodes go first, so a chain above a fan follows its
// last node. When the middle is not free (another node or zone in the way), the node goes as far
// toward it as is clear; then a chain hanging off a node (queue -> worker -> mail service) lines
// up with it. Nodes stay inside their zone's content area (top level: the layout's
// bounds); zones keep their boxes. The caller routes the arrows again and keeps the result only when
// the diagram measures about as well (web/src/agent/diagram.ts, BALANCE_BONUS).
import type { Box } from "./geometry";
import type { LayoutInput, LayoutResult } from "./layout";

const GAP = 24;
const MIN_MOVE = 6;

export interface BalanceOptions {
  /** Ids that must not move (pinned). */
  fixed?: ReadonlySet<string>;
  /** Zone padding, as the layout used it. */
  zonePad?: number;
}

const overlaps = (a: Box, b: Box, m = 0) => a.x < b.x + b.width + m && b.x < a.x + a.width + m && a.y < b.y + b.height + m && b.y < a.y + a.height + m;

export function balanceLayout(layout: LayoutResult, input: LayoutInput, o: BalanceOptions = {}): { layout: LayoutResult; moved: number } {
  const horizontal = (input.direction ?? "right") === "right" || input.direction === "left";
  const pad = o.zonePad ?? input.zonePadding ?? 24;
  const nodes = new Map([...layout.nodes].map(([id, b]) => [id, { ...b }]));
  const zoneOf = new Map(input.nodes.map((n) => [n.id, n.zone]));
  const zoneIn = new Map((input.zones ?? []).map((z) => [z.id, z]));
  const boxOf = (id: string): Box | undefined => nodes.get(id) ?? layout.zones.get(id);
  const edges = (input.edges ?? []).filter((e) => e.from !== e.to && boxOf(e.from) && boxOf(e.to));
  const across = (b: Box) => (horizontal ? b.y + b.height / 2 : b.x + b.width / 2);
  const crossLo = (b: Box) => (horizontal ? b.y : b.x);
  const crossHi = (b: Box) => (horizontal ? b.y + b.height : b.x + b.width);
  const alongLo = (b: Box) => (horizontal ? b.x : b.y);
  const alongHi = (b: Box) => (horizontal ? b.x + b.width : b.y + b.height);
  const reversed = input.direction === "left" || input.direction === "up";
  /** b lies ahead of a along the flow (apart, not side by side). */
  const ahead = (a: Box, b: Box) => (reversed ? alongHi(b) <= alongLo(a) : alongLo(b) >= alongHi(a));

  const areaOf = (z: string | undefined): Box => {
    const b = z ? layout.zones.get(z) : undefined;
    const zi = z ? zoneIn.get(z) : undefined;
    if (!b || !zi) return layout.bounds;
    const top = zi.titleHeight + pad / 2;
    return { x: b.x + pad / 2, y: b.y + top, width: b.width - pad, height: b.height - top - pad / 2 };
  };
  const ancestors = (z: string | undefined) => {
    const out = new Set<string>();
    for (let p = z; p && !out.has(p); p = zoneIn.get(p)?.parent) out.add(p);
    return out;
  };
  const fits = (id: string, box: Box): boolean => {
    const z = zoneOf.get(id);
    const area = areaOf(z);
    if (box.x < area.x - 0.5 || box.y < area.y - 0.5 || box.x + box.width > area.x + area.width + 0.5 || box.y + box.height > area.y + area.height + 0.5) return false;
    for (const [oid, ob] of nodes) if (oid !== id && overlaps(box, ob, GAP)) return false;
    const mine = ancestors(z);
    for (const [zid, zb] of layout.zones) if (!mine.has(zid) && overlaps(box, zb, GAP / 2)) return false;
    return true;
  };
  const shiftBox = (b: Box, d: number): Box => (horizontal ? { ...b, y: b.y + d } : { ...b, x: b.x + d });

  // Downstream first: a chain above a fan follows the node at its end.
  const order = [...nodes.keys()].filter((id) => !o.fixed?.has(id)).sort((p, q) => (reversed ? -1 : 1) * (alongLo(nodes.get(q)!) - alongLo(nodes.get(p)!)) || (p < q ? -1 : 1));
  let moved = 0;
  const centred = new Set<string>();
  for (const id of order) {
    const box = nodes.get(id)!;
    const outs = edges.filter((e) => e.from === id).map((e) => boxOf(e.to)!).filter((b) => ahead(box, b));
    const ins = edges.filter((e) => e.to === id).map((e) => boxOf(e.from)!).filter((b) => ahead(b, box));
    // A fan out wins; else a fan in (a queue fed by two services); else the one node it leads to.
    const fan = outs.length >= 2 ? outs : ins.length >= 2 ? ins : outs;
    if (!fan.length) continue;
    const mid = (Math.min(...fan.map(crossLo)) + Math.max(...fan.map(crossHi))) / 2;
    const want = mid - across(box);
    if (Math.abs(want) < MIN_MOVE) continue;
    // The whole way when it is clear, else the furthest clear point toward it.
    let done = false;
    for (const f of [1, 0.875, 0.75, 0.625, 0.5, 0.375, 0.25]) {
      const d = Math.round(want * f);
      if (Math.abs(d) < MIN_MOVE) break;
      const cand = shiftBox(box, d);
      if (!fits(id, cand)) continue;
      nodes.set(id, cand);
      done = true;
      break;
    }
    if (done) {
      moved++;
      centred.add(id);
    }
  }
  // Then upstream first: a chain that leaves a node with nothing else leaving it (queue -> worker
  // -> mail service) lines up with that node, wherever it went.
  for (const id of [...order].reverse()) {
    const box = nodes.get(id)!;
    const ins = edges.filter((e) => e.to === id);
    const outs = edges.filter((e) => e.from === id);
    if (centred.has(id) || ins.length !== 1 || outs.length > 1 || !nodes.has(ins[0].from)) continue;
    const pred = nodes.get(ins[0].from)!;
    if (edges.filter((e) => e.from === ins[0].from).length !== 1 || !ahead(pred, box)) continue;
    const want = across(pred) - across(box);
    if (Math.abs(want) < MIN_MOVE) continue;
    const cand = shiftBox(box, want);
    if (!fits(id, cand)) continue;
    nodes.set(id, cand);
    moved++;
  }
  return { layout: { ...layout, nodes }, moved };
}
