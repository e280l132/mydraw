// Flow animation panel logic (web/src/FlowSection.tsx, palette; model in shared/flow.ts): which selected
// elements take a flow, and the one-undo-step change. Turning flow on also gives a solid arrow a dash.
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { flowOf, flowPatch, flowable, sameFlow, type Flow } from "../../shared/flow";
import type { El } from "./agent/sceneOps";
import { commitElements } from "./uiActions";

/** Maps an arrow's current flow to its next one (null = off). */
export type FlowChange = (current: Flow | null) => Flow | null;

/** Selected, unlocked arrows (plain lines have no direction to flow in). */
export function flowTargets(api: ExcalidrawImperativeAPI): El[] {
  const sel = api.getAppState().selectedElementIds;
  return api.getSceneElements().filter((e) => sel[e.id] && !e.locked && flowable(e)) as unknown as El[];
}

/** The common flow of `els` (null = none, "mixed"). */
export function commonFlow(els: readonly El[]): Flow | null | "mixed" {
  if (!els.length) return null;
  const first = flowOf(els[0]);
  return els.every((e) => sameFlow(flowOf(e), first)) ? first : "mixed";
}

/** Apply `change` to the selected arrows as ONE undo step; returns how many changed. */
export function applyFlow(api: ExcalidrawImperativeAPI, change: FlowChange): number {
  const out: ExcalidrawElement[] = [];
  for (const e of flowTargets(api)) {
    const cur = flowOf(e);
    const next = change(cur);
    if (sameFlow(cur, next)) continue;
    out.push(newElementWith(e as unknown as ExcalidrawElement, flowPatch(e as never, next) as never));
  }
  if (out.length) commitElements(api, out);
  return out.length;
}
