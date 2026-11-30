// "Show what Claude is changing" (plan-upgrades item 15): the units an agent command touched
// (activityBus.ts, reported by the executor) flash with an outline in the Ask accent colour and fade
// out over 1.5 s. A DOM overlay over the active tab's canvas like PinMarks / QuickConnect's outline:
// never part of the scene, of exports or of the undo history. With `follow`, the view scrolls (and
// zooms out if needed) to each change.
import { useEffect, useRef, useState } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { contains, unionBox, unitBoxes, type ActivityEl, type Box } from "../../shared/agentActivity";
import { selectInApp } from "./selectOps";
import { onActivity } from "./activityBus";

export const FLASH_MS = 1500;
/** At most this many outlines per command (a full re-layout would otherwise draw hundreds). */
const MAX_OUTLINES = 120;

interface Props {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  show: boolean;
  follow: boolean;
}

interface Flash {
  key: number;
  method: string;
  boxes: Box[];
  ids: string[];
  until: number;
}

interface Drawn {
  key: number;
  method: string;
  ids: string;
  rects: { x: number; y: number; w: number; h: number }[];
}

/** The part of the scene the canvas shows now. */
export function visibleScene(st: AppState): Box {
  const z = st.zoom.value;
  return { x: -st.scrollX, y: -st.scrollY, width: st.width / z, height: st.height / z };
}

/**
 * Brings `ids` into view: left alone when already visible, centred when they fit at the current
 * zoom, else zoomed out to fit. View only (not an undo step).
 */
export function showElements(api: ExcalidrawImperativeAPI, ids: readonly string[]): void {
  const scene = api.getSceneElements();
  const boxes = unitBoxes(ids, scene as unknown as ActivityEl[]);
  if (!boxes.length) return;
  const box = unionBox(boxes);
  const st = api.getAppState();
  const view = visibleScene(st);
  if (contains(view, box, 16 / st.zoom.value)) return;
  const set = new Set(ids);
  const els = scene.filter((e) => set.has(e.id)) as ExcalidrawElement[];
  const fits = box.width <= view.width * 0.9 && box.height <= view.height * 0.9;
  api.scrollToContent(els, fits ? { animate: true, duration: 300 } : { fitToViewport: true, viewportZoomFactor: 0.85, animate: true, duration: 300 });
}

/** Select `ids` (whole groups, like a click) and bring them into view. Returns how many were found. */
export function revealElements(api: ExcalidrawImperativeAPI, ids: readonly string[]): number {
  const live = new Set(api.getSceneElements().map((e) => e.id));
  const found = ids.filter((id) => live.has(id));
  if (!found.length) return 0;
  selectInApp(api, found);
  showElements(api, found);
  return found.length;
}

export function AgentActivity({ tabId, getApi, show, follow }: Props) {
  const flashes = useRef<Flash[]>([]);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const last = useRef("");
  const opts = useRef({ show, follow });
  opts.current = { show, follow };

  useEffect(() => {
    let raf = 0;
    let key = 0;
    const tick = () => {
      raf = 0;
      const api = getApi();
      const now = Date.now();
      flashes.current = flashes.current.filter((f) => f.until > now);
      const st = api?.getAppState();
      const next: Drawn[] =
        st && api
          ? flashes.current.map((f) => {
              const z = st.zoom.value;
              return {
                key: f.key,
                method: f.method,
                ids: f.ids.join(" "),
                rects: f.boxes.map((b) => ({ x: (b.x + st.scrollX) * z + st.offsetLeft, y: (b.y + st.scrollY) * z + st.offsetTop, w: b.width * z, h: b.height * z })),
              };
            })
          : [];
      const k = next.map((d) => `${d.key}:${d.rects.map((r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`).join(";")}`).join("|");
      if (k !== last.current) {
        last.current = k;
        setDrawn(next);
      }
      if (flashes.current.length) raf = requestAnimationFrame(tick);
    };
    const off = onActivity((a) => {
      if (a.tabId !== tabId) return;
      const api = getApi();
      if (!api) return;
      if (opts.current.follow) showElements(api, a.ids);
      if (!opts.current.show) return;
      const boxes = unitBoxes(a.ids, api.getSceneElements() as unknown as ActivityEl[]).slice(0, MAX_OUTLINES);
      if (!boxes.length) return;
      flashes.current.push({ key: ++key, method: a.method, boxes, ids: a.ids, until: Date.now() + FLASH_MS });
      if (!raf) raf = requestAnimationFrame(tick);
    });
    return () => {
      off();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [tabId, getApi]);

  useEffect(() => {
    if (!show) {
      flashes.current = [];
      last.current = "";
      setDrawn([]);
    }
  }, [show]);

  return (
    <>
      {drawn.map((d) => (
        <div key={d.key} className="md-agent-flashes" data-method={d.method} data-ids={d.ids}>
          {d.rects.map((r, i) => (
            <div key={i} className="md-agent-flash" style={{ left: r.x - 5, top: r.y - 5, width: r.w + 10, height: r.h + 10, animationDuration: `${FLASH_MS}ms` }} />
          ))}
        </div>
      ))}
    </>
  );
}
