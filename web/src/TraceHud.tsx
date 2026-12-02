// Path tracing HUD (plan-upgrades item 28): the bar that shows while a trace is on (direction, depth,
// kinds, counts, Select them, Copy list, Export trace) and the accent outlines around the traced nodes.
// DOM overlay over the active tab (like QuickConnect's outline), never part of the scene or exports.
// Esc or a click on empty canvas ends the trace; a click on another node traces from it.
import { useEffect, useState } from "react";
import { getCommonBounds, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { traceListText } from "../../shared/trace";
import { elementAt } from "./library/pickColor";
import { selectInApp } from "./selectOps";
import { endTrace, getTrace, onTraceChange, retrace, setTraceInExports, traceNodeOf, type TraceState } from "./traceOps";
import type { MenuCommand } from "../../shared/types";

interface Props {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  onToast(msg: string, warn?: boolean): void;
  onCommand(cmd: MenuCommand): void;
}

interface Outline {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  start: boolean;
  zone: boolean;
}

interface SceneBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  start: boolean;
  zone: boolean;
}

const DEPTHS = [
  { value: 1, label: "1" },
  { value: 2, label: "2" },
  { value: 0, label: "All" },
];

/** Scene boxes of the traced nodes: an icon node with its image and caption, a zone's rectangle. */
function nodeBoxes(t: TraceState): SceneBox[] {
  const els = t.api.getSceneElements();
  const byId = new Map(els.map((e) => [e.id, e]));
  const out: SceneBox[] = [];
  for (const n of t.result.nodes) {
    const el = byId.get(n.id);
    if (!el || el.isDeleted) continue;
    const g = el.groupIds[0];
    const parts: ExcalidrawElement[] = !n.isZone && g && (el.customData?.mydrawNode || el.type === "image") ? els.filter((e) => !e.isDeleted && e.groupIds[0] === g) : [el];
    const [x1, y1, x2, y2] = getCommonBounds(parts);
    out.push({ id: n.id, x: x1, y: y1, w: x2 - x1, h: y2 - y1, start: t.result.start.includes(n.id), zone: n.isZone });
  }
  return out;
}

export function TraceHud({ tabId, getApi, onToast, onCommand }: Props) {
  const [t, setT] = useState<TraceState | null>(() => getTrace());
  const [outlines, setOutlines] = useState<Outline[]>([]);
  useEffect(() => onTraceChange(() => setT(getTrace())), []);
  const mine = t && t.tabId === tabId ? t : null;

  // Outlines follow scroll and zoom; boxes are re-read only when the scene changes.
  useEffect(() => {
    if (!mine) {
      setOutlines([]);
      return;
    }
    let raf = 0;
    let scene: unknown = null;
    let boxes: SceneBox[] = [];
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

  // Esc ends; a click on empty canvas ends; a click on another node traces from it.
  useEffect(() => {
    if (!mine) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) return;
      endTrace();
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      if (!(target instanceof HTMLCanvasElement) || !target.closest(`[data-md-tab="${tabId}"]`)) return;
      const api = getApi();
      if (!api) return;
      const st = api.getAppState();
      if (st.activeTool.type !== "selection") return;
      const p = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, st);
      const hit = elementAt(api, p.x, p.y);
      if (!hit) {
        endTrace();
        return;
      }
      const node = traceNodeOf(api, hit.id);
      const cur = getTrace();
      if (node && cur && !(cur.to === undefined && cur.from.length === 1 && cur.from[0] === node)) {
        try {
          retrace({ from: [node], to: undefined });
        } catch {
          // not traceable: leave the trace as it is
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [mine, tabId, getApi]);

  if (!mine) return null;
  const label = (id: string) => mine.graph.nodes.get(id)?.label ?? id;
  const isPath = mine.to !== undefined;
  const nodes = mine.result.nodes.length;
  const arrows = mine.result.arrows.length;
  const title = isPath
    ? mine.paths?.length
      ? mine.reversed
        ? `Paths ${label(mine.to!)} → ${label(mine.from[0])}`
        : `Paths ${label(mine.from[0])} → ${label(mine.to!)}`
      : `No path between ${label(mine.from[0])} and ${label(mine.to!)}`
    : `Tracing ${mine.from.map(label).join(", ")}`;
  const count = isPath ? `${mine.paths?.length ?? 0} path${mine.paths?.length === 1 ? "" : "s"} · ${nodes} nodes · ${arrows} arrows` : `${nodes} node${nodes === 1 ? "" : "s"} · ${arrows} arrow${arrows === 1 ? "" : "s"}`;
  const toggleKind = (k: string) => retrace({ kinds: mine.kinds.includes(k) ? mine.kinds.filter((x) => x !== k) : [...mine.kinds, k] });
  const copyList = async () => {
    const text = isPath && mine.paths?.length ? mine.paths.map((p) => p.nodes.map(label).join(" → ")).join("\n") : traceListText(mine.result);
    try {
      await window.mydraw.copyToClipboard({ text });
      onToast(isPath ? "Paths copied" : `${nodes} nodes copied`);
    } catch (e) {
      onToast(`Could not copy: ${(e as Error).message}`, true);
    }
  };
  return (
    <>
      {outlines.map((o) => (
        <div key={o.id} className={`md-trace-box${o.start ? " start" : ""}${o.zone ? " zone" : ""}`} data-id={o.id} style={{ left: o.x - 4, top: o.y - 4, width: o.w + 8, height: o.h + 8 }} />
      ))}
      <div className="md-trace-hud" data-mode={isPath ? "path" : "trace"} data-direction={mine.direction} onPointerDown={(e) => e.stopPropagation()}>
        <span className="md-trace-title" title={title}>
          {title}
        </span>
        {!isPath && (
          <span className="md-brush-chips">
            {(["down", "up", "both"] as const).map((d) => (
              <button key={d} type="button" className={`md-brush-chip md-trace-dir${mine.direction === d ? " active" : ""}`} data-dir={d} title={d === "down" ? "Downstream: what it reaches (what breaks if it is down)" : d === "up" ? "Upstream: what depends on it / reaches it" : "Both directions"} onClick={() => retrace({ direction: d })}>
                {d === "down" ? "Down" : d === "up" ? "Up" : "Both"}
              </button>
            ))}
          </span>
        )}
        {!isPath && (
          <span className="md-brush-chips" title="Depth: arrows away from the start">
            {DEPTHS.map((d) => (
              <button key={d.value} type="button" className={`md-brush-chip md-trace-depth${mine.depth === d.value ? " active" : ""}`} data-depth={d.value} onClick={() => retrace({ depth: d.value })}>
                {d.label}
              </button>
            ))}
          </span>
        )}
        {mine.graph.kinds.length > 0 && (
          <span className="md-brush-chips" title="Only arrows of these kinds (none = all arrows)">
            {mine.graph.kinds.map((k) => (
              <button key={k} type="button" className={`md-brush-chip md-trace-kind${mine.kinds.includes(k) ? " active" : ""}`} data-kind={k} onClick={() => toggleKind(k)}>
                {k}
              </button>
            ))}
          </span>
        )}
        <span className="md-trace-count" data-nodes={nodes} data-arrows={arrows}>
          {count}
        </span>
        <button
          type="button"
          className="md-brush-chip md-trace-select"
          onClick={() => {
            const api = getApi();
            if (api) selectInApp(api, [...mine.result.nodes.map((n) => n.id), ...mine.result.arrows]);
          }}
        >
          Select them
        </button>
        <button type="button" className="md-brush-chip md-trace-copy" onClick={() => void copyList()}>
          Copy list
        </button>
        <button type="button" className="md-brush-chip md-trace-saveflow" title="Save this trace as a flow to play step by step (one step per depth, or per hop of a path)" onClick={() => onCommand({ type: "saveTraceAsFlow" })}>
          Save as flow
        </button>
        <button type="button" className={`md-brush-chip md-trace-export${mine.inExports ? " active" : ""}`} title="Exports, Copy as and previews dim like the screen while this is on" onClick={() => setTraceInExports(!mine.inExports)}>
          Export trace
        </button>
        <button type="button" className="md-brush-done md-trace-close" title="End the trace (Esc)" onClick={() => endTrace()}>
          Done
        </button>
      </div>
    </>
  );
}
