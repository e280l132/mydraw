// Paints page view sheets and guide lines (shared/canvasGuides.ts) between the background and the
// shapes, from the static canvas hook (web/src/canvasHook.ts) or the fallback overlay. Never exported.
import { getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { pageTiles, type PageTile, type PageViewSettings, type Guide } from "../../shared/canvasGuides";
import { byPosition } from "../../shared/pageOrder";
import { preDarkColor } from "../../shared/grid";
import type { PaintView } from "./gridPaint";
import { getGuides } from "./drawingMeta";

export const GUIDE_COLOR = "#e64980";
const SHEET_COLOR = "#868e96";

export interface GuideData {
  tiles: PageTile[];
  guides: Guide[];
}

/** The sheets (one set per frame, or for the whole drawing) and guide lines of a drawing. */
export function guideDataOf(api: ExcalidrawImperativeAPI, pageView: PageViewSettings): GuideData {
  const guides = getGuides(api);
  if (!pageView.enabled) return { tiles: [], guides };
  const els = api.getSceneElements().filter((e) => !e.isDeleted) as ExcalidrawElement[];
  if (!els.length) return { tiles: [], guides };
  const frames = els.filter((e) => e.type === "frame" || e.type === "magicframe").sort(byPosition);
  let sources;
  if (frames.length) sources = frames.map((f) => ({ x: f.x, y: f.y, width: f.width, height: f.height }));
  else {
    const [x1, y1, x2, y2] = getCommonBounds(els);
    sources = [{ x: x1, y: y1, width: x2 - x1, height: y2 - y1 }];
  }
  // Frames export without padding (Excalidraw's exportingFrame); the whole drawing with 10 px.
  return { tiles: pageTiles(sources, pageView.size, pageView.orientation, frames.length ? 0 : 10), guides };
}

/**
 * Paint sheets (outline, dashed printable area, page number) and guide lines. `unfiltered`: switch
 * the context filter off (in-canvas dark theme: exact colours); `dark` without it = pre-compensate
 * for Excalidraw's CSS dark filter. Returns what was painted.
 */
export function paintGuides(ctx: CanvasRenderingContext2D, view: PaintView, data: GuideData, dpr: number, opts: { unfiltered?: boolean; preDark?: boolean } = {}): { pages: number; guides: number } {
  if (!data.tiles.length && !data.guides.length) return { pages: 0, guides: 0 };
  const color = (c: string) => (opts.preDark ? preDarkColor(c) : c);
  const sx = (x: number) => (x + view.scrollX) * view.zoom;
  const sy = (y: number) => (y + view.scrollY) * view.zoom;
  const crisp = (v: number) => (Math.round(v * dpr) + 0.5) / dpr;
  ctx.save();
  if (opts.unfiltered) ctx.filter = "none";
  ctx.lineWidth = 1 / dpr;
  let pages = 0;
  for (const t of data.tiles) {
    const x = sx(t.sheet.x);
    const y = sy(t.sheet.y);
    const w = t.sheet.width * view.zoom;
    const h = t.sheet.height * view.zoom;
    if (x > view.width || y > view.height || x + w < 0 || y + h < 0) continue;
    pages++;
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = color(SHEET_COLOR);
    ctx.setLineDash([]);
    ctx.strokeRect(crisp(x), crisp(y), Math.round(w), Math.round(h));
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(crisp(sx(t.printable.x)), crisp(sy(t.printable.y)), Math.round(t.printable.width * view.zoom), Math.round(t.printable.height * view.zoom));
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = color(SHEET_COLOR);
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText(`Page ${t.n}`, x + 4, y + 4);
  }
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = color(GUIDE_COLOR);
  ctx.beginPath();
  let guides = 0;
  for (const g of data.guides) {
    if (g.axis === "x") {
      const x = sx(g.at);
      if (x < 0 || x > view.width) continue;
      ctx.moveTo(crisp(x), 0);
      ctx.lineTo(crisp(x), view.height);
    } else {
      const y = sy(g.at);
      if (y < 0 || y > view.height) continue;
      ctx.moveTo(0, crisp(y));
      ctx.lineTo(view.width, crisp(y));
    }
    guides++;
  }
  ctx.stroke();
  ctx.restore();
  return { pages, guides };
}
