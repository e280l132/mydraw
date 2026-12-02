// Flow animation (plan-upgrades item 27, pure, tests/flow.test.ts): an arrow option that animates the
// arrow. Stored per arrow as `customData.mydrawFlow = {speed, style?}`; absent = not animated. Styles:
//   dashes   dashes march toward the arrowhead (the default, written without a style)
//   reverse  dashes march from the arrowhead back to the start
//   both     two lanes, one marching each way
//   packets  dots travel along the arrow, one after another
//   pulse    a bright glow runs from start to end
//   comet    a head with a fading tail runs from start to end
//   breathe  the whole arrow fades in and out
//   draw     the arrow draws itself from start to end, then starts over
// The dash styles force the element's own `strokeStyle` to a dash ("dashed" at least), so apps that know
// nothing of the animation (and every static format) show a dashed arrow; the others leave it alone.
// On screen web/src/FlowOverlay.tsx draws the flow arrows on a canvas above the drawing and the pipeline
// hides their static copies; in SVG / HTML exports web/src/flowRender.ts marks paths with `md-flow*`
// classes (or adds animated layers) and the export carries the @keyframes (`flowCss`).
import { NATIVE_DASH, dashArrayFor } from "./dash";

export type FlowSpeed = "slow" | "normal" | "fast";
export type FlowStyle = "dashes" | "reverse" | "both" | "packets" | "pulse" | "comet" | "breathe" | "draw";

export interface Flow {
  speed: FlowSpeed;
  style: FlowStyle;
}

export const FLOW_KEY = "mydrawFlow";
export const FLOW_CLASS = "md-flow";
export const FLOW_SPEEDS: readonly FlowSpeed[] = ["slow", "normal", "fast"];
export const FLOW_STYLES: readonly FlowStyle[] = ["dashes", "reverse", "both", "packets", "pulse", "comet", "breathe", "draw"];
export const FLOW_STYLE_LABEL: Record<FlowStyle, string> = {
  dashes: "Marching dashes",
  reverse: "Reverse dashes",
  both: "Both ways",
  packets: "Packets",
  pulse: "Pulse",
  comet: "Comet",
  breathe: "Breathe",
  draw: "Draw on",
};
export const FLOW_DEFAULT: Flow = { speed: "normal", style: "dashes" };
/** How fast things travel, in scene px per second. */
export const FLOW_PX_PER_SECOND: Record<FlowSpeed, number> = { slow: 14, normal: 38, fast: 96 };
/** Milliseconds of one fade cycle of the breathe style. */
export const FLOW_BREATHE_MS: Record<FlowSpeed, number> = { slow: 4200, normal: 2400, fast: 1200 };

type Loose = Record<string, unknown>;
type FlowEl = { type?: string; strokeStyle?: string; strokeWidth?: number; customData?: unknown };
export type Pt = readonly [number, number];

const isSpeed = (v: unknown): v is FlowSpeed => v === "slow" || v === "normal" || v === "fast";
const isStyle = (v: unknown): v is FlowStyle => typeof v === "string" && (FLOW_STYLES as readonly string[]).includes(v);

/** A stored flow, validated (anything else = none). */
export function normalizeFlow(v: unknown): Flow | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Loose;
  return { speed: isSpeed(o.speed) ? o.speed : "normal", style: isStyle(o.style) ? o.style : "dashes" };
}

/**
 * Agent / UI input -> a flow: true | a speed | a style | {speed?, style?} | false | null | "none" | "off".
 * Fields not given keep the current flow's (else normal speed, dashes). Throws on anything else.
 */
export function resolveFlowInput(v: unknown, current: Flow | null = null): Flow | null {
  const base: Flow = current ?? FLOW_DEFAULT;
  if (v === null || v === false || v === "none" || v === "off") return null;
  if (v === true) return { ...base };
  if (isSpeed(v)) return { ...base, speed: v };
  if (isStyle(v)) return { ...base, style: v };
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Loose;
    if (o.speed === "none" || o.speed === "off" || o.style === "none" || o.style === "off" || o.enabled === false) return null;
    if (o.speed !== undefined && !isSpeed(o.speed)) throw new Error(`flow speed must be slow, normal or fast, not ${JSON.stringify(o.speed)}`);
    if (o.style !== undefined && !isStyle(o.style)) throw new Error(`flow style must be ${FLOW_STYLES.join(", ")}, not ${JSON.stringify(o.style)}`);
    return { speed: (o.speed as FlowSpeed | undefined) ?? base.speed, style: (o.style as FlowStyle | undefined) ?? base.style };
  }
  throw new Error(`flow must be true, false, a speed (slow | normal | fast), a style (${FLOW_STYLES.join(" | ")}) or {speed, style}, not ${JSON.stringify(v)}`);
}

export const flowOf = (el: { customData?: unknown } | null | undefined): Flow | null => normalizeFlow((el?.customData as Loose | undefined)?.[FLOW_KEY]);

/** Arrows animate; plain lines don't (no direction to flow in). */
export const flowable = (el: { type?: string }): boolean => el.type === "arrow";

export const sameFlow = (a: Flow | null, b: Flow | null) => (!a && !b) || (!!a && !!b && a.speed === b.speed && a.style === b.style);

/** customData with the flow set (null removes it). Always an object: newElementWith ignores undefined. */
export function withFlow(data: unknown, flow: Flow | null): Loose {
  const out: Loose = { ...((data as Loose | undefined) ?? {}) };
  if (flow) out[FLOW_KEY] = flow.style === "dashes" ? { speed: flow.speed } : { speed: flow.speed, style: flow.style };
  else delete out[FLOW_KEY];
  return out;
}

/** Styles built on the arrow's dash pattern (they need the arrow dashed). */
export const usesDashes = (style: FlowStyle): boolean => style === "dashes" || style === "reverse" || style === "both";

/** The element fields that give an arrow `flow` (null = off): customData, and a dash for the dash styles when it was solid. */
export function flowPatch(el: FlowEl, flow: Flow | null): { customData: Loose; strokeStyle?: "dashed" } {
  const customData = withFlow(el.customData, flow);
  return flow && usesDashes(flow.style) && (el.strokeStyle ?? "solid") === "solid" ? { customData, strokeStyle: "dashed" } : { customData };
}

/** get_scene's `flow`: the speed alone for marching dashes, else {style, speed}. */
export const describeFlow = (f: Flow | null): FlowSpeed | { style: FlowStyle; speed: FlowSpeed } | undefined => (!f ? undefined : f.style === "dashes" ? f.speed : { style: f.style, speed: f.speed });

// ---------- dashes ----------

/** The dash array the element is drawn with (its extra dash style, else Excalidraw's dashed / dotted). */
export function flowDashArray(el: FlowEl): number[] {
  const w = el.strokeWidth ?? 2;
  const own = dashArrayFor(el as Parameters<typeof dashArrayFor>[0]);
  return own?.length ? own : el.strokeStyle === "dotted" ? NATIVE_DASH.dotted(w) : NATIVE_DASH.dashed(w);
}

/** One full cycle of the dash pattern, in scene px (what a seamless loop travels). */
export function flowPeriod(el: FlowEl): number {
  const sum = flowDashArray(el).reduce((a, b) => a + b, 0);
  return sum > 0 ? sum : 16;
}

/**
 * `lineDashOffset` after `ms` milliseconds: negative, so the pattern moves along the path
 * (from the arrow's start toward its end), wrapped to one period so the number stays small.
 */
export function dashOffsetAt(speed: FlowSpeed, ms: number, period: number): number {
  if (!(period > 0) || !Number.isFinite(ms)) return 0;
  const travelled = ((ms / 1000) * FLOW_PX_PER_SECOND[speed]) % period;
  return travelled === 0 ? 0 : -travelled;
}

// ---------- paths ----------

/** A polyline with cumulative lengths, to place things along an arrow. */
export interface Measured {
  pts: Pt[];
  /** cum[i] = length from the start to pts[i]. */
  cum: number[];
  length: number;
}

/** The points of an arrow as a polyline; curved arrows (Catmull-Rom, like Excalidraw's) are sampled. */
export function flattenPath(pts: readonly Pt[], curved: boolean): Pt[] {
  if (!curved || pts.length < 3) return pts.map((p) => [p[0], p[1]] as Pt);
  const out: Pt[] = [[pts[0][0], pts[0][1]]];
  const N = 14;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    for (let k = 1; k <= N; k++) {
      const t = k / N;
      const u = 1 - t;
      out.push([u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0], u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1]]);
    }
  }
  return out;
}

export function measure(pts: readonly Pt[]): Measured {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts: [...pts], cum, length: cum[cum.length - 1] ?? 0 };
}

/** The point at distance `d` along the path (clamped to its ends). */
export function pointAt(m: Measured, d: number): Pt {
  if (m.pts.length === 0) return [0, 0];
  if (d <= 0) return m.pts[0];
  if (d >= m.length) return m.pts[m.pts.length - 1];
  let i = 1;
  while (i < m.cum.length - 1 && m.cum[i] < d) i++;
  const seg = m.cum[i] - m.cum[i - 1];
  const t = seg > 0 ? (d - m.cum[i - 1]) / seg : 0;
  return [m.pts[i - 1][0] + (m.pts[i][0] - m.pts[i - 1][0]) * t, m.pts[i - 1][1] + (m.pts[i][1] - m.pts[i - 1][1]) * t];
}

/** The part of the path between distances `from` and `to` (clamped), as points. */
export function slicePath(m: Measured, from: number, to: number): Pt[] {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(m.length, Math.max(from, to));
  if (b - a <= 0) return [];
  const out: Pt[] = [pointAt(m, a)];
  for (let i = 1; i < m.pts.length - 1; i++) if (m.cum[i] > a && m.cum[i] < b) out.push(m.pts[i]);
  out.push(pointAt(m, b));
  return out;
}

/** The path moved sideways by `off` px (positive = to the right of the direction of travel). */
export function offsetPath(pts: readonly Pt[], off: number): Pt[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / len) * off, p[1] + ((b[0] - a[0]) / len) * off] as Pt;
  });
}

/** SVG path data for a polyline. */
export const pathD = (pts: readonly Pt[]): string => pts.map((p, i) => `${i ? "L" : "M"}${Math.round(p[0] * 100) / 100} ${Math.round(p[1] * 100) / 100}`).join(" ");

// ---------- travelling styles ----------

/** Distance between packets, px. */
export const PACKET_GAP = 70;

/** Distances along a path of length `len` where packets sit after `ms`. */
export function packetsAt(speed: FlowSpeed, ms: number, len: number): number[] {
  if (!(len > 0)) return [];
  const n = Math.max(1, Math.round(len / PACKET_GAP));
  const gap = len / n;
  const base = ((ms / 1000) * FLOW_PX_PER_SECOND[speed]) % gap;
  return Array.from({ length: n }, (_, k) => base + k * gap);
}

export interface Slice {
  from: number;
  to: number;
  /** Stroke width as a factor of the arrow's. */
  width: number;
  alpha: number;
}

/** Length of a pulse's bright part / a comet's tail for a path of length `len`. */
export const pulseLength = (len: number) => Math.max(14, Math.min(40, len * 0.3));
export const cometLength = (len: number) => Math.max(24, Math.min(110, len * 0.5));
export const COMET_SLICES = 8;
/** Pulses and comets run this much faster than dashes (they cross the arrow once per cycle). */
const RUN_FACTOR = 1.6;
/** The draw style spends this part of its cycle drawing and the rest resting (the CSS keyframes say 70%). */
const DRAW_SHARE = 0.7;

/** Seconds one run of a pulse / comet (start to past the end) takes. */
export const runSeconds = (speed: FlowSpeed, len: number, tail: number): number => Math.max(0.2, Math.round(((len + tail) / (FLOW_PX_PER_SECOND[speed] * RUN_FACTOR)) * 1000) / 1000);

/** The lit parts of a pulse or comet at time `ms` (clipped to the path); empty for the other styles. */
export function slicesAt(style: FlowStyle, speed: FlowSpeed, ms: number, len: number): Slice[] {
  if (!(len > 0) || (style !== "pulse" && style !== "comet")) return [];
  const tail = style === "pulse" ? pulseLength(len) : cometLength(len);
  const head = ((ms / 1000) * FLOW_PX_PER_SECOND[speed] * RUN_FACTOR) % (len + tail);
  if (style === "pulse") {
    const from = head - tail;
    return [
      { from, to: head, width: 2.6, alpha: 0.28 },
      { from, to: head, width: 1.25, alpha: 1 },
    ].filter((s) => s.to > 0 && s.from < len);
  }
  const step = tail / COMET_SLICES;
  const out: Slice[] = [];
  for (let i = 0; i < COMET_SLICES; i++) {
    const to = head - i * step;
    const from = to - step;
    if (to > 0 && from < len) out.push({ from, to, width: 1.3 - i * 0.04, alpha: Math.pow(1 - i / COMET_SLICES, 1.5) });
  }
  return out;
}

/** The arrow's opacity factor 0.3..1 for the breathe style. */
export function breatheAlpha(speed: FlowSpeed, ms: number): number {
  const phase = (ms % FLOW_BREATHE_MS[speed]) / FLOW_BREATHE_MS[speed];
  return 0.3 + 0.7 * (0.5 + 0.5 * Math.cos(phase * Math.PI * 2));
}

/** How much of an arrow of length `len` the draw style has drawn at `ms` (0..1; rests at 1 before starting over). */
export function drawProgress(speed: FlowSpeed, ms: number, len: number): number {
  const drawMs = (len / FLOW_PX_PER_SECOND[speed]) * 1000;
  const t = ms % (drawMs / DRAW_SHARE);
  return drawMs > 0 ? Math.min(1, t / drawMs) : 1;
}

/** Seconds a full cycle of the draw style takes. */
export const drawSeconds = (speed: FlowSpeed, len: number): number => Math.round(((len / FLOW_PX_PER_SECOND[speed]) * 1000) / DRAW_SHARE) / 1000;

/** The time to draw a still frame at (reduced motion): a pulse / comet mid-run, a drawn-on arrow complete. */
export function stillTime(style: FlowStyle, speed: FlowSpeed, len: number): number {
  if (style === "pulse") return runSeconds(speed, len, pulseLength(len)) * 500;
  if (style === "comet") return runSeconds(speed, len, cometLength(len)) * 500;
  if (style === "draw") return (len / FLOW_PX_PER_SECOND[speed]) * 1000;
  return 0;
}

// ---------- SVG ----------

/** Seconds one dash period takes at `speed` (the CSS animation duration). */
export const flowDuration = (speed: FlowSpeed, period: number): number => Math.max(0.05, Math.round((period / FLOW_PX_PER_SECOND[speed]) * 1000) / 1000);

/** The style declarations for an SVG dash path: one period of travel (negative = toward the end) and how long it takes. */
export function flowStyleFor(el: FlowEl, flow: Flow, reverse = flow.style === "reverse"): string {
  const period = flowPeriod(el);
  const d = Math.round(period * 100) / 100;
  return `--md-flow-d:${reverse ? d : -d};--md-flow-t:${flowDuration(flow.speed, period)}s`;
}

/** The CSS an exported SVG / HTML carries so the marked paths animate (and stand still for reduced motion and print). */
export function flowCss(): string {
  return [
    "@keyframes md-flow{to{stroke-dashoffset:var(--md-flow-d,-24)}}",
    "@keyframes md-flow-breathe{0%,100%{opacity:1}50%{opacity:.3}}",
    "@keyframes md-flow-draw{0%{stroke-dashoffset:var(--md-flow-len,100)}70%,100%{stroke-dashoffset:0}}",
    `path.${FLOW_CLASS},path.${FLOW_CLASS}-run{animation:md-flow var(--md-flow-t,1s) linear infinite}`,
    `path.${FLOW_CLASS}-draw{animation:md-flow-draw var(--md-flow-t,3s) linear infinite}`,
    `g.${FLOW_CLASS}-breathe{animation:md-flow-breathe var(--md-flow-t,2.4s) ease-in-out infinite}`,
    `@media (prefers-reduced-motion:reduce),print{path.${FLOW_CLASS},path.${FLOW_CLASS}-run,path.${FLOW_CLASS}-draw,g.${FLOW_CLASS}-breathe{animation:none}}`,
  ].join("");
}
