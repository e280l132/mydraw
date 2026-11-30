// Labels at both arrow ends (plan-upgrades item 25): `eth0`, `port 12`, `1..*` near an arrow's start
// or end, beside the arrow. They are real free text elements (exports, search and other apps see them)
// carrying customData.mydrawEndLabelOf = {arrow, end}; like step badges (shared/stepBadges.ts) they
// are put back beside their arrow whenever it moves (executor commit(), App's onChange) and deleted
// with it. Pure: tested in tests/endLabels.test.ts.

export type ArrowEnd = "start" | "end";
export const END_LABEL_KEY = "mydrawEndLabelOf";
/** Distance along the arrow from its end to the label's near edge. */
export const END_LABEL_ALONG = 14;
/** Distance from the arrow line to the label's near edge. */
export const END_LABEL_ASIDE = 10;
export const END_LABEL_FONT_SIZE = 14;

export interface EndLabelRef {
  arrow: string;
  end: ArrowEnd;
}

interface Point {
  x: number;
  y: number;
}

export interface EndLabelEl {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  points?: readonly (readonly [number, number])[];
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  customData?: Record<string, unknown> | null;
}

/** The {arrow, end} a text belongs to, or null. */
export function endLabelRef(el: { customData?: Record<string, unknown> | null }): EndLabelRef | null {
  const r = el.customData?.[END_LABEL_KEY] as { arrow?: unknown; end?: unknown } | undefined;
  if (!r || typeof r.arrow !== "string" || (r.end !== "start" && r.end !== "end")) return null;
  return { arrow: r.arrow, end: r.end };
}

const abs = (a: EndLabelEl): Point[] => (a.points ?? []).map(([px, py]) => ({ x: a.x + px, y: a.y + py }));

/** The end point and the unit direction pointing from it into the arrow. */
function endFrame(points: readonly Point[], end: ArrowEnd): { p: Point; d: Point } | null {
  if (points.length < 2) return null;
  const pts = end === "start" ? points : [...points].reverse();
  const p = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - p.x;
    const dy = pts[i].y - p.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.5) return { p, d: { x: dx / len, y: dy / len } };
  }
  return null;
}

/** The normal of `d` on side +1: above a horizontal run, right of a vertical one. */
function normal(d: Point, side: 1 | -1): Point {
  // Left normal (-dy, dx); make side +1 point up (y < 0) or, for vertical runs, right (x > 0).
  let n = { x: -d.y, y: d.x };
  if (n.y > 1e-6 || (Math.abs(n.y) <= 1e-6 && n.x < 0)) n = { x: -n.x, y: -n.y };
  return side === 1 ? n : { x: -n.x, y: -n.y };
}

/**
 * The point beside the arrow, `along` px from its `end` and `aside` px off the line on `side`
 * (+1 = above a horizontal run / right of a vertical one), where a label's near corner goes.
 */
export function endLabelPoint(points: readonly Point[], end: ArrowEnd, along = END_LABEL_ALONG, aside = END_LABEL_ASIDE, side: 1 | -1 = 1): Point | null {
  const f = endFrame(points, end);
  if (!f) return null;
  const n = normal(f.d, side);
  return { x: f.p.x + f.d.x * along + n.x * aside, y: f.p.y + f.d.y * along + n.y * aside };
}

/** Centre of a w x h label at `end` on `side`: its near edges `along` / `aside` from the end and the line. */
export function endLabelCenter(points: readonly Point[], end: ArrowEnd, size: { width: number; height: number }, side: 1 | -1, along = END_LABEL_ALONG, aside = END_LABEL_ASIDE): Point | null {
  const f = endFrame(points, end);
  if (!f) return null;
  const n = normal(f.d, side);
  const extD = (Math.abs(f.d.x) * size.width) / 2 + (Math.abs(f.d.y) * size.height) / 2;
  const extN = (Math.abs(n.x) * size.width) / 2 + (Math.abs(n.y) * size.height) / 2;
  return { x: f.p.x + f.d.x * (along + extD) + n.x * (aside + extN), y: f.p.y + f.d.y * (along + extD) + n.y * (aside + extN) };
}

/**
 * The side away from the attached shape: the shape's centre lies on the other side of the arrow's
 * end run. When the run points straight out of the centre, +1 (above / right).
 */
export function awaySide(points: readonly Point[], end: ArrowEnd, shapeCenter: Point | null): 1 | -1 {
  const f = endFrame(points, end);
  if (!f || !shapeCenter) return 1;
  const n = normal(f.d, 1);
  const s = n.x * (shapeCenter.x - f.p.x) + n.y * (shapeCenter.y - f.p.y);
  return s > 2 ? -1 : 1;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const overlaps = (a: Box, b: Box, pad = 2) => a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;

/** Top-left corners of an arrow's end labels: away from their shapes, the end label clear of the start one. */
export function endLabelSpots(arrow: EndLabelEl, labels: { start?: { width: number; height: number }; end?: { width: number; height: number } }, shapes: ReadonlyMap<string, Box>): { start?: Point; end?: Point } {
  const pts = abs(arrow);
  const out: { start?: Point; end?: Point } = {};
  const centre = (id: string | undefined) => {
    const b = id ? shapes.get(id) : undefined;
    return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null;
  };
  const place = (end: ArrowEnd, size: { width: number; height: number }, side: 1 | -1) => {
    const c = endLabelCenter(pts, end, size, side);
    return c ? { x: c.x - size.width / 2, y: c.y - size.height / 2 } : undefined;
  };
  if (labels.start) out.start = place("start", labels.start, awaySide(pts, "start", centre(arrow.startBinding?.elementId)));
  if (labels.end) {
    const side = awaySide(pts, "end", centre(arrow.endBinding?.elementId));
    out.end = place("end", labels.end, side);
    // A short arrow: keep the end label clear of the start label.
    if (out.start && out.end && labels.start && overlaps({ ...out.start, ...labels.start }, { ...out.end, ...labels.end })) {
      const other = place("end", labels.end, side === 1 ? -1 : 1);
      if (other && !overlaps({ ...out.start, ...labels.start }, { ...other, ...labels.end })) out.end = other;
    }
  }
  return out;
}

/**
 * New positions for end labels no longer beside their arrow; labels whose arrow is gone are deleted.
 * Only arrows in `arrowIds` are looked at when given; `skip` = ids left alone (the text being edited).
 */
export function endLabelFixes(elements: readonly EndLabelEl[], arrowIds?: ReadonlySet<string>, skip?: ReadonlySet<string>): Map<string, { x: number; y: number } | { isDeleted: true }> {
  const out = new Map<string, { x: number; y: number } | { isDeleted: true }>();
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const perArrow = new Map<string, { start?: EndLabelEl; end?: EndLabelEl }>();
  for (const e of elements) {
    if (e.isDeleted) continue;
    const r = endLabelRef(e);
    if (!r || (arrowIds && !arrowIds.has(r.arrow))) continue;
    const slot = perArrow.get(r.arrow) ?? {};
    if (!slot[r.end]) slot[r.end] = e;
    else out.set(e.id, { isDeleted: true }); // a second label for the same end
    perArrow.set(r.arrow, slot);
  }
  const shapes = new Map<string, Box>();
  for (const [arrowId, slot] of perArrow) {
    const arrow = byId.get(arrowId);
    if (!arrow || (arrow.type !== "arrow" && arrow.type !== "line")) {
      for (const l of [slot.start, slot.end]) if (l) out.set(l.id, { isDeleted: true });
      continue;
    }
    for (const b of [arrow.startBinding?.elementId, arrow.endBinding?.elementId]) {
      const s = b ? byId.get(b) : undefined;
      if (s) shapes.set(s.id, s);
    }
    const spots = endLabelSpots(arrow, { start: slot.start, end: slot.end }, shapes);
    for (const end of ["start", "end"] as const) {
      const l = slot[end];
      const at = spots[end];
      if (!l || !at || skip?.has(l.id)) continue;
      if (Math.abs(at.x - l.x) < 0.5 && Math.abs(at.y - l.y) < 0.5) continue;
      out.set(l.id, at);
    }
  }
  return out;
}

/** Start / end label texts of an arrow (for get_scene and the Properties section). */
export function endLabelsOf(arrowId: string, elements: readonly { id: string; isDeleted?: boolean; text?: string; originalText?: string; customData?: Record<string, unknown> | null }[]): { start?: { id: string; text: string }; end?: { id: string; text: string } } {
  const out: { start?: { id: string; text: string }; end?: { id: string; text: string } } = {};
  for (const e of elements) {
    if (e.isDeleted) continue;
    const r = endLabelRef(e);
    if (r?.arrow === arrowId && !out[r.end]) out[r.end] = { id: e.id, text: e.originalText ?? e.text ?? "" };
  }
  return out;
}
