// Closes up empty space after a layout (tests/compact.test.ts).
//
// ELK leaves gaps: a zone sized for a long layer elsewhere, an empty corner beside a short branch,
// a column pushed out by a node that has since moved. Compaction works bottom-up: inside each zone
// the items (nodes and child zones, a zone moving with everything in it) slide toward the zone's
// top-left, then the zone shrinks around them; then the same one level up. Items that line up (same
// centre across the axis: a column when sliding left, a row when sliding up) move together so the
// alignment the layout made survives. Nothing moves right or down, nothing gets closer than the gap.
// Arrows are routed again afterwards (the router), so ELK's routes are dropped.
import type { LayoutInput, LayoutResult } from "./layout";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CompactOptions {
  /** Space between items along the flow (between layers) and across it. */
  gapAlong: number;
  gapAcross: number;
}

const ALIGN = 3;

export function compactLayout(layout: LayoutResult, input: LayoutInput, o: CompactOptions): LayoutResult {
  const nodes = new Map([...layout.nodes].map(([id, b]) => [id, { ...b }]));
  const zones = new Map([...layout.zones].map(([id, b]) => [id, { ...b }]));
  const zoneIn = new Map((input.zones ?? []).map((z) => [z.id, z]));
  const pad = (z: string) => zoneIn.get(z)?.padding ?? input.zonePadding ?? 24;
  const childrenOf = (container: string | undefined) => [
    ...input.nodes.filter((n) => n.zone === container && nodes.has(n.id)).map((n) => ({ id: n.id, zone: false })),
    ...(input.zones ?? []).filter((z) => z.parent === container && zones.has(z.id)).map((z) => ({ id: z.id, zone: true })),
  ];
  const boxOf = (it: { id: string; zone: boolean }) => (it.zone ? zones.get(it.id)! : nodes.get(it.id)!);
  // Everything inside a zone moves with it.
  const shift = (it: { id: string; zone: boolean }, dx: number, dy: number) => {
    const b = boxOf(it);
    b.x += dx;
    b.y += dy;
    if (!it.zone) return;
    for (const c of childrenOf(it.id)) shift(c, dx, dy);
  };
  const horizontalFlow = (input.direction ?? "right") === "right" || input.direction === "left";

  const compactLevel = (container: string | undefined) => {
    const items = childrenOf(container);
    if (items.length < 2 && container === undefined) return;
    const zb = container ? zones.get(container)! : null;
    const t = container ? (zoneIn.get(container)?.titleHeight ?? 0) : 0;
    const startX = zb ? zb.x + pad(container!) : Math.min(...items.map((i) => boxOf(i).x));
    const startY = zb ? zb.y + t + pad(container!) : Math.min(...items.map((i) => boxOf(i).y));
    for (const axis of ["x", "y"] as const) {
      const gap = (axis === "x") === horizontalFlow ? o.gapAlong : o.gapAcross;
      const lo = (b: Box) => (axis === "x" ? b.x : b.y);
      const size = (b: Box) => (axis === "x" ? b.width : b.height);
      const crossLo = (b: Box) => (axis === "x" ? b.y : b.x);
      const crossSize = (b: Box) => (axis === "x" ? b.height : b.width);
      // Lines of items lined up along the axis (same start, centre or end: a column when sliding left).
      const lined = (a: Box, b: Box) => Math.abs(lo(a) - lo(b)) <= ALIGN || Math.abs(lo(a) + size(a) / 2 - lo(b) - size(b) / 2) <= ALIGN || Math.abs(lo(a) + size(a) - lo(b) - size(b)) <= ALIGN;
      const lines: { id: string; zone: boolean }[][] = [];
      for (const it of [...items].sort((a, b) => lo(boxOf(a)) - lo(boxOf(b)))) {
        const line = lines.find((l) => l.some((m) => lined(boxOf(m), boxOf(it))));
        if (line) line.push(it);
        else lines.push([it]);
      }
      lines.sort((a, b) => Math.min(...a.map((i) => lo(boxOf(i)))) - Math.min(...b.map((i) => lo(boxOf(i)))));
      const placed: Box[] = [];
      for (const line of lines) {
        let move = Infinity;
        for (const it of line) {
          const b = boxOf(it);
          let limit = axis === "x" ? startX : startY;
          for (const p of placed) {
            // Only items beside each other across the axis can collide (with the gap around them).
            if (crossLo(p) < crossLo(b) + crossSize(b) + o.gapAcross / 2 && crossLo(b) < crossLo(p) + crossSize(p) + o.gapAcross / 2) limit = Math.max(limit, lo(p) + size(p) + gap);
          }
          move = Math.min(move, lo(b) - limit);
        }
        if (move > 0.5 && Number.isFinite(move)) for (const it of line) shift(it, axis === "x" ? -move : 0, axis === "y" ? -move : 0);
        for (const it of line) placed.push({ ...boxOf(it) });
      }
    }
    // The zone shrinks around what it holds (keeping room for its title).
    if (zb && items.length) {
      const bs = items.map(boxOf);
      const right = Math.max(...bs.map((b) => b.x + b.width)) + pad(container!);
      const bottom = Math.max(...bs.map((b) => b.y + b.height)) + pad(container!);
      zb.width = Math.max(zoneIn.get(container!)?.minWidth ?? 0, right - zb.x);
      zb.height = Math.max(t + pad(container!) * 2, bottom - zb.y);
    }
  };

  // Innermost zones first, then their parents, then the top level.
  const depth = (id: string): number => {
    const p = zoneIn.get(id)?.parent;
    return p ? depth(p) + 1 : 1;
  };
  for (const z of [...(input.zones ?? [])].filter((z) => zones.has(z.id)).sort((a, b) => depth(b.id) - depth(a.id))) compactLevel(z.id);
  compactLevel(undefined);

  const all = [...nodes.values(), ...zones.values()];
  const x1 = Math.min(...all.map((b) => b.x));
  const y1 = Math.min(...all.map((b) => b.y));
  const bounds = all.length ? { x: x1, y: y1, width: Math.max(...all.map((b) => b.x + b.width)) - x1, height: Math.max(...all.map((b) => b.y + b.height)) - y1 } : layout.bounds;
  return { ...layout, nodes, zones, edges: new Map(), bounds };
}
