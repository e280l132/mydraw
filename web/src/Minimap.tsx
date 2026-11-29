// Minimap (⇧⌥⌘O, View menu, palette): a small floating window with a thumbnail of the whole drawing
// and a rectangle for what is on screen. Drag the rectangle to pan, click elsewhere to jump there,
// wheel to zoom. The thumbnail re-renders 400 ms after edits stop; the rectangle follows the view
// every frame. Maths in shared/minimap.ts. The window can be dragged by its title; its place is kept.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { CaptureUpdateAction, exportToBlob, getCommonBounds, hashElementsVersion } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { Box } from "../../shared/geometry";
import { fromMap, mapFit, sceneBox, scrollFor, toMap, zoomAround, type View } from "../../shared/minimap";
import { visibleElements } from "./elementPipeline";

interface Props {
  getApi(): ExcalidrawImperativeAPI | undefined;
  onClose(): void;
}

const W = 240;
const H = 160;
const EXPORT_PAD = 10;
const POS_KEY = "mydraw.minimapPos";

const viewOf = (st: AppState): View => ({ scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value, width: st.width, height: st.height });

function savedPos(): { left: number; top: number } | null {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as { left: number; top: number } | null;
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) return { left: Math.min(Math.max(0, p.left), window.innerWidth - 80), top: Math.min(Math.max(0, p.top), window.innerHeight - 60) };
  } catch {
    // ignore
  }
  return null;
}

export function Minimap({ getApi, onClose }: Props) {
  const [thumb, setThumb] = useState<{ url: string; box: Box } | null>(null);
  const [frame, setFrame] = useState<{ img?: Box; view: Box } | null>(null);
  const [pos, setPos] = useState(savedPos);
  const fitRef = useRef<ReturnType<typeof mapFit> | null>(null);
  const urlRef = useRef<string | null>(null);

  // Thumbnail: re-render when the drawing (or its look) changes, after edits settle.
  useEffect(() => {
    let key = "";
    let timer = 0;
    let live = true;
    const check = () => {
      const api = getApi();
      if (!api) return;
      const els = visibleElements(api.getSceneElements().filter((e) => !e.isDeleted));
      const st = api.getAppState();
      const k = `${hashElementsVersion(els as readonly ExcalidrawElement[])}:${els.length}:${st.viewBackgroundColor}:${st.theme}`;
      if (k === key) return;
      key = k;
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (!els.length) {
          setThumb(null);
          return;
        }
        const [x1, y1, x2, y2] = getCommonBounds(els as readonly ExcalidrawElement[]);
        try {
          const blob = await exportToBlob({
            elements: els as ExcalidrawElement[],
            appState: { exportBackground: true, viewBackgroundColor: st.viewBackgroundColor, exportWithDarkMode: st.theme === "dark" },
            files: api.getFiles(),
            mimeType: "image/png",
            maxWidthOrHeight: W * 2,
            exportPadding: EXPORT_PAD,
          });
          if (!live) return;
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = URL.createObjectURL(blob);
          setThumb({ url: urlRef.current, box: { x: x1 - EXPORT_PAD, y: y1 - EXPORT_PAD, width: x2 - x1 + EXPORT_PAD * 2, height: y2 - y1 + EXPORT_PAD * 2 } });
        } catch {
          // a render that fails leaves the old thumbnail
        }
      }, 400);
    };
    check();
    const iv = window.setInterval(check, 300);
    return () => {
      live = false;
      window.clearInterval(iv);
      window.clearTimeout(timer);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, [getApi]);

  // The view rectangle: every frame (scroll and zoom change continuously).
  useEffect(() => {
    let raf = 0;
    let last = "";
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const api = getApi();
      if (!api) return;
      const v = viewOf(api.getAppState());
      const drawing = thumb ? { x: thumb.box.x + EXPORT_PAD, y: thumb.box.y + EXPORT_PAD, width: thumb.box.width - EXPORT_PAD * 2, height: thumb.box.height - EXPORT_PAD * 2 } : null;
      const box = sceneBox(drawing, v);
      const fit = mapFit(box, W, H);
      fitRef.current = fit;
      const view = toMap({ x: -v.scrollX, y: -v.scrollY, width: v.width / v.zoom, height: v.height / v.zoom }, fit);
      const img = thumb ? toMap(thumb.box, fit) : undefined;
      const k = JSON.stringify([view, img].map((b) => b && [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]));
      if (k !== last) {
        last = k;
        setFrame({ img, view });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getApi, thumb]);

  const centreOn = (clientX: number, clientY: number, map: HTMLElement, grab: { dx: number; dy: number }) => {
    const api = getApi();
    const fit = fitRef.current;
    if (!api || !fit) return;
    const r = map.getBoundingClientRect();
    const c = fromMap({ x: clientX - r.left - grab.dx, y: clientY - r.top - grab.dy }, fit);
    api.updateScene({ appState: scrollFor(c, viewOf(api.getAppState())) as never, captureUpdate: CaptureUpdateAction.NEVER });
  };

  const onMapDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !frame) return;
    const map = e.currentTarget;
    const r = map.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const v = frame.view;
    // Grabbing the rectangle keeps the grab point under the pointer; elsewhere the view jumps there.
    const inside = px >= v.x && px <= v.x + v.width && py >= v.y && py <= v.y + v.height;
    const grab = inside ? { dx: px - (v.x + v.width / 2), dy: py - (v.y + v.height / 2) } : { dx: 0, dy: 0 };
    centreOn(e.clientX, e.clientY, map, grab);
    map.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => centreOn(ev.clientX, ev.clientY, map, grab);
    const up = () => {
      map.removeEventListener("pointermove", move);
      map.removeEventListener("pointerup", up);
    };
    map.addEventListener("pointermove", move);
    map.addEventListener("pointerup", up);
  };

  const onWheel = (e: React.WheelEvent) => {
    const api = getApi();
    if (!api) return;
    e.preventDefault();
    const z = zoomAround(viewOf(api.getAppState()), e.deltaY < 0 ? 1.15 : 1 / 1.15);
    api.updateScene({ appState: { zoom: { value: z.zoom }, scrollX: z.scrollX, scrollY: z.scrollY } as never, captureUpdate: CaptureUpdateAction.NEVER });
  };

  const onHeadDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    const move = (ev: PointerEvent) => setPos({ left: Math.min(Math.max(0, ev.clientX - dx), window.innerWidth - 80), top: Math.min(Math.max(0, ev.clientY - dy), window.innerHeight - 40) });
    const up = (ev: PointerEvent) => {
      move(ev);
      localStorage.setItem(POS_KEY, JSON.stringify({ left: ev.clientX - dx, top: ev.clientY - dy }));
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="md-minimap" role="dialog" aria-label="Minimap" style={pos ? { left: pos.left, top: pos.top } : { right: 16, bottom: 72 }}>
      <div className="md-minimap-head" onPointerDown={onHeadDown}>
        <span>Minimap</span>
        <button type="button" className="md-minimap-close" aria-label="Close minimap" title="Close (⇧⌥⌘O)" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="md-minimap-map" style={{ width: W, height: H }} onPointerDown={onMapDown} onWheel={onWheel}>
        {thumb && frame?.img && <img src={thumb.url} alt="" draggable={false} style={{ left: frame.img.x, top: frame.img.y, width: frame.img.width, height: frame.img.height }} />}
        {frame && <div className="md-minimap-view" style={{ left: frame.view.x, top: frame.view.y, width: frame.view.width, height: frame.view.height }} />}
      </div>
    </div>
  );
}
