// Canvas guides (item 6): page view tiles, ruler ticks and guide lines. Pure; tests/canvasGuides.test.ts.
// Painted by the static canvas hook (web/src/canvasHook.ts) behind the shapes and by the rulers
// (web/src/Rulers.tsx); never exported.
import type { Box } from "./geometry";
import { PDF_MARGIN, planPdfPages } from "./pdfLayout";

export type PageViewSize = "a4" | "letter";
export type PageViewOrientation = "auto" | "portrait" | "landscape";

export interface PageViewSettings {
  enabled: boolean;
  size: PageViewSize;
  orientation: PageViewOrientation;
}

export const DEFAULT_PAGE_VIEW: PageViewSettings = { enabled: false, size: "a4", orientation: "auto" };

export function normalizePageView(raw: unknown, base: PageViewSettings = DEFAULT_PAGE_VIEW): PageViewSettings {
  const out = { ...base };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === "boolean") out.enabled = r.enabled;
  if (r.size === "a4" || r.size === "letter") out.size = r.size;
  if (r.orientation === "auto" || r.orientation === "portrait" || r.orientation === "landscape") out.orientation = r.orientation;
  return out;
}

export interface PageTile {
  /** The whole sheet, in scene px (1 px = 1 CSS px, what a PDF at actual size prints). */
  sheet: Box;
  /** The printable area inside the 10 mm margins. */
  printable: Box;
  /** 1-based page number, in export order. */
  n: number;
}

/**
 * The sheets a PDF export at actual size would use for each source box (the drawing, or each frame),
 * in scene coordinates: the same planner as the PDF export (shared/pdfLayout.ts), placed back on the
 * picture. `pad` = the padding the export adds around a picture.
 */
export function pageTiles(sources: readonly Box[], size: PageViewSize, orientation: PageViewOrientation = "auto", pad = 10): PageTile[] {
  const pics = sources.map((b) => ({ x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 }));
  const plans = planPdfPages(
    pics.map((b) => ({ svg: "", width: b.width, height: b.height })),
    { pageSize: size, actualSize: true, ...(orientation === "auto" ? {} : { orientation }) },
  );
  return plans.map((p, i) => {
    const pic = pics[p.source];
    // The picture's top-left sits at (p.x, p.y) inside the printable area.
    const printable = { x: pic.x - p.x, y: pic.y - p.y, width: p.clip.width, height: p.clip.height };
    return { printable, sheet: { x: printable.x - PDF_MARGIN, y: printable.y - PDF_MARGIN, width: p.width, height: p.height }, n: i + 1 };
  });
}

export interface RulerTick {
  /** Screen px from the ruler's start. */
  at: number;
  /** Scene value at the tick (px, or drawing units once a scale is set). */
  value: number;
  major: boolean;
}

/** A "nice" step (1, 2 or 5 x 10^n) of at least `min`. */
export function niceStep(min: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(min, 1e-9))));
  for (const m of [1, 2, 5, 10]) if (m * p >= min) return m * p;
  return 10 * p;
}

/**
 * Ticks for a ruler `length` screen px long whose start shows scene coordinate `start` at `zoom`.
 * `unit` = scene px per drawing unit (1 = px). Major ticks (labelled) at least 70 screen px apart,
 * five minor steps between them.
 */
export function rulerTicks(start: number, length: number, zoom: number, unit = 1): RulerTick[] {
  const pxPerUnit = zoom * unit;
  const major = niceStep(70 / pxPerUnit);
  const minor = major / 5;
  const firstStep = Math.floor(start / unit / minor);
  const out: RulerTick[] = [];
  // Count steps (no running sum: adding 0.2 over and over drifts).
  for (let i = firstStep; ; i++) {
    const v = i * minor;
    const at = (v * unit - start) * zoom;
    if (at > length + 1e-6) break;
    if (at < 0) continue;
    const value = Math.round(v / minor) * minor;
    out.push({ at, value: Math.round(value * 1e6) / 1e6, major: i % 5 === 0 });
    if (out.length > 2000) break;
  }
  return out;
}

export type GuideAxis = "x" | "y";
/** A guide line: axis "x" = a vertical line at scene x = at; "y" = a horizontal line at y = at. */
export interface Guide {
  axis: GuideAxis;
  at: number;
}

export const MAX_GUIDES = 100;

export function normalizeGuides(raw: unknown): Guide[] {
  if (!Array.isArray(raw)) return [];
  const out: Guide[] = [];
  for (const g of raw) {
    if (!g || typeof g !== "object") continue;
    const r = g as Record<string, unknown>;
    if ((r.axis === "x" || r.axis === "y") && typeof r.at === "number" && Number.isFinite(r.at)) out.push({ axis: r.axis, at: Math.round(r.at * 100) / 100 });
    if (out.length >= MAX_GUIDES) break;
  }
  return out;
}
