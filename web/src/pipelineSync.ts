// App side of the element pipeline (web/src/elementPipeline.ts): what the patched hit tests can't catch.
// - Select all, undo/redo and agent `select` can still select a hidden element: App's onChange calls
//   `deselectHidden`, which drops those ids (NEVER: selection only).
// - When a stage is added, removed or changes its answers, every drawing re-renders (`repaint`) and
//   loses hidden ids from its selection.
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { hiddenSelection } from "./elementPipeline";

export function deselectHidden(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], appState: AppState): boolean {
  const hidden = hiddenSelection(elements, appState.selectedElementIds);
  if (!hidden.length) return false;
  const drop = new Set(hidden);
  const selectedElementIds = Object.fromEntries(Object.entries(appState.selectedElementIds).filter(([id, on]) => on && !drop.has(id)));
  // Not inside Excalidraw's own onChange call.
  queueMicrotask(() => api.updateScene({ appState: { selectedElementIds } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER }));
  return true;
}

/** Re-render a drawing's static canvas (replacing the elements with themselves bumps the scene nonce). */
export function repaint(api: ExcalidrawImperativeAPI) {
  api.updateScene({ elements: api.getSceneElementsIncludingDeleted(), captureUpdate: CaptureUpdateAction.NEVER });
}
