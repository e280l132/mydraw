// Edit label (context menu on one arrow or line): straight into typing its label. An arrow's label is
// Excalidraw's own bound text (a double-click at its middle edits or adds it). Excalidraw binds no text
// to a line, so a line's label is a text grouped with it (customData LINE_LABEL_KEY = the line's id),
// added on first use and edited the same way. Start / End label: the end labels of shared/endLabels.ts
// (free texts kept beside an end), added with a placeholder and opened for typing.
import { CaptureUpdateAction, convertToExcalidrawElements, sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { LINE_LABEL_KEY, polylineMidpoint } from "../../shared/lineLabel";
import { endLabelsOf, type ArrowEnd } from "../../shared/endLabels";
import { setEndLabel, type El } from "./agent/sceneOps";
import { commitElements } from "./uiActions";

type Linear = El & { type: "arrow" | "line"; points: readonly (readonly [number, number])[] };

/** The one arrow or line selected (its own label may be selected with it), else null. */
export function labelTarget(api: ExcalidrawImperativeAPI): Linear | null {
  const sel = api.getAppState().selectedElementIds;
  const els = api.getSceneElements().filter((e) => sel[e.id]) as unknown as El[];
  const linear = els.filter((e) => e.type === "arrow" || e.type === "line");
  if (linear.length !== 1) return null;
  const l = linear[0] as Linear;
  const isOwnLabel = (e: El) => e.type === "text" && ((e as { containerId?: string }).containerId === l.id || e.customData?.[LINE_LABEL_KEY] === l.id);
  const isEndLabel = (e: El) => e.type === "text" && (e.customData?.mydrawEndLabelOf as { arrow?: string } | undefined)?.arrow === l.id;
  return els.every((e) => e === l || isOwnLabel(e) || isEndLabel(e)) ? l : null;
}

/** The label the target already has: bound text of an arrow, the grouped text of a line. */
function labelOf(api: ExcalidrawImperativeAPI, l: Linear): El | undefined {
  const els = api.getSceneElements() as unknown as El[];
  return l.type === "arrow" ? els.find((e) => e.type === "text" && (e as { containerId?: string }).containerId === l.id) : els.find((e) => e.type === "text" && e.customData?.[LINE_LABEL_KEY] === l.id);
}

export const hasLabel = (api: ExcalidrawImperativeAPI, l: Linear) => !!labelOf(api, l);

/** Double-click the canvas at a scene point, as the user would. */
function doubleClickAt(api: ExcalidrawImperativeAPI, sceneX: number, sceneY: number): void {
  const p = sceneCoordsToViewportCoords({ sceneX, sceneY }, api.getAppState());
  const canvas = document.elementsFromPoint(p.x, p.y).find((e) => e instanceof HTMLCanvasElement);
  canvas?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, view: window }));
}

export function editLabel(api: ExcalidrawImperativeAPI): void {
  const l = labelTarget(api);
  if (!l) return;
  let label = labelOf(api, l);
  if (!label && l.type === "line") {
    // A text half way along the line, grouped with it so they move together.
    const mid = polylineMidpoint(l.points);
    const st = api.getAppState();
    const group = l.groupIds.length ? null : `ll-${l.id}`;
    const [made] = convertToExcalidrawElements([
      { type: "text", x: l.x + mid.x, y: l.y + mid.y, text: "Label", fontSize: st.currentItemFontSize, fontFamily: st.currentItemFontFamily, strokeColor: l.strokeColor, textAlign: "center" } as never,
    ]);
    const text = { ...made, x: made.x - made.width / 2, y: made.y - made.height - 4, groupIds: group ? [group] : [...l.groupIds], frameId: l.frameId ?? null, customData: { [LINE_LABEL_KEY]: l.id } } as unknown as El;
    commitElements(api, group ? [{ ...l, groupIds: [group] } as El] : [], [text]);
    label = text;
  }
  // Select it the way a double-click inside its group would, then double-click its middle.
  api.updateScene({
    appState: { editingGroupId: (label ?? l).groupIds[0] ?? null, selectedElementIds: { [l.id]: true }, selectedGroupIds: {} } as Partial<AppState> as AppState,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  requestAnimationFrame(() => {
    const live = (api.getSceneElements() as unknown as El[]).find((e) => e.id === (label ?? l).id);
    if (!live) return;
    if (live.type === "text") return doubleClickAt(api, live.x + live.width / 2, live.y + live.height / 2);
    const mid = polylineMidpoint((live as Linear).points);
    doubleClickAt(api, live.x + mid.x, live.y + mid.y);
  });
}

/** The text of the arrow's / line's start or end label, if it has one. */
export function endLabelText(api: ExcalidrawImperativeAPI, l: Linear, end: ArrowEnd): string | undefined {
  return endLabelsOf(l.id, api.getSceneElements() as never)[end]?.text;
}

/** Start / End label: add one (placeholder "Label", selected for typing) or edit the one there. */
export function editEndLabel(api: ExcalidrawImperativeAPI, end: ArrowEnd): void {
  const l = labelTarget(api);
  if (!l) return;
  let id = endLabelsOf(l.id, api.getSceneElements() as never)[end]?.id;
  if (!id) {
    const map = new Map((api.getSceneElementsIncludingDeleted() as unknown as El[]).map((e) => [e.id, e]));
    const r = setEndLabel(l, end, "Label", map, api.getAppState() as AppState);
    commitElements(api, r.changed, r.added);
    id = r.added[0]?.id ?? r.changed[0]?.id;
  }
  if (!id) return;
  api.updateScene({ appState: { editingGroupId: null, selectedElementIds: { [id]: true }, selectedGroupIds: {} } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER });
  requestAnimationFrame(() => {
    const t = (api.getSceneElements() as unknown as El[]).find((e) => e.id === id);
    if (t) doubleClickAt(api, t.x + t.width / 2, t.y + t.height / 2);
  });
}
