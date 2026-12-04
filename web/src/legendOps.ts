// Insert → Legend: the same legend as the MCP add_legend tool (web/src/agent/diagram.ts buildLegend),
// for the selection or the whole drawing, replacing an old legend. One undo step.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { buildLegend } from "./agent/diagram";

type El = Parameters<typeof buildLegend>[0][number];

/** Adds a legend; returns how many rows it has (0 = nothing to explain, nothing added). */
export function addLegend(api: ExcalidrawImperativeAPI): number {
  const scene = api.getSceneElements() as unknown as El[];
  const st = api.getAppState();
  const sel = st.selectedElementIds;
  const picked = scene.filter((e) => sel[e.id]);
  const legend = buildLegend(picked.length ? picked : scene, {
    title: "Legend",
    fontFamily: st.currentItemFontFamily as number,
    roughness: st.currentItemRoughness,
    ink: st.currentItemStrokeColor,
  });
  const rows = legend.filter((e) => e.type === "text").length - 1;
  if (rows <= 0) return 0;
  const old = new Set(scene.filter((e) => e.customData?.mydrawLegend).map((e) => e.id));
  const all = api.getSceneElementsIncludingDeleted() as unknown as El[];
  const kept = all.map((e) => (old.has(e.id) ? (newElementWith(e as never, { isDeleted: true } as never) as unknown as El) : e));
  api.updateScene({ elements: [...kept, ...legend] as never, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  api.scrollToContent(legend as never, { animate: true });
  return rows;
}
