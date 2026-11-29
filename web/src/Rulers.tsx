// Rulers (View → Rulers): strips along the top and left of the active drawing's canvas, following
// scroll and zoom (ticks: shared/canvasGuides.ts rulerTicks), with the selection's extent shaded.
// Guide lines: drag from a ruler onto the canvas to make one (top ruler = horizontal, left = vertical);
// drag its marker on the ruler to move it, back onto the ruler to delete it. Guides belong to the
// drawing (its meta, web/src/drawingMeta.ts) and are painted behind the shapes by the canvas hook.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { rulerTicks, type Guide, type GuideAxis } from "../../shared/canvasGuides";
import { getGuides, getScale, GUIDES_EVENT, setGuides } from "./drawingMeta";
import type { DrawingScale } from "../../shared/scale";
import { GUIDE_COLOR } from "./guidePaint";

export const RULER = 20;

interface Props {
  getApi(): ExcalidrawImperativeAPI | undefined;
  onToast(text: string, error?: boolean): void;
}

interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  zoom: number;
  sel: { x1: number; y1: number; x2: number; y2: number } | null;
}

const frameOf = (st: AppState, sel: Frame["sel"]): Frame => ({ left: st.offsetLeft, top: st.offsetTop, width: st.width, height: st.height, scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value, sel });

function drawRuler(canvas: HTMLCanvasElement, f: Frame, axis: GuideAxis, unit: number) {
  const horizontal = axis === "x";
  const len = horizontal ? f.width - RULER : f.height - RULER;
  const dpr = window.devicePixelRatio || 1;
  const w = horizontal ? len : RULER;
  const h = horizontal ? RULER : len;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx || len <= 0) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const css = getComputedStyle(canvas);
  const ink = css.getPropertyValue("--md-ruler-ink").trim() || "#868e96";
  // Scene coordinate at the ruler's start (it begins RULER px into the canvas).
  const start = RULER / f.zoom - (horizontal ? f.scrollX : f.scrollY);
  if (f.sel) {
    const a = ((horizontal ? f.sel.x1 : f.sel.y1) - start) * f.zoom;
    const b = ((horizontal ? f.sel.x2 : f.sel.y2) - start) * f.zoom;
    ctx.fillStyle = "rgba(105, 101, 219, 0.22)";
    if (horizontal) ctx.fillRect(a, 0, b - a, RULER);
    else ctx.fillRect(0, a, RULER, b - a);
  }
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 1 / dpr;
  ctx.font = "9px Inter, system-ui, sans-serif";
  ctx.beginPath();
  for (const t of rulerTicks(start, len, f.zoom, unit)) {
    const p = Math.round(t.at * dpr) / dpr + 0.5 / dpr;
    const size = t.major ? RULER - 4 : 5;
    if (horizontal) {
      ctx.moveTo(p, RULER);
      ctx.lineTo(p, RULER - size);
      if (t.major) ctx.fillText(String(t.value), p + 2, 9);
    } else {
      ctx.moveTo(RULER, p);
      ctx.lineTo(RULER - size, p);
      if (t.major) {
        ctx.save();
        ctx.translate(9, p - 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(t.value), 0, 0);
        ctx.restore();
      }
    }
  }
  ctx.stroke();
}

export function Rulers({ getApi, onToast }: Props) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [guides, setGuideList] = useState<Guide[]>([]);
  const [drag, setDrag] = useState<{ axis: GuideAxis; index: number | null; at: number; overRuler: boolean } | null>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  // The drawing scale (item 7): ticks count in its unit.
  const [scale, setScaleState] = useState<DrawingScale | null>(null);
  const pxPerUnit = scale?.pxPerUnit ?? 1;
  const unitName = scale?.unit ?? "px";

  // Follow scroll, zoom, size and the selection every frame (cheap: only redraw on change).
  useEffect(() => {
    let raf = 0;
    let last = "";
    let selKey = "";
    let sel: Frame["sel"] = null;
    let scene: unknown = null;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const api = getApi();
      if (!api) return;
      const st = api.getAppState();
      const els = api.getSceneElements();
      const k = Object.keys(st.selectedElementIds).sort().join(",");
      if (k !== selKey || els !== scene) {
        selKey = k;
        scene = els;
        const picked = els.filter((e) => st.selectedElementIds[e.id] && !e.isDeleted) as ExcalidrawElement[];
        if (picked.length) {
          const [x1, y1, x2, y2] = getCommonBounds(picked);
          sel = { x1, y1, x2, y2 };
        } else sel = null;
      }
      const f = frameOf(st, sel);
      const key = JSON.stringify(f);
      if (key === last) return;
      last = key;
      setFrame(f);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getApi, pxPerUnit]);

  // Draw after React has rendered the strips (their canvases exist only from the first frame on).
  useLayoutEffect(() => {
    if (!frame) return;
    if (top.current) drawRuler(top.current, frame, "x", pxPerUnit);
    if (left.current) drawRuler(left.current, frame, "y", pxPerUnit);
  }, [frame, pxPerUnit]);

  // The drawing's guides (they change from here, from undo-free meta edits, or another tab).
  useEffect(() => {
    const read = () => {
      const api = getApi();
      setGuideList(api ? [...getGuides(api)] : []);
      setScaleState(api ? getScale(api) : null);
    };
    read();
    window.addEventListener(GUIDES_EVENT, read);
    return () => window.removeEventListener(GUIDES_EVENT, read);
  }, [getApi]);

  if (!frame) return null;
  const toScene = (axis: GuideAxis, clientX: number, clientY: number) => (axis === "y" ? (clientY - frame.top) / frame.zoom - frame.scrollY : (clientX - frame.left) / frame.zoom - frame.scrollX);
  const onRuler = (axis: GuideAxis, clientX: number, clientY: number) => (axis === "y" ? clientY - frame.top < RULER : clientX - frame.left < RULER);

  /** Drag a new guide out of a ruler (index null) or an existing one by its marker. */
  const begin = (axis: GuideAxis, index: number | null) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const at0 = toScene(axis, e.clientX, e.clientY);
    setDrag({ axis, index, at: at0, overRuler: true });
    const move = (ev: PointerEvent) => setDrag({ axis, index, at: toScene(axis, ev.clientX, ev.clientY), overRuler: onRuler(axis, ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      setDrag(null);
      const api = getApi();
      if (!api) return;
      const list = [...getGuides(api)];
      const back = onRuler(axis, ev.clientX, ev.clientY);
      const at = Math.round(toScene(axis, ev.clientX, ev.clientY));
      if (index === null) {
        if (back) return; // let go on the ruler: no guide
        setGuides(api, [...list, { axis, at }]);
      } else if (back) {
        setGuides(api, list.filter((_, i) => i !== index));
        onToast("Guide removed");
      } else setGuides(api, list.map((g, i) => (i === index ? { axis, at } : g)));
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
  };

  // Horizontal guides (axis y) are made from the top ruler; vertical ones (axis x) from the left.
  const markerPos = (g: Guide) => (g.axis === "x" ? (g.at + frame.scrollX) * frame.zoom : (g.at + frame.scrollY) * frame.zoom);
  return (
    <>
      <div className="md-ruler md-ruler-corner" style={{ left: frame.left, top: frame.top, width: RULER, height: RULER }} title={`Units: ${unitName}. Drag out of the rulers for guide lines`}>
        <span className="md-ruler-unit">{unitName}</span>
      </div>
      <div className="md-ruler md-ruler-top" data-ruler="top" style={{ left: frame.left + RULER, top: frame.top, width: Math.max(0, frame.width - RULER), height: RULER }} onPointerDown={begin("y", null)} title="Drag down onto the drawing for a horizontal guide">
        <canvas ref={top} />
        {guides.map((g, i) =>
          g.axis === "x" && markerPos(g) >= RULER && markerPos(g) <= frame.width ? (
            <span key={i} className="md-ruler-guide" data-axis="x" data-at={g.at} style={{ left: markerPos(g) - RULER - 5 }} onPointerDown={begin("x", i)} title="Drag to move this guide, back onto the ruler to remove it" />
          ) : null,
        )}
      </div>
      <div className="md-ruler md-ruler-left" data-ruler="left" style={{ left: frame.left, top: frame.top + RULER, width: RULER, height: Math.max(0, frame.height - RULER) }} onPointerDown={begin("x", null)} title="Drag right onto the drawing for a vertical guide">
        <canvas ref={left} />
        {guides.map((g, i) =>
          g.axis === "y" && markerPos(g) >= RULER && markerPos(g) <= frame.height ? (
            <span key={i} className="md-ruler-guide" data-axis="y" data-at={g.at} style={{ top: markerPos(g) - RULER - 5 }} onPointerDown={begin("y", i)} title="Drag to move this guide, back onto the ruler to remove it" />
          ) : null,
        )}
      </div>
      {drag && (
        <div
          className={`md-guide-preview${drag.overRuler ? " cancel" : ""}`}
          style={
            drag.axis === "x"
              ? { left: frame.left + (drag.at + frame.scrollX) * frame.zoom, top: frame.top, width: 0, height: frame.height, borderLeft: `1px solid ${GUIDE_COLOR}` }
              : { left: frame.left, top: frame.top + (drag.at + frame.scrollY) * frame.zoom, width: frame.width, height: 0, borderTop: `1px solid ${GUIDE_COLOR}` }
          }
        />
      )}
    </>
  );
}
