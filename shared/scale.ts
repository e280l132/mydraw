// Drawing scale and dimension lines (item 7): a drawing can say how many px make one real unit
// ("100 px = 1 m"); dimension lines then show their real length, the rulers count in that unit and
// "Measure selected lines" sums cable runs. Pure; tests/scale.test.ts.
import type { Point } from "./geometry";

export const SCALE_UNITS = ["mm", "cm", "m", "in", "ft"] as const;
export type ScaleUnit = (typeof SCALE_UNITS)[number];

export interface DrawingScale {
  /** Scene px per one unit. */
  pxPerUnit: number;
  unit: ScaleUnit;
}

export const DIMENSION_KEY = "mydrawDimension";

export function isScaleUnit(v: unknown): v is ScaleUnit {
  return typeof v === "string" && (SCALE_UNITS as readonly string[]).includes(v);
}

/** Validate untrusted input: {pxPerUnit, unit} or the file's "100:m" string; null when invalid. */
export function normalizeScale(raw: unknown): DrawingScale | null {
  if (typeof raw === "string") {
    const m = /^(\d+(?:\.\d+)?):([a-z]+)$/.exec(raw);
    return m ? normalizeScale({ pxPerUnit: Number(m[1]), unit: m[2] }) : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const px = Number(r.pxPerUnit);
  if (!Number.isFinite(px) || px <= 0 || px > 1e6 || !isScaleUnit(r.unit)) return null;
  return { pxPerUnit: Math.round(px * 1e4) / 1e4, unit: r.unit };
}

/** How the file stores it (flat, so the meta block has no nested braces). */
export function scaleToString(s: DrawingScale): string {
  return `${s.pxPerUnit}:${s.unit}`;
}

/** A scale from "`px` px = `units` `unit`". */
export function scaleFrom(px: number, units: number, unit: ScaleUnit): DrawingScale | null {
  return units > 0 ? normalizeScale({ pxPerUnit: px / units, unit }) : null;
}

/** Up to two decimals, trailing zeros dropped ("3", "2.5", "0.12"). */
export function formatNumber(n: number): string {
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return String(Number(n.toFixed(digits)));
}

/** "3 m" with a scale, "300 px" without. */
export function formatLength(px: number, scale: DrawingScale | null): string {
  return scale ? `${formatNumber(px / scale.pxPerUnit)} ${scale.unit}` : `${Math.round(px)} px`;
}

/** Length of a polyline. */
export function polylineLength(points: readonly Point[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return n;
}

/** Length of an Excalidraw line/arrow from its relative points. */
export function elementLength(el: { points?: readonly (readonly [number, number])[] }): number {
  return polylineLength((el.points ?? []).map(([x, y]) => ({ x, y })));
}
