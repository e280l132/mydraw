// Flow animation (plan-upgrades item 27, pure, tests/flow.test.ts): an arrow option whose dashes march
// toward the arrowhead. Stored per arrow as `customData.mydrawFlow = {speed}`; absent = not animated.
// The element's own `strokeStyle` is forced to a dash ("dashed" at least), so apps that know nothing of
// the animation (and every static format) show a dashed arrow.
// On screen web/src/FlowOverlay.tsx draws the flow arrows on a canvas above the drawing and the
// pipeline hides their static copies; in SVG / HTML exports web/src/flowRender.ts marks the dashed paths
// with the `md-flow` class and the export carries the @keyframes (`flowCss`).
import { NATIVE_DASH, dashArrayFor } from "./dash";

export type FlowSpeed = "slow" | "normal" | "fast";

export interface Flow {
  speed: FlowSpeed;
}

export const FLOW_KEY = "mydrawFlow";
export const FLOW_CLASS = "md-flow";
export const FLOW_SPEEDS: readonly FlowSpeed[] = ["slow", "normal", "fast"];
export const FLOW_DEFAULT: Flow = { speed: "normal" };
/** How fast the dashes travel, in scene px per second. */
export const FLOW_PX_PER_SECOND: Record<FlowSpeed, number> = { slow: 14, normal: 38, fast: 96 };

type Loose = Record<string, unknown>;
type FlowEl = { type?: string; strokeStyle?: string; strokeWidth?: number; customData?: unknown };

const isSpeed = (v: unknown): v is FlowSpeed => v === "slow" || v === "normal" || v === "fast";

/** A stored flow, validated (anything else = none). */
export function normalizeFlow(v: unknown): Flow | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Loose;
  return { speed: isSpeed(o.speed) ? o.speed : "normal" };
}

/**
 * Agent / UI input -> a flow: true | "normal" | "slow" | "fast" | {speed?} | false | null | "none" | "off".
 * Throws on anything else. `{}` means flow with the current (else normal) speed.
 */
export function resolveFlowInput(v: unknown, current: Flow | null = null): Flow | null {
  if (v === null || v === false || v === "none" || v === "off") return null;
  if (v === true) return { speed: current?.speed ?? "normal" };
  if (isSpeed(v)) return { speed: v };
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Loose;
    if (o.speed === "none" || o.speed === "off" || o.enabled === false) return null;
    if (o.speed !== undefined && !isSpeed(o.speed)) throw new Error(`flow speed must be slow, normal or fast, not ${JSON.stringify(o.speed)}`);
    return { speed: (o.speed as FlowSpeed | undefined) ?? current?.speed ?? "normal" };
  }
  throw new Error(`flow must be true, false, "slow" | "normal" | "fast" or {speed}, not ${JSON.stringify(v)}`);
}

export const flowOf = (el: { customData?: unknown } | null | undefined): Flow | null => normalizeFlow((el?.customData as Loose | undefined)?.[FLOW_KEY]);

/** Arrows animate; plain lines don't (no direction to flow in). */
export const flowable = (el: { type?: string }): boolean => el.type === "arrow";

export const sameFlow = (a: Flow | null, b: Flow | null) => (!a && !b) || (!!a && !!b && a.speed === b.speed);

/** customData with the flow set (null removes it). Always an object: newElementWith ignores undefined. */
export function withFlow(data: unknown, flow: Flow | null): Loose {
  const out: Loose = { ...((data as Loose | undefined) ?? {}) };
  if (flow) out[FLOW_KEY] = { speed: flow.speed };
  else delete out[FLOW_KEY];
  return out;
}

/** The element fields that give an arrow `flow` (null = off): customData, and a dash when it was solid. */
export function flowPatch(el: FlowEl, flow: Flow | null): { customData: Loose; strokeStyle?: "dashed" } {
  const customData = withFlow(el.customData, flow);
  return flow && (el.strokeStyle ?? "solid") === "solid" ? { customData, strokeStyle: "dashed" } : { customData };
}

/** get_scene's `flow`: "slow" | "normal" | "fast". */
export const describeFlow = (f: Flow | null): FlowSpeed | undefined => f?.speed;

// ---------- motion ----------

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

/** Seconds one dash period takes at `speed` (the CSS animation duration). */
export const flowDuration = (speed: FlowSpeed, period: number): number => Math.max(0.05, Math.round((period / FLOW_PX_PER_SECOND[speed]) * 1000) / 1000);

/** The style declarations for an SVG path: one period of travel and how long it takes. */
export function flowStyleFor(el: FlowEl, flow: Flow): string {
  const period = flowPeriod(el);
  return `--md-flow-d:${-Math.round(period * 100) / 100};--md-flow-t:${flowDuration(flow.speed, period)}s`;
}

/** The CSS an exported SVG / HTML carries so marked paths animate (and stand still for reduced motion and print). */
export function flowCss(): string {
  return [
    "@keyframes md-flow{to{stroke-dashoffset:var(--md-flow-d,-24)}}",
    `path.${FLOW_CLASS}{animation:md-flow var(--md-flow-t,1s) linear infinite}`,
    `@media (prefers-reduced-motion:reduce),print{path.${FLOW_CLASS}{animation:none}}`,
  ].join("");
}
