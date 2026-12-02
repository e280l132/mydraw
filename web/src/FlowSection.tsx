// Flow animation section of the style panel (plan-upgrades item 27): a style dropdown (Off, marching
// dashes, reverse, both ways, packets, pulse, comet, breathe, draw on) and a speed dropdown, in one row.
// Shown only while arrows are selected. One undo step per change. Model: shared/flow.ts.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { FLOW_SPEEDS, FLOW_STYLES, FLOW_STYLE_LABEL, resolveFlowInput, type FlowSpeed, type FlowStyle } from "../../shared/flow";
import { applyFlow, commonFlow, flowTargets } from "./flowOps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** App's tick: bumped when the selection or a selected element changes. */
  tick: number;
  onToast(msg: string, isError?: boolean): void;
}

const SPEED_LABEL: Record<FlowSpeed, string> = { slow: "Slow", normal: "Normal", fast: "Fast" };

export function FlowSection({ api, tick }: Props) {
  if (!api) return null;
  void tick;
  const targets = flowTargets(api);
  if (!targets.length) return null;
  const current = commonFlow(targets);
  const mixed = current === "mixed";
  const flow = current === "mixed" ? null : current;

  return (
    <fieldset className="md-style md-flow-section" data-md-section="flow" data-flow={mixed ? "mixed" : flow ? flow.style : "off"} data-speed={flow?.speed} onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Flow animation</span>
      </legend>
      <div className="md-flow-row" role="group" aria-label="Flow animation">
        <select
          className="md-flow-style"
          aria-label="Flow style"
          title="Animation style for the selected arrows"
          value={mixed ? "mixed" : (flow?.style ?? "off")}
          onChange={(e) => {
            const v = e.target.value;
            applyFlow(api, (cur) => (v === "off" ? null : resolveFlowInput({ style: v as FlowStyle }, cur)));
          }}
        >
          {mixed && (
            <option value="mixed" disabled>
              Mixed
            </option>
          )}
          <option value="off">Off</option>
          {FLOW_STYLES.map((s) => (
            <option key={s} value={s}>
              {FLOW_STYLE_LABEL[s]}
            </option>
          ))}
        </select>
        <select
          className="md-flow-speed"
          aria-label="Flow speed"
          title="Flow speed"
          disabled={!flow}
          value={flow?.speed ?? "normal"}
          onChange={(e) => applyFlow(api, (cur) => (cur ? resolveFlowInput({ speed: e.target.value as FlowSpeed }, cur) : null))}
        >
          {FLOW_SPEEDS.map((s) => (
            <option key={s} value={s}>
              {SPEED_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}
