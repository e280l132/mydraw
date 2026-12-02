// Flow animation section of the style panel (plan-upgrades item 27): a toggle (.md-flow) that makes the
// selected arrows' dashes march toward the arrowhead, and a speed control (slow / normal / fast). Shown
// only while arrows are selected. One undo step per change. Model: shared/flow.ts.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { FLOW_SPEEDS, type Flow, type FlowSpeed } from "../../shared/flow";
import { applyFlow, commonFlow, flowTargets } from "./flowOps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** App's tick: bumped when the selection or a selected element changes. */
  tick: number;
  onToast(msg: string, isError?: boolean): void;
}

const SPEED_LABEL: Record<FlowSpeed, string> = { slow: "Slow", normal: "Normal", fast: "Fast" };
/** One chevron per speed step: keeps the row on one line. */
const SPEED_MARK: Record<FlowSpeed, string> = { slow: "›", normal: "››", fast: "›››" };

export function FlowSection({ api, tick }: Props) {
  if (!api) return null;
  void tick;
  const targets = flowTargets(api);
  if (!targets.length) return null;
  const current = commonFlow(targets);
  const on = current !== null && current !== "mixed";
  const speed: FlowSpeed | null = on ? current.speed : null;
  const set = (change: (cur: Flow | null) => Flow | null) => {
    applyFlow(api, change);
  };

  return (
    <fieldset className="md-style md-flow-section" data-md-section="flow" data-flow={current === "mixed" ? "mixed" : (speed ?? "off")} onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Flow animation</span>
      </legend>
      <div className="buttonList md-flow-row" role="group" aria-label="Flow animation">
        <button
          type="button"
          className={`md-flow${on ? " on" : ""}`}
          aria-pressed={on}
          title={on ? "Stop the flow" : "Animate the dashes toward the arrowhead"}
          onClick={() => set((cur) => (cur ? null : { speed: "normal" }))}
        >
          Flow
        </button>
        {FLOW_SPEEDS.map((s) => (
          <button
            type="button"
            key={s}
            className={`md-flow-speed${speed === s ? " on" : ""}`}
            data-speed={s}
            aria-pressed={speed === s}
            aria-label={`${SPEED_LABEL[s]} flow`}
            title={`${SPEED_LABEL[s]} flow`}
            onClick={() => set(() => ({ speed: s }))}
          >
            {SPEED_MARK[s]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
