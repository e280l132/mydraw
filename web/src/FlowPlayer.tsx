// Flow playback (plan-upgrades item 29): the caption bar at the bottom while a flow plays (step n / m,
// previous / next, open the detailed flow, back, end) and accent outlines around the step's nodes.
// DOM overlay over the active tab (like TraceHud), never part of the scene or exports.
// Keys (capture phase, so Excalidraw never moves the selection with them): ← → space step, Enter / ↓
// opens the step's sub-flow, ↑ goes back from one, Esc ends.
import { useEffect, useState } from "react";
import { getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { getFlows } from "./drawingMeta";
import { endFlow, flowBack, flowGo, flowNext, flowOpenSub, flowPrev, getFlowPlay, onFlowPlayChange, type FlowPlayState } from "./flowPlay";

interface Props {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  onToast(msg: string, warn?: boolean): void;
}

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  zone: boolean;
}

/** Scene boxes of the step's nodes: an icon node with its image and caption, a zone's rectangle. */
function nodeBoxes(p: FlowPlayState): Box[] {
  const els = p.api.getSceneElements();
  const byId = new Map(els.map((e) => [e.id, e]));
  const out: Box[] = [];
  for (const id of p.view.nodes) {
    const el = byId.get(id);
    if (!el || el.isDeleted) continue;
    const zone = !!el.customData?.mydrawZone;
    const g = el.groupIds[0];
    const parts: ExcalidrawElement[] = !zone && g && (el.customData?.mydrawNode || el.type === "image") ? els.filter((e) => !e.isDeleted && e.groupIds[0] === g) : [el];
    const [x1, y1, x2, y2] = getCommonBounds(parts);
    out.push({ id, x: x1, y: y1, w: x2 - x1, h: y2 - y1, zone });
  }
  return out;
}

export function FlowPlayer({ tabId, getApi, onToast }: Props) {
  const [p, setP] = useState<FlowPlayState | null>(() => getFlowPlay());
  const [outlines, setOutlines] = useState<Box[]>([]);
  useEffect(() => onFlowPlayChange(() => setP(getFlowPlay())), []);
  const mine = p && p.tabId === tabId ? p : null;

  // Ids of the step that are gone from the drawing are dropped, with a warning.
  const missing = mine?.view.missing.length ?? 0;
  useEffect(() => {
    if (missing) onToast(`${missing} element${missing === 1 ? "" : "s"} of this step ${missing === 1 ? "is" : "are"} no longer in the drawing`, true);
  }, [mine?.flow.id, mine?.index, missing, onToast]);

  // Outlines follow scroll and zoom; boxes are re-read only when the scene changes.
  useEffect(() => {
    if (!mine) {
      setOutlines([]);
      return;
    }
    let raf = 0;
    let scene: unknown = null;
    let boxes: Box[] = [];
    let last = "";
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const api = getApi();
      if (!api) return;
      const els = api.getSceneElements();
      if (els !== scene) {
        scene = els;
        boxes = nodeBoxes(mine);
      }
      const st = api.getAppState();
      const z = st.zoom.value;
      const next = boxes.map((b) => ({ ...b, x: (b.x + st.scrollX) * z + st.offsetLeft, y: (b.y + st.scrollY) * z + st.offsetTop, w: b.w * z, h: b.h * z }));
      const key = next.map((o) => `${o.id}:${Math.round(o.x)}:${Math.round(o.y)}:${Math.round(o.w)}:${Math.round(o.h)}`).join("|");
      if (key !== last) {
        last = key;
        setOutlines(next);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mine, getApi]);

  useEffect(() => {
    if (!mine) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement || (a as HTMLElement | null)?.isContentEditable) return;
      const st = getApi()?.getAppState();
      if (st?.editingTextElement) return;
      if (e.key === "Escape") endFlow();
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") flowNext();
      else if (e.key === "ArrowLeft" || e.key === "PageUp") flowPrev();
      else if (e.key === "Enter" || e.key === "ArrowDown") flowOpenSub();
      else if (e.key === "ArrowUp") flowBack();
      else if (e.key === "Home") flowGo(0);
      else if (e.key === "End") flowGo(Number.MAX_SAFE_INTEGER);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mine, getApi]);

  if (!mine) return null;
  const step = mine.flow.steps[mine.index];
  const flows = getFlows(mine.api);
  const sub = step.sub ? flows.find((f) => f.id === step.sub) : null;
  const parents = mine.stack.slice(0, -1).map((f) => flows.find((g) => g.id === f.flowId)?.name ?? f.flowId);
  const last = mine.index === mine.flow.steps.length - 1;
  return (
    <>
      {outlines.map((o) => (
        <div key={o.id} className={`md-trace-box md-flow-box${o.zone ? " zone" : ""}`} data-id={o.id} style={{ left: o.x - 4, top: o.y - 4, width: o.w + 8, height: o.h + 8 }} />
      ))}
      <div className="md-flowplay" data-flow={mine.flow.id} data-index={mine.index} data-count={mine.flow.steps.length} data-depth={mine.stack.length - 1} onPointerDown={(e) => e.stopPropagation()}>
        <div className="md-flowplay-head">
          <span className="md-flowplay-name" title={[...parents, mine.flow.name].join(" › ")}>
            {[...parents, mine.flow.name].join(" › ")}
          </span>
          <span className="md-flowplay-count">
            {mine.index + 1} / {mine.flow.steps.length}
          </span>
        </div>
        <div className="md-flowplay-caption">{step.caption || <em>No caption</em>}</div>
        <div className="md-flowplay-buttons">
          {mine.stack.length > 1 && (
            <button type="button" className="md-brush-chip md-flowplay-back" title="Back to the flow this one was opened from (↑)" onClick={() => flowBack()}>
              ↑ Back
            </button>
          )}
          <button type="button" className="md-brush-chip md-flowplay-prev" title="Previous step (←)" disabled={mine.index === 0 && mine.stack.length < 2} onClick={() => flowPrev()}>
            ←
          </button>
          <button type="button" className="md-brush-chip md-flowplay-next" title="Next step (→ or space)" disabled={last && mine.stack.length < 2} onClick={() => flowNext()}>
            →
          </button>
          {sub && (
            <button type="button" className="md-brush-chip md-flowplay-sub" title="Open the detailed flow of this step (Enter)" onClick={() => flowOpenSub()}>
              Details: {sub.name} ↓
            </button>
          )}
          <button type="button" className="md-brush-done md-flowplay-end" title="End (Esc)" onClick={() => endFlow()}>
            Done
          </button>
        </div>
      </div>
    </>
  );
}
