// Minimap maths (web/src/Minimap.tsx): what part of the scene the map shows, where the view
// rectangle sits on it, and the scroll that centres the view on a point. Pure; tests/minimap.test.ts.
// Excalidraw's view: screen = (scene + scroll) * zoom, so the visible scene region starts at
// -scroll and is (width, height) / zoom big.
import type { Box, Point } from "./geometry";

export interface View {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
}

/** The scene region currently on screen. */
export function visibleRegion(v: View): Box {
  return { x: -v.scrollX, y: -v.scrollY, width: v.width / v.zoom, height: v.height / v.zoom };
}

/** The region the minimap shows: the drawing (padded) and the view, so the view rectangle always fits. */
export function sceneBox(drawing: Box | null, v: View, pad = 40): Box {
  const vis = visibleRegion(v);
  if (!drawing) return vis;
  const x = Math.min(drawing.x - pad, vis.x);
  const y = Math.min(drawing.y - pad, vis.y);
  return { x, y, width: Math.max(drawing.x + drawing.width + pad, vis.x + vis.width) - x, height: Math.max(drawing.y + drawing.height + pad, vis.y + vis.height) - y };
}

/** Scale and offset that fit `box` into a map of `w` x `h` px, centred. */
export function mapFit(box: Box, w: number, h: number): { k: number; ox: number; oy: number } {
  const k = Math.min(w / Math.max(1, box.width), h / Math.max(1, box.height));
  return { k, ox: (w - box.width * k) / 2 - box.x * k, oy: (h - box.height * k) / 2 - box.y * k };
}

/** A scene box in map px. */
export function toMap(b: Box, fit: { k: number; ox: number; oy: number }): Box {
  return { x: b.x * fit.k + fit.ox, y: b.y * fit.k + fit.oy, width: b.width * fit.k, height: b.height * fit.k };
}

/** A map point in scene coordinates. */
export function fromMap(p: Point, fit: { k: number; ox: number; oy: number }): Point {
  return { x: (p.x - fit.ox) / fit.k, y: (p.y - fit.oy) / fit.k };
}

/** The scroll that centres the view on scene point `c`. */
export function scrollFor(c: Point, v: View): { scrollX: number; scrollY: number } {
  return { scrollX: -(c.x - v.width / v.zoom / 2), scrollY: -(c.y - v.height / v.zoom / 2) };
}

/** Zoom by `factor` around the view's centre (clamped like Excalidraw: 0.1 to 30). */
export function zoomAround(v: View, factor: number): { zoom: number; scrollX: number; scrollY: number } {
  const vis = visibleRegion(v);
  const c = { x: vis.x + vis.width / 2, y: vis.y + vis.height / 2 };
  const zoom = Math.min(30, Math.max(0.1, v.zoom * factor));
  return { zoom, ...scrollFor(c, { ...v, zoom }) };
}
