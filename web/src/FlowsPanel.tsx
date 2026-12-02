// Flows panel (plan-upgrades item 29): a floating window to write a drawing's flows. + Flow, + Step from
// the selection, captions, reorder, camera (fit / keep), a step's detailed sub-flow, Play. Flows live in
// the drawing meta (web/src/drawingMeta.ts getFlows / setFlows): saved with the drawing, not part of
// undo (like rules and data sources). The window is dragged by its title; its place is kept.
import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { upsertFlow, type Flow, type FlowStep } from "../../shared/flows";
import { FLOWS_EVENT, getFlows, setFlows } from "./drawingMeta";
import { getFlowPlay, onFlowPlayChange, playFlow, selectionForFlow } from "./flowPlay";
import { selectInApp } from "./selectOps";

interface Props {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  onClose(): void;
  onToast(msg: string, warn?: boolean): void;
  /** Present the flow as full-screen slides (one per step). */
  onPresent(flowId: string): void;
}

const POS_KEY = "mydraw.flowsPanelPos";
const SEL_KEY = "mydraw.flowsPanelFlow";

function savedPos(): { left: number; top: number } | null {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as { left: number; top: number } | null;
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) return { left: Math.min(Math.max(0, p.left), window.innerWidth - 120), top: Math.min(Math.max(0, p.top), window.innerHeight - 60) };
  } catch {
    // ignore
  }
  return null;
}

export function FlowsPanel({ tabId, getApi, onClose, onToast, onPresent }: Props) {
  const [flows, setList] = useState<Flow[]>(() => {
    const api = getApi();
    return api ? getFlows(api) : [];
  });
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem(SEL_KEY));
  const [pos, setPos] = useState(savedPos);
  const [playing, setPlaying] = useState(() => getFlowPlay());
  useEffect(() => onFlowPlayChange(() => setPlaying(getFlowPlay())), []);

  useEffect(() => {
    const on = (e: Event) => {
      const api = getApi();
      const d = (e as CustomEvent<{ api?: ExcalidrawImperativeAPI }>).detail;
      if (api && (!d?.api || d.api === api)) setList(getFlows(api));
    };
    window.addEventListener(FLOWS_EVENT, on);
    return () => window.removeEventListener(FLOWS_EVENT, on);
  }, [getApi]);

  const flow = flows.find((f) => f.id === selected) ?? flows[0] ?? null;
  useEffect(() => {
    if (flow) localStorage.setItem(SEL_KEY, flow.id);
  }, [flow]);

  const write = useCallback(
    (next: Flow[]) => {
      const api = getApi();
      if (!api) return;
      setList(setFlows(api, next));
    },
    [getApi],
  );
  const patchFlow = (patch: Partial<Flow>) => flow && write(flows.map((f) => (f.id === flow.id ? { ...f, ...patch } : f)));
  const patchStep = (i: number, patch: Partial<FlowStep>) => flow && patchFlow({ steps: flow.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });

  const fromSelection = (): string[] | null => {
    const api = getApi();
    const ids = api ? selectionForFlow(api) : [];
    if (!ids.length) {
      onToast("Select the shapes, icons, zones or arrows this step shows first", true);
      return null;
    }
    return ids;
  };

  const addFlow = () => {
    const api = getApi();
    const sel = api ? selectionForFlow(api) : [];
    const { flows: next, flow: made } = upsertFlow(flows, { name: `Flow ${flows.length + 1}`, steps: sel.length ? [{ caption: "", ids: sel, camera: "fit" }] : [] });
    write(next);
    setSelected(made.id);
  };
  const addStep = () => {
    const ids = fromSelection();
    if (ids && flow) patchFlow({ steps: [...flow.steps, { caption: "", ids, camera: "fit" }] });
  };
  const move = (i: number, d: -1 | 1) => {
    if (!flow) return;
    const steps = [...flow.steps];
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    patchFlow({ steps });
  };
  const play = (index = 0) => {
    const api = getApi();
    if (!api || !flow) return;
    try {
      playFlow(tabId, api, flow.id, index);
    } catch (e) {
      onToast((e as Error).message, true);
    }
  };

  const onHeadDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, input, select")) return;
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    const mv = (ev: PointerEvent) => setPos({ left: Math.min(Math.max(0, ev.clientX - dx), window.innerWidth - 120), top: Math.min(Math.max(0, ev.clientY - dy), window.innerHeight - 40) });
    const up = (ev: PointerEvent) => {
      mv(ev);
      localStorage.setItem(POS_KEY, JSON.stringify({ left: ev.clientX - dx, top: ev.clientY - dy }));
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  const playingHere = playing && playing.tabId === tabId ? playing : null;
  return (
    <div className="md-flows" role="dialog" aria-label="Flows" style={pos ? { left: pos.left, top: pos.top } : { right: 16, top: 120 }} onKeyDown={(e) => e.stopPropagation()}>
      <div className="md-flows-head" onPointerDown={onHeadDown}>
        <span>Flows</span>
        <button type="button" className="md-minimap-close md-flows-close" aria-label="Close flows" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="md-flows-bar">
        <select className="md-flows-pick" value={flow?.id ?? ""} onChange={(e) => setSelected(e.target.value)} disabled={!flows.length} aria-label="Flow">
          {!flows.length && <option value="">No flows yet</option>}
          {flows.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} ({f.steps.length})
            </option>
          ))}
        </select>
        <button type="button" className="md-brush-chip md-flows-add" title="New flow (its first step = the selection, if any)" onClick={addFlow}>
          + Flow
        </button>
      </div>
      {flow && (
        <>
          <div className="md-flows-bar">
            <input className="md-flows-name" value={flow.name} aria-label="Flow name" onChange={(e) => patchFlow({ name: e.target.value })} />
            <button type="button" className="md-brush-chip md-flows-play" disabled={!flow.steps.length} title="Play from the first step (← → step, Esc ends)" onClick={() => play(0)}>
              ▶ Play
            </button>
            <button type="button" className="md-brush-chip md-flows-present" disabled={!flow.steps.length} title="Present: full-screen slides, one per step (detailed flows after their step)" onClick={() => onPresent(flow.id)}>
              Present
            </button>
            <button
              type="button"
              className="md-brush-chip md-flows-delete"
              title="Delete this flow"
              onClick={() => {
                write(flows.filter((f) => f.id !== flow.id));
                setSelected(null);
              }}
            >
              Delete
            </button>
          </div>
          <ol className="md-flows-steps">
            {flow.steps.map((s, i) => (
              <li key={i} className={`md-flows-step${playingHere?.flow.id === flow.id && playingHere.index === i ? " current" : ""}`} data-index={i}>
                <div className="md-flows-step-row">
                  <span className="md-flows-num">{i + 1}</span>
                  <textarea className="md-flows-caption" rows={2} placeholder="Caption" value={s.caption} onChange={(e) => patchStep(i, { caption: e.target.value })} />
                </div>
                <div className="md-flows-step-row md-flows-step-tools">
                  <button type="button" className="md-brush-chip md-flows-show" title="Play from this step" onClick={() => play(i)}>
                    ▶
                  </button>
                  <button
                    type="button"
                    className="md-brush-chip md-flows-ids"
                    title="Select what this step shows"
                    onClick={() => {
                      const api = getApi();
                      if (api) selectInApp(api, s.ids);
                    }}
                  >
                    {s.ids.length} item{s.ids.length === 1 ? "" : "s"}
                  </button>
                  <button
                    type="button"
                    className="md-brush-chip md-flows-set"
                    title="Show the current selection in this step instead"
                    onClick={() => {
                      const ids = fromSelection();
                      if (ids) patchStep(i, { ids });
                    }}
                  >
                    = Selection
                  </button>
                  <button type="button" className={`md-brush-chip md-flows-camera${s.camera === "keep" ? " active" : ""}`} data-camera={s.camera} title={s.camera === "fit" ? "Camera: zoom to what this step shows (click: keep the view)" : "Camera: keep the view (click: zoom to the step)"} onClick={() => patchStep(i, { camera: s.camera === "fit" ? "keep" : "fit" })}>
                    {s.camera === "fit" ? "Zoom" : "Keep view"}
                  </button>
                  <select className="md-flows-sub" value={s.sub ?? ""} title="A more detailed flow this step can open" aria-label="Detail flow" onChange={(e) => patchStep(i, { sub: e.target.value || undefined })}>
                    <option value="">No detail</option>
                    {flows
                      .filter((f) => f.id !== flow.id)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          ↓ {f.name}
                        </option>
                      ))}
                  </select>
                  <button type="button" className="md-brush-chip md-flows-up" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button type="button" className="md-brush-chip md-flows-down" title="Move down" disabled={i === flow.steps.length - 1} onClick={() => move(i, 1)}>
                    ↓
                  </button>
                  <button type="button" className="md-brush-chip md-flows-remove" title="Delete this step" onClick={() => patchFlow({ steps: flow.steps.filter((_, k) => k !== i) })}>
                    ×
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="md-brush-chip md-flows-addstep" title="Add a step showing the selected shapes, icons, zones and arrows" onClick={addStep}>
            + Step from selection
          </button>
        </>
      )}
      {!flows.length && <p className="md-flows-empty">A flow walks through the diagram step by step: select what the first step shows and press + Flow. Play dims everything else.</p>}
    </div>
  );
}
