// An empty spot for a box inside a diagram (tests/freeSpot.test.ts): the legend goes into an empty
// corner of the diagram instead of below it, so the picture doesn't carry an empty band. Positions
// on a grid inside the bounds are tried; a spot must keep `margin` from every box and arrow
// segment; the one nearest a corner wins (bottom-right first on ties); `reach` keeps it at a corner.
import type { Box, Point } from "./geometry";

export interface FreeSpotInput {
  bounds: Box;
  boxes: readonly Box[];
  segments: readonly (readonly [Point, Point])[];
  width: number;
  height: number;
  margin?: number;
  step?: number;
  /** Only spots this close to a corner on both axes (a legend in a hole mid-canvas reads as clutter). */
  reach?: number;
}

const segHits = (a: Point, b: Point, r: Box) => {
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  return x2 >= r.x && x1 <= r.x + r.width && y2 >= r.y && y1 <= r.y + r.height;
};

export function freeSpot(o: FreeSpotInput): { x: number; y: number } | null {
  const m = o.margin ?? 24;
  const step = o.step ?? 16;
  const { bounds: b, width: w, height: h } = o;
  if (w + m > b.width || h + m > b.height) return null;
  const corners = [
    { x: b.x + b.width - w, y: b.y + b.height - h },
    { x: b.x, y: b.y + b.height - h },
    { x: b.x + b.width - w, y: b.y },
    { x: b.x, y: b.y },
  ];
  let best: { x: number; y: number; d: number } | null = null;
  for (let y = b.y; y <= b.y + b.height - h + 0.5; y += step) {
    for (let x = b.x; x <= b.x + b.width - w + 0.5; x += step) {
      const d = Math.min(...corners.map((c, i) => Math.hypot(c.x - x, c.y - y) + i * 0.01));
      if (best && d >= best.d) continue;
      if (o.reach !== undefined && !corners.some((c) => Math.abs(c.x - x) <= o.reach! && Math.abs(c.y - y) <= o.reach!)) continue;
      const r = { x: x - m, y: y - m, width: w + m * 2, height: h + m * 2 };
      if (o.boxes.some((q) => q.x < r.x + r.width && r.x < q.x + q.width && q.y < r.y + r.height && r.y < q.y + q.height)) continue;
      if (o.segments.some(([p, q]) => segHits(p, q, r))) continue;
      best = { x, y, d };
    }
  }
  // Snap to the exact corner edge the scan came close to.
  if (!best) return null;
  const sx = Math.abs(best.x + w - (b.x + b.width)) < step ? b.x + b.width - w : best.x;
  const sy = Math.abs(best.y + h - (b.y + b.height)) < step ? b.y + b.height - h : best.y;
  const r = { x: sx - m, y: sy - m, width: w + m * 2, height: h + m * 2 };
  const ok = !o.boxes.some((q) => q.x < r.x + r.width && r.x < q.x + q.width && q.y < r.y + r.height && r.y < q.y + q.height) && !o.segments.some(([p, q]) => segHits(p, q, r));
  return ok ? { x: sx, y: sy } : { x: best.x, y: best.y };
}
