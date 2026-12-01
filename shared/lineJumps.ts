// Line jumps at crossings (plan-upgrades item 26, pure, tests/lineJumps.test.ts). Where two arrows or
// lines cross, the one higher in the stacking order hops over the other (arc) or leaves a gap.
// Stored per arrow as `customData.mydrawJump = {style, size}`; absent = no jumps (old files unchanged).
// Drawn by web/src/jumpRender.ts (an element-pipeline wrap stage): the arrow is drawn as usual with the
// jump stretches clipped (canvas) or masked (SVG) out, then an arc is stroked over each one.
// Curved arrows and lines neither jump nor count as something to jump over.
import type { Point } from "./geometry";
import { segmentCrossing, segmentsOf } from "./diagramQuality";

export type JumpStyle = "arc" | "gap";

export interface Jump {
  style: JumpStyle;
  /** Width of the hop across the line below, in px (JUMP_SIZE_MIN..JUMP_SIZE_MAX). */
  size: number;
}

export const JUMP_KEY = "mydrawJump";
export const JUMP_STYLES: readonly JumpStyle[] = ["arc", "gap"];
export const JUMP_SIZE_MIN = 6;
export const JUMP_SIZE_MAX = 16;
export const JUMP_SIZE_DEFAULT = 8;
/** Crossings closer than this to an end or a bend of either line are not jumped. */
export const JUMP_MARGIN = 10;
/** Two lines bound to the same node don't jump each other within this distance of the shared end. */
export const JUMP_NEAR_NODE = 40;

type Loose = Record<string, unknown>;

const isStyle = (v: unknown): v is JumpStyle => v === "arc" || v === "gap";
const clampSize = (n: number) => Math.min(JUMP_SIZE_MAX, Math.max(JUMP_SIZE_MIN, Math.round(n * 2) / 2));

/** A stored jump, validated (anything else = none). */
export function normalizeJump(v: unknown): Jump | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Loose;
  if (!isStyle(o.style)) return null;
  const size = typeof o.size === "number" && Number.isFinite(o.size) ? clampSize(o.size) : JUMP_SIZE_DEFAULT;
  return { style: o.style, size };
}

/**
 * Agent / UI input -> a jump: "arc" | "gap" | "none" | null | true (= arc) | {style?, size?}.
 * A size alone keeps the current style (arc when there is none). Throws on anything else.
 */
export function resolveJumpInput(v: unknown, current: Jump | null = null): Jump | null {
  if (v === null || v === "none" || v === false) return null;
  if (v === true) return { style: "arc", size: current?.size ?? JUMP_SIZE_DEFAULT };
  if (isStyle(v)) return { style: v, size: current?.size ?? JUMP_SIZE_DEFAULT };
  if (v && typeof v === "object") {
    const o = v as Loose;
    if (o.style === "none") return null;
    if (o.style !== undefined && !isStyle(o.style)) throw new Error(`jump style must be arc, gap or none, not ${JSON.stringify(o.style)}`);
    if (o.size !== undefined && (typeof o.size !== "number" || !Number.isFinite(o.size))) throw new Error("jump size must be a number of px (6-16)");
    return { style: (o.style as JumpStyle | undefined) ?? current?.style ?? "arc", size: clampSize((o.size as number | undefined) ?? current?.size ?? JUMP_SIZE_DEFAULT) };
  }
  throw new Error(`jump must be "arc", "gap", "none" or {style, size}, not ${JSON.stringify(v)}`);
}

export const jumpOf = (el: { customData?: unknown }): Jump | null => normalizeJump((el.customData as Loose | undefined)?.[JUMP_KEY]);

/** customData with the jump set (null removes it). Always an object: newElementWith ignores undefined. */
export function withJump(data: unknown, jump: Jump | null): Loose {
  const out: Loose = { ...((data as Loose | undefined) ?? {}) };
  if (jump) out[JUMP_KEY] = { style: jump.style, size: jump.size };
  else delete out[JUMP_KEY];
  return out;
}

export const sameJump = (a: Jump | null, b: Jump | null) => (!a && !b) || (!!a && !!b && a.style === b.style && a.size === b.size);

/** How get_scene / the UI name a jump: "arc", "gap", or {style, size} when the size isn't the default. */
export function describeJump(j: Jump | null): string | Jump | undefined {
  if (!j) return undefined;
  return j.size === JUMP_SIZE_DEFAULT ? j.style : { ...j };
}

/** get_scene's `jump` for an element: its jump, "none" for an explicit never, plus `auto` for a stamp. */
export function describeJumpOf(el: { customData?: unknown }): string | Jump | Record<string, unknown> | undefined {
  const state = jumpStateOf(el);
  if (state === "unset") return undefined;
  if (state === "none") return "none";
  const d = describeJump(jumpOf(el));
  if (state === "own") return d;
  return { ...(typeof d === "string" ? { style: d } : d), auto: true };
}

/** Arrows and lines drawn as straight runs (straight or elbow); curved ones neither jump nor are jumped. */
export function jumpable(el: { type: string; roundness?: unknown; elbowed?: unknown; isDeleted?: boolean }): boolean {
  if (el.isDeleted) return false;
  if (el.type !== "arrow" && el.type !== "line") return false;
  return !!el.elbowed || !el.roundness;
}

// ---------- geometry ----------

/** A line in absolute scene coordinates. */
export interface JumpLine {
  id: string;
  points: readonly Point[];
  /** Ids of the elements its start and end are bound to. */
  ends?: readonly [string | null | undefined, string | null | undefined];
  /** Its stroke width (the hop over it is widened by it). */
  width?: number;
}

export interface Crossing {
  x: number;
  y: number;
  /** Index of the jumping line's segment, and the distance along it from its start. */
  seg: number;
  at: number;
  /** Stroke width of the line jumped over. */
  under: number;
}

export interface CrossingOptions {
  /** Distance from bends (and ends without `endMargin`) inside which crossings are skipped. */
  margin?: number;
  /** Per end of the jumping line (start, end), e.g. bigger with an arrowhead. */
  endMargin?: readonly [number, number];
  nearNode?: number;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Where `line` crosses the lines `below` it (lower in the stacking order), sorted along `line`.
 * Crossings near an end or bend of either line are skipped, as are crossings near a node both
 * lines are bound to (arrows fanning out of one node).
 */
export function crossingsOf(line: JumpLine, below: readonly JumpLine[], opts: CrossingOptions = {}): Crossing[] {
  const margin = opts.margin ?? JUMP_MARGIN;
  const nearNode = opts.nearNode ?? JUMP_NEAR_NODE;
  const pts = line.points;
  if (pts.length < 2) return [];
  const segs = segmentsOf(pts);
  const last = pts.length - 1;
  const endMargin = opts.endMargin ?? [margin, margin];
  const out: Crossing[] = [];
  for (const other of below) {
    if (other.id === line.id || other.points.length < 2) continue;
    // Ends bound to the same node: don't jump near that end.
    const shared: Point[] = [];
    const [s, e] = line.ends ?? [];
    const otherEnds = new Set((other.ends ?? []).filter(Boolean));
    if (s && otherEnds.has(s)) shared.push(pts[0]);
    if (e && otherEnds.has(e)) shared.push(pts[last]);
    const oSegs = segmentsOf(other.points);
    for (let i = 0; i < segs.length; i++) {
      for (const q of oSegs) {
        const p = segmentCrossing(segs[i], q);
        if (!p) continue;
        if (dist(p, pts[0]) < endMargin[0] || dist(p, pts[last]) < endMargin[1]) continue;
        if (pts.some((v, k) => k > 0 && k < last && dist(p, v) < margin)) continue;
        if (other.points.some((v) => dist(p, v) < margin)) continue;
        if (shared.some((n) => dist(p, n) < nearNode)) continue;
        out.push({ x: p.x, y: p.y, seg: i, at: dist(segs[i].a, p), under: other.width ?? 1 });
      }
    }
  }
  out.sort((a, b) => a.seg - b.seg || a.at - b.at);
  return out.filter((c, i) => i === 0 || c.seg !== out[i - 1].seg || c.at - out[i - 1].at > 0.5);
}

/** One stretch of a segment the line jumps over (one or several crossings close together). */
export interface JumpSpan {
  seg: number;
  /** Distances along the segment where the jump starts and ends. */
  from: number;
  to: number;
  /** Start and end points, centre, unit direction along the segment, radius (half the length). */
  a: Point;
  b: Point;
  c: Point;
  u: Point;
  r: number;
}

/** Half the hop width for a crossing: half the jump size plus half the crossed stroke, so it clears it. */
const halfFor = (size: number, under: number) => size / 2 + under / 2;

/** The stretches to jump: crossings closer than a hop apart on one segment become one wider jump. */
export function jumpSpans(points: readonly Point[], crossings: readonly Crossing[], size: number): JumpSpan[] {
  const segs = segmentsOf(points);
  const raw: { seg: number; from: number; to: number }[] = [];
  for (const c of crossings) {
    const s = segs[c.seg];
    if (!s) continue;
    const len = dist(s.a, s.b);
    const h = halfFor(size, c.under);
    const from = Math.max(0, c.at - h);
    const to = Math.min(len, c.at + h);
    const prev = raw[raw.length - 1];
    if (prev && prev.seg === c.seg && from <= prev.to + 2) prev.to = Math.max(prev.to, to);
    else raw.push({ seg: c.seg, from, to });
  }
  return raw.map(({ seg, from, to }) => {
    const s = segs[seg];
    const len = dist(s.a, s.b) || 1;
    const u = { x: (s.b.x - s.a.x) / len, y: (s.b.y - s.a.y) / len };
    const at = (d: number) => ({ x: s.a.x + u.x * d, y: s.a.y + u.y * d });
    const a = at(from);
    const b = at(to);
    return { seg, from, to, a, b, c: at((from + to) / 2), u, r: (to - from) / 2 };
  });
}

/**
 * Which way the hop bulges: up (or left for a vertical run). Returned as the SVG sweep flag for an arc
 * from `a` to `b` (1 = clockwise on screen, y down) and the unit normal it bulges towards.
 */
export function arcSide(u: Point): { sweep: 0 | 1; n: Point } {
  // Sweep 1 from a to b bulges towards (u.y, -u.x).
  const n = { x: u.y, y: -u.x };
  const flip = n.y > 1e-6 || (Math.abs(n.y) <= 1e-6 && n.x > 0);
  return flip ? { sweep: 0, n: { x: -n.x, y: -n.y } } : { sweep: 1, n };
}

const f = (n: number) => String(Math.round(n * 100) / 100);

/** SVG path of the hop over one span (a half circle from a to b). */
export function arcPath(s: JumpSpan): string {
  return `M ${f(s.a.x)} ${f(s.a.y)} A ${f(s.r)} ${f(s.r)} 0 0 ${arcSide(s.u).sweep} ${f(s.b.x)} ${f(s.b.y)}`;
}

/** The rectangle cut out of the drawn line for a span: its length, `thickness` across. */
export function cutPolygon(s: JumpSpan, thickness: number, extra = 0.5): Point[] {
  const n = { x: -s.u.y, y: s.u.x };
  const t = thickness / 2;
  const a = { x: s.a.x - s.u.x * extra, y: s.a.y - s.u.y * extra };
  const b = { x: s.b.x + s.u.x * extra, y: s.b.y + s.u.y * extra };
  return [
    { x: a.x + n.x * t, y: a.y + n.y * t },
    { x: b.x + n.x * t, y: b.y + n.y * t },
    { x: b.x - n.x * t, y: b.y - n.y * t },
    { x: a.x - n.x * t, y: a.y - n.y * t },
  ];
}

/**
 * The whole line as an SVG path with its jumps: arcs (`A`) over each span, or a break (`M`) for gaps.
 * The renderer draws the line itself and only adds the arcs; this is the reference shape (tests, tools).
 */
export function jumpPath(points: readonly Point[], crossings: readonly Crossing[], style: JumpStyle, size = JUMP_SIZE_DEFAULT): string {
  if (points.length < 2) return "";
  const spans = jumpSpans(points, crossings, size);
  const parts = [`M ${f(points[0].x)} ${f(points[0].y)}`];
  for (let i = 1; i < points.length; i++) {
    for (const s of spans.filter((sp) => sp.seg === i - 1)) {
      parts.push(`L ${f(s.a.x)} ${f(s.a.y)}`);
      if (style === "arc") parts.push(`A ${f(s.r)} ${f(s.r)} 0 0 ${arcSide(s.u).sweep} ${f(s.b.x)} ${f(s.b.y)}`);
      else parts.push(`M ${f(s.b.x)} ${f(s.b.y)}`);
    }
    parts.push(`L ${f(points[i].x)} ${f(points[i].y)}`);
  }
  return parts.join(" ");
}

// ---------- elements ----------

interface LinearLike {
  id: string;
  type: string;
  x: number;
  y: number;
  angle?: number;
  points?: readonly (readonly [number, number])[];
  strokeWidth?: number;
  roundness?: unknown;
  elbowed?: unknown;
  isDeleted?: boolean;
  startBinding?: { elementId?: string } | null;
  endBinding?: { elementId?: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
}

/** An arrow's / line's points in scene coordinates (rotation around its centre included). */
export function absolutePoints(el: LinearLike): Point[] {
  const pts = (el.points ?? []).map(([x, y]) => ({ x: el.x + x, y: el.y + y }));
  const angle = el.angle ?? 0;
  if (!angle || pts.length < 2) return pts;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return pts.map((p) => ({ x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos }));
}

export function jumpLineOf(el: LinearLike): JumpLine {
  return { id: el.id, points: absolutePoints(el), ends: [el.startBinding?.elementId ?? null, el.endBinding?.elementId ?? null], width: el.strokeWidth ?? 1 };
}

/** End margins of an arrow: an arrowhead needs room so the jump never cuts into it. */
export function endMarginsOf(el: LinearLike, margin = JUMP_MARGIN): [number, number] {
  const head = (h: string | null | undefined) => (h ? Math.max(margin, 18 + (el.strokeWidth ?? 1) * 3) : margin);
  return [head(el.startArrowhead), head(el.endArrowhead)];
}

/**
 * The jump spans of `el` in a scene given in stacking order (only lines before it count as below it).
 * Returns [] when it has no jump or isn't jumpable.
 */
export function jumpSpansIn<E extends LinearLike & { customData?: unknown }>(el: E, ordered: readonly E[]): JumpSpan[] {
  const jump = jumpOf(el);
  if (!jump || !jumpable(el)) return [];
  const below: JumpLine[] = [];
  for (const o of ordered) {
    if (o.id === el.id) break;
    if (jumpable(o)) below.push(jumpLineOf(o));
  }
  const line = jumpLineOf(el);
  return jumpSpans(line.points, crossingsOf(line, below, { endMargin: endMarginsOf(el) }), jump.size);
}

// ---------- line jumps at every crossing (a drawing setting) ----------
// A drawing can turn jumps on for every arrow and line ("Line jumps everywhere"): the drawing meta keeps
// `jumps` ("arc:8"), and each arrow / line without a jump of its own gets one stamped with `auto: true`
// (`autoJumpChanges`), so the screen, every export, the CLI and draw.io all follow without knowing the
// setting. An arrow's own jump stays as it is; `{style: "none"}` (NO_JUMP) is an explicit "never jump".
// Turning the setting off removes only the `auto` stamps.

export const NO_JUMP = { style: "none" } as const;

export type JumpState = "unset" | "none" | "auto" | "own";

/** What an element's stored jump is: nothing, an explicit "never", an automatic stamp, or its own. */
export function jumpStateOf(el: { customData?: unknown }): JumpState {
  const raw = (el.customData as Loose | undefined)?.[JUMP_KEY];
  if (!raw || typeof raw !== "object") return "unset";
  const o = raw as Loose;
  if (o.style === "none") return "none";
  if (!normalizeJump(o)) return "unset";
  return o.auto === true ? "auto" : "own";
}

/** customData with an explicit "never jump" (stays when the drawing jumps everywhere). */
export const withNoJump = (data: unknown): Loose => ({ ...((data as Loose | undefined) ?? {}), [JUMP_KEY]: { ...NO_JUMP } });

/** The drawing setting as written in the file ("arc:8"), and back (anything invalid = off). */
export const jumpsToString = (j: Jump) => `${j.style}:${j.size}`;
export function jumpsFromString(v: unknown): Jump | null {
  if (typeof v !== "string") return null;
  const [style, size] = v.split(":");
  return normalizeJump({ style, size: size === undefined || size === "" ? undefined : Number(size) });
}

/**
 * The customData changes that bring `elements` in line with the drawing setting `drawing` (null = off):
 * arrows and lines without a jump get `{...drawing, auto: true}`, auto stamps follow a new style / size
 * or go when the setting is off; explicit jumps and NO_JUMP are left alone. `only` limits it to some ids.
 */
export function autoJumpChanges<E extends { id: string; type: string; isDeleted?: boolean; customData?: unknown }>(
  elements: readonly E[],
  drawing: Jump | null,
  only?: ReadonlySet<string>,
): { el: E; customData: Loose }[] {
  const out: { el: E; customData: Loose }[] = [];
  for (const el of elements) {
    if (el.isDeleted || (el.type !== "arrow" && el.type !== "line")) continue;
    if (only && !only.has(el.id)) continue;
    const state = jumpStateOf(el);
    if (state === "own" || state === "none") continue;
    if (!drawing) {
      if (state === "auto") out.push({ el, customData: withJump(el.customData, null) });
      continue;
    }
    if (state === "auto") {
      const cur = jumpOf(el);
      if (cur && sameJump(cur, drawing)) continue;
    }
    const data = withJump(el.customData, drawing);
    (data[JUMP_KEY] as Loose).auto = true;
    out.push({ el, customData: data });
  }
  return out;
}

/**
 * customData after agent / UI jump input: "auto" (or "default") = no jump of its own, so it follows the
 * drawing; "none" / null / false = never jump (NO_JUMP, kept when the drawing jumps everywhere);
 * anything else = its own jump (resolveJumpInput).
 */
export function jumpDataFor(data: unknown, input: unknown, current: Jump | null = null): Loose {
  if (input === "auto" || input === "default") return withJump(data, null);
  const j = resolveJumpInput(input, current);
  return j ? withJump(data, j) : withNoJump(data);
}
