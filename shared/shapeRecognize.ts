// Sketch cleanup (plan-upgrades item 18), pure: recognises rough pen strokes as shapes. A stroke is
// resampled by arc length, tested for closedness, simplified to corners (Douglas-Peucker), and
// fitted to a rectangle, diamond, ellipse, triangle, line or arrow (a head = short strokes, or a
// hook in the same stroke, at one end of a line), each with a confidence 0..1. Strokes that join
// end to end (a box drawn in two strokes) and close in time are tried as one; the heads of an arrow
// drawn in several strokes are grouped with its shaft. `planSketch` then binds arrow ends to the
// shapes they touch (new ones or ones already in the drawing). Strokes that look like handwriting
// (many small strokes) or nothing clear stay freehand.
//
// The renderer turns a plan into elements (web/src/sketchCleanup.ts); tests with synthetic
// "recorded" strokes in tests/fixtures/strokes/ (tests/shapeRecognize.test.ts).

export type Pt = [number, number];

export interface Stroke {
  id: string;
  /** Absolute scene points, in drawing order. */
  points: Pt[];
  /** When it was drawn (ms), for grouping strokes made one after the other. */
  time?: number;
}

export type ShapeKind = "rectangle" | "ellipse" | "diamond" | "triangle" | "line" | "arrow";

export interface Recognized {
  kind: ShapeKind;
  /** The strokes it replaces. */
  strokeIds: string[];
  confidence: number;
  /** Closed shapes: the box (triangle: its bounding box, apex in `points`). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Lines / arrows (start → end) and triangles (3 corners): absolute points. */
  points?: Pt[];
  /** Arrows: which ends have a head. */
  head?: "start" | "end" | "both";
}

export interface Target {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SketchPlan {
  shapes: Recognized[];
  /** Per shape index (lines / arrows only): what each end touches (a new shape's index or an existing id). */
  bindings: { shape: number; start?: { index: number } | { id: string }; end?: { index: number } | { id: string } }[];
  /** Strokes left as they are (handwriting, unclear scribbles). */
  left: string[];
  /** Strokes that look like handwriting (a subset of `left`). */
  text: string[];
}

// ---------- geometry ----------

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function pathLength(pts: Pt[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

export function bbox(pts: Pt[]): { x: number; y: number; width: number; height: number } {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** `n` points evenly spaced along the path (first and last kept). */
export function resample(pts: Pt[], n = 64): Pt[] {
  const clean = pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > 1e-6);
  if (clean.length < 2) return clean.length ? Array.from({ length: n }, () => clean[0]) : [];
  const total = pathLength(clean);
  const step = total / (n - 1);
  const out: Pt[] = [clean[0]];
  let need = step;
  let acc = 0;
  for (let i = 1; i < clean.length && out.length < n - 1; i++) {
    const a = clean[i - 1];
    const b = clean[i];
    const seg = dist(a, b);
    while (acc + seg >= need && out.length < n - 1) {
      const t = (need - acc) / seg;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      need += step;
    }
    acc += seg;
  }
  out.push(clean[clean.length - 1]);
  return out;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (!l2) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return dist(p, [a[0] + dx * t, a[1] + dy * t]);
}

/** Douglas-Peucker: the corners of a path at tolerance `eps`. */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  let best = -1;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > best) {
      best = d;
      at = i;
    }
  }
  if (best <= eps) return [pts[0], pts[pts.length - 1]];
  const left = simplify(pts.slice(0, at + 1), eps);
  return [...left.slice(0, -1), ...simplify(pts.slice(at), eps)];
}

/** Mean distance of points to a closed polygon, relative to the box diagonal. */
function polygonError(pts: Pt[], poly: Pt[], diag: number): number {
  let sum = 0;
  for (const p of pts) {
    let d = Infinity;
    for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[(i + 1) % poly.length]));
    sum += d;
  }
  return sum / pts.length / Math.max(diag, 1);
}

/** How much of the way round the box centre the path goes (1 = a full turn). */
function turnCoverage(pts: Pt[], cx: number, cy: number): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    let d = Math.atan2(pts[i][1] - cy, pts[i][0] - cx) - Math.atan2(pts[i - 1][1] - cy, pts[i - 1][0] - cx);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    total += d;
  }
  return Math.abs(total) / (2 * Math.PI);
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ---------- one path ----------

/**
 * The path comes back to where it began: its ends meet, or one end lands on the other end's first
 * quarter (a pen that overshoots the start).
 */
function closesOn(pts: Pt[], tol: number): boolean {
  const q = Math.max(2, Math.floor(pts.length / 4));
  const first = pts.slice(0, q);
  const last = pts.slice(-q);
  return first.some((p) => dist(p, pts[pts.length - 1]) < tol) || last.some((p) => dist(p, pts[0]) < tol);
}

/** The best fit for one path (a stroke or strokes joined end to end), or null. */
export function recognizePath(raw: Pt[], strokeIds: string[] = []): Recognized | null {
  if (raw.length < 2) return null;
  const len = pathLength(raw);
  const box = bbox(raw);
  const diag = Math.hypot(box.width, box.height);
  if (len < 12 || diag < 10) return null;
  const pts = resample(raw, 64);
  const gap = dist(pts[0], pts[pts.length - 1]);
  const straight = gap / len;

  // Open strokes: a straight line, or a line with an arrowhead hook drawn in the same stroke.
  if (straight > 0.9) {
    return { kind: "line", strokeIds, confidence: clamp01((straight - 0.9) / 0.08), ...box, points: [pts[0], pts[pts.length - 1]] };
  }
  const arrow = hookArrow(pts, len, strokeIds);
  const closed = closesOn(pts, Math.max(0.2 * Math.max(box.width, box.height), 8)) && turnCoverage(pts, box.x + box.width / 2, box.y + box.height / 2) > 0.8;
  if (!closed) return arrow;
  if (box.width < 8 || box.height < 8) return null;

  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rect: Pt[] = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ];
  const diamond: Pt[] = [
    [cx, box.y],
    [box.x + box.width, cy],
    [cx, box.y + box.height],
    [box.x, cy],
  ];
  const rectErr = polygonError(pts, rect, diag);
  const diamondErr = polygonError(pts, diamond, diag);
  // Ellipse: radial error of the points against the box's inscribed ellipse.
  let ellErr = 0;
  for (const [x, y] of pts) ellErr += Math.abs(Math.hypot((x - cx) / (box.width / 2), (y - cy) / (box.height / 2)) - 1);
  ellErr /= pts.length;
  // Triangle: 3 corners after simplification.
  const corners = simplify([...pts.slice(0, -1), pts[0]], 0.08 * diag).slice(0, -1);
  let tri: Pt[] | null = null;
  let triErr = Infinity;
  if (corners.length >= 3) {
    tri = triangleOf(corners);
    triErr = polygonError(pts, tri, diag);
  }
  const fits: { kind: ShapeKind; err: number; scale: number }[] = [
    { kind: "rectangle", err: rectErr, scale: 0.06 },
    { kind: "diamond", err: diamondErr, scale: 0.06 },
    { kind: "ellipse", err: ellErr * 0.5, scale: 0.08 },
    { kind: "triangle", err: triErr, scale: 0.06 },
  ];
  fits.sort((a, b) => a.err / a.scale - b.err / b.scale);
  const best = fits[0];
  const next = fits[1];
  // Confidence: a good fit, clearly better than the runner-up.
  const fit = clamp01(1 - best.err / best.scale);
  const margin = clamp01((next.err / next.scale - best.err / best.scale) / 0.6);
  const confidence = clamp01(0.55 * fit + 0.45 * margin);
  if (fit <= 0) return null;
  return { kind: best.kind, strokeIds, confidence, ...box, ...(best.kind === "triangle" && tri ? { points: tri } : {}) };
}

/** The three corners spanning the biggest triangle among `corners`. */
function triangleOf(corners: Pt[]): Pt[] {
  let best: Pt[] = corners.slice(0, 3);
  let area = -1;
  for (let i = 0; i < corners.length; i++)
    for (let j = i + 1; j < corners.length; j++)
      for (let k = j + 1; k < corners.length; k++) {
        const [a, b, c] = [corners[i], corners[j], corners[k]];
        const s = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
        if (s > area) {
          area = s;
          best = [a, b, c];
        }
      }
  return best;
}

/**
 * An arrow drawn in one stroke: a long straight run plus a short head at one end (the pen goes back
 * along one barb, over to the other). The shaft is the longest simplified segment.
 */
function hookArrow(pts: Pt[], len: number, strokeIds: string[]): Recognized | null {
  const box = bbox(pts);
  const diag = Math.hypot(box.width, box.height);
  const corners = simplify(pts, 0.04 * diag);
  if (corners.length < 3 || corners.length > 6) return null;
  let at = 0;
  let longest = 0;
  for (let i = 1; i < corners.length; i++) {
    const l = dist(corners[i - 1], corners[i]);
    if (l > longest) {
      longest = l;
      at = i;
    }
  }
  if (longest < 0.6 * len || longest < 30) return null;
  const a = corners[at - 1];
  const b = corners[at];
  const before = corners.slice(0, at);
  const after = corners.slice(at);
  // The head sits at the end that has the extra corners, all of them close to that end.
  const nearB = after.length > 1 && after.every((p) => dist(p, b) < 0.4 * longest);
  const nearA = before.length > 1 && before.every((p) => dist(p, a) < 0.4 * longest);
  if (nearB === nearA) return null;
  const tip = nearB ? b : a;
  const tail = nearB ? a : b;
  const barbs = nearB ? after.slice(1) : before.slice(0, -1);
  if (!barbs.length || !barbs.every((p) => dist(p, tip) < 0.08 * longest || headLike(p, tip, tail))) return null;
  return { kind: "arrow", strokeIds, confidence: clamp01(0.5 + 0.5 * (longest / len)), ...box, points: [tail, tip], head: "end" };
}

/** A barb point: near the tip, back towards the tail (within about 70° of the shaft). */
function headLike(p: Pt, tip: Pt, tail: Pt): boolean {
  const sx = tail[0] - tip[0];
  const sy = tail[1] - tip[1];
  const px = p[0] - tip[0];
  const py = p[1] - tip[1];
  const lp = Math.hypot(px, py);
  if (lp < 2) return true;
  const cos = (sx * px + sy * py) / (Math.hypot(sx, sy) * lp);
  return cos > Math.cos((70 * Math.PI) / 180);
}

// ---------- several strokes ----------

/** The strokes as chains: strokes whose ends meet (and drawn within `joinMs` of each other) joined into one path. */
export function joinStrokes(strokes: Stroke[], opts: { tol?: number; joinMs?: number } = {}): { ids: string[]; points: Pt[] }[] {
  const joinMs = opts.joinMs ?? 4000;
  const left = strokes.map((s) => ({ ids: [s.id], points: s.points.slice(), time: s.time }));
  const tolFor = (a: Pt[], b: Pt[]) => opts.tol ?? Math.max(10, 0.12 * Math.max(...[bbox(a), bbox(b)].map((x) => Math.max(x.width, x.height))));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < left.length; i++) {
      for (let j = 0; j < left.length; j++) {
        if (i === j) continue;
        const A = left[i];
        const B = left[j];
        if (A.time !== undefined && B.time !== undefined && Math.abs(A.time - B.time) > joinMs) continue;
        const tol = tolFor(A.points, B.points);
        const a0 = A.points[0];
        const a1 = A.points[A.points.length - 1];
        const b0 = B.points[0];
        const b1 = B.points[B.points.length - 1];
        // Each stroke must be a real part (not a tiny tick, which may be an arrowhead).
        if (pathLength(A.points) < 3 * tol || pathLength(B.points) < 3 * tol) continue;
        let pts: Pt[] | null = null;
        if (dist(a1, b0) < tol) pts = [...A.points, ...B.points];
        else if (dist(a1, b1) < tol) pts = [...A.points, ...B.points.slice().reverse()];
        else if (dist(a0, b1) < tol) pts = [...B.points, ...A.points];
        else if (dist(a0, b0) < tol) pts = [...B.points.slice().reverse(), ...A.points];
        if (!pts) continue;
        // Only join when the result is a better shape than the parts apart (two lines meeting at a
        // node stay two lines).
        const joined = recognizePath(pts);
        if (!joined || joined.kind === "line" || joined.kind === "arrow") continue;
        left[i] = { ids: [...A.ids, ...B.ids], points: pts, time: Math.max(A.time ?? 0, B.time ?? 0) || undefined };
        left.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  return left.map(({ ids, points }) => ({ ids, points }));
}

/** Handwriting: several small strokes close together, none of them a clean shape. */
function textLike(group: { points: Pt[] }[]): boolean {
  if (group.length < 3) return false;
  const all = group.flatMap((g) => g.points);
  const box = bbox(all);
  const small = group.filter((g) => {
    const b = bbox(g.points);
    return Math.max(b.width, b.height) < Math.max(40, 0.5 * Math.max(box.width, box.height));
  });
  return small.length >= 0.7 * group.length;
}

/**
 * Recognises a set of strokes: joined chains first, then arrows with separate head strokes, then
 * each remaining stroke. `minConfidence` drops weak fits (they stay freehand).
 */
export function recognizeStrokes(strokes: Stroke[], opts: { minConfidence?: number } = {}): { shapes: Recognized[]; left: string[]; text: string[] } {
  const min = opts.minConfidence ?? 0.5;
  const chains = joinStrokes(strokes);
  const shapes: Recognized[] = [];
  const used = new Set<string>();
  const results = chains.map((c) => ({ c, r: recognizePath(c.points, c.ids) }));

  // Arrows drawn as a shaft plus short head strokes near one end.
  const lines = results.filter((x) => x.r?.kind === "line" && x.c.ids.length === 1);
  for (const { c, r } of lines.sort((a, b) => pathLength(b.c.points) - pathLength(a.c.points))) {
    if (used.has(c.ids[0]) || !r?.points) continue;
    const [p0, p1] = r.points;
    const shaft = dist(p0, p1);
    const near = (q: Pt) => (dist(q, p1) < 0.3 * shaft ? "end" : dist(q, p0) < 0.3 * shaft ? "start" : null);
    const found: Record<"start" | "end", string[]> = { start: [], end: [] };
    for (const o of results) {
      if (o.c === c || o.c.ids.some((id) => used.has(id)) || o.c.ids.length > 1) continue;
      const len = pathLength(o.c.points);
      if (len > 0.6 * shaft) continue;
      const ends = o.c.points.map(near);
      const end = ends.every((e) => e === "end") ? "end" : ends.every((e) => e === "start") ? "start" : null;
      if (!end) continue;
      const tip = end === "end" ? p1 : p0;
      const tail = end === "end" ? p0 : p1;
      if (!o.c.points.every((q) => headLike(q, tip, tail) || dist(q, tip) < 0.08 * shaft)) continue;
      found[end].push(...o.c.ids);
    }
    if (!found.start.length && !found.end.length) continue;
    const head = found.start.length && found.end.length ? "both" : found.end.length ? "end" : "start";
    const ids = [...c.ids, ...found.start, ...found.end];
    for (const id of ids) used.add(id);
    shapes.push({ kind: "arrow", strokeIds: ids, confidence: r.confidence * 0.5 + 0.5, ...bbox([p0, p1]), points: [p0, p1], head });
  }

  // Handwriting: small strokes in a cluster (letters look like tiny shapes, so their fits don't count).
  const rest = results.filter((x) => !x.c.ids.some((id) => used.has(id)));
  const small = rest.filter((x) => {
    const b = bbox(x.c.points);
    return Math.max(b.width, b.height) < 45;
  });
  const text: string[] = [];
  for (const cluster of clusters(small.map((x) => x.c))) {
    if (textLike(cluster)) for (const c of cluster) text.push(...c.ids);
  }
  for (const { c, r } of rest) {
    if (!r || r.confidence < min || c.ids.some((id) => text.includes(id))) continue;
    for (const id of c.ids) used.add(id);
    shapes.push(r);
  }
  const left = strokes.map((s) => s.id).filter((id) => !used.has(id));
  return { shapes, left, text };
}

/** Groups of paths whose boxes are near each other. */
function clusters<T extends { points: Pt[] }>(paths: T[]): T[][] {
  const out: T[][] = [];
  const boxes = paths.map((p) => bbox(p.points));
  const seen = new Set<number>();
  for (let i = 0; i < paths.length; i++) {
    if (seen.has(i)) continue;
    const group = [i];
    seen.add(i);
    for (let k = 0; k < group.length; k++) {
      const a = boxes[group[k]];
      for (let j = 0; j < paths.length; j++) {
        if (seen.has(j)) continue;
        const b = boxes[j];
        const gap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height));
        if (gap < 30) {
          seen.add(j);
          group.push(j);
        }
      }
    }
    out.push(group.map((g) => paths[g]));
  }
  return out;
}

// ---------- the plan ----------

/** How far an arrow end may be from a shape's box to bind to it. */
export function bindTolerance(t: { width: number; height: number }): number {
  return Math.max(16, 0.1 * Math.min(Math.max(t.width, t.height), 300));
}

function touching(p: Pt, t: { x: number; y: number; width: number; height: number }): number {
  const dx = Math.max(t.x - p[0], 0, p[0] - (t.x + t.width));
  const dy = Math.max(t.y - p[1], 0, p[1] - (t.y + t.height));
  const outside = Math.hypot(dx, dy);
  return outside <= bindTolerance(t) ? outside : Infinity;
}

/**
 * Recognises the strokes and binds line / arrow ends to the closed shapes they touch: a new shape
 * from this sketch first, else one already in the drawing (`targets`). The nearest wins.
 */
export function planSketch(strokes: Stroke[], targets: Target[] = [], opts: { minConfidence?: number } = {}): SketchPlan {
  const r = recognizeStrokes(strokes, opts);
  const bindings: SketchPlan["bindings"] = [];
  r.shapes.forEach((s, i) => {
    if ((s.kind !== "line" && s.kind !== "arrow") || !s.points) return;
    const end = (p: Pt): { index: number } | { id: string } | undefined => {
      let best: { index: number } | { id: string } | undefined;
      let bestD = Infinity;
      r.shapes.forEach((o, j) => {
        if (j === i || o.kind === "line" || o.kind === "arrow") return;
        const d = touching(p, o);
        if (d < bestD) {
          bestD = d;
          best = { index: j };
        }
      });
      for (const t of targets) {
        const d = touching(p, t);
        if (d < bestD) {
          bestD = d;
          best = { id: t.id };
        }
      }
      return best;
    };
    const start = end(s.points[0]);
    const stop = end(s.points[s.points.length - 1]);
    // Both ends on the same shape: a stroke inside it, not a connector.
    if (start && stop && JSON.stringify(start) === JSON.stringify(stop)) return;
    if (start || stop) bindings.push({ shape: i, ...(start ? { start } : {}), ...(stop ? { end: stop } : {}) });
  });
  return { shapes: r.shapes, bindings, left: r.left, text: r.text };
}
