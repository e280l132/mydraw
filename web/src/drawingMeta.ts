// The per-drawing meta (history id, custom colors) of each open drawing, kept beside its
// Excalidraw API object and written into the file by `serializeScene` (see shared/drawingMeta.ts).
import type { DrawingScale } from "../../shared/scale";
import { normalizeGuides, type Guide } from "../../shared/canvasGuides";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { addToPalette, emptyMeta, newHistoryId, type DrawingMeta } from "../../shared/drawingMeta";

const metas = new WeakMap<ExcalidrawImperativeAPI, DrawingMeta>();

export function getMeta(api: ExcalidrawImperativeAPI): DrawingMeta {
  let m = metas.get(api);
  if (!m) {
    m = emptyMeta();
    metas.set(api, m);
  }
  return m;
}

export function setMeta(api: ExcalidrawImperativeAPI, meta: DrawingMeta): void {
  metas.set(api, { id: meta.id, palette: [...meta.palette], guides: [...(meta.guides ?? [])], scale: meta.scale ?? null });
  window.dispatchEvent(new CustomEvent(GUIDES_EVENT));
}

/** Fired when a drawing's guides change (the canvas hook repaints, the rulers re-read them). */
export const GUIDES_EVENT = "mydraw-guides";

export function getGuides(api: ExcalidrawImperativeAPI): Guide[] {
  return getMeta(api).guides ?? [];
}

/** The drawing's scale (shared/scale.ts), or null. */
export function getScale(api: ExcalidrawImperativeAPI): DrawingScale | null {
  return getMeta(api).scale ?? null;
}

/** Set or clear the drawing's scale (saved with the next save); rulers and dimension lines follow. */
export function setScale(api: ExcalidrawImperativeAPI, scale: DrawingScale | null): void {
  getMeta(api).scale = scale;
  window.dispatchEvent(new CustomEvent(GUIDES_EVENT));
}

/** Replace a drawing's guide lines (saved with the next save, like its custom colors). */
export function setGuides(api: ExcalidrawImperativeAPI, guides: Guide[]): void {
  getMeta(api).guides = normalizeGuides(guides);
  window.dispatchEvent(new CustomEvent(GUIDES_EVENT));
}

/** Remember a custom color in this drawing (newest first). Saved with the next save. */
export function addDrawingColor(api: ExcalidrawImperativeAPI, hex: string): string[] {
  const m = getMeta(api);
  m.palette = addToPalette(m.palette, hex);
  return m.palette;
}

/** Give a drawing a new history id: used by Save As, so the copy starts its own history. */
export function forkHistory(api: ExcalidrawImperativeAPI): void {
  getMeta(api).id = newHistoryId();
}
