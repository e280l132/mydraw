// "Line jumps everywhere" (a drawing setting, shared/lineJumps.ts): the drawing meta keeps the setting,
// and every arrow / line without a jump of its own carries an automatic stamp ({...jump, auto: true}),
// so drawing, exports, the CLI and draw.io need no knowledge of the setting.
// Stamps are view-like data (like the setting itself, which lives in the meta and is not in undo):
// they are written with CaptureUpdateAction.NEVER. App's onChange calls `syncAutoJumps`, which keeps them
// right after anything (new arrows from the user, the agent, paste, undo/redo, reload).
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { autoJumpChanges, jumpsToString, type Jump } from "../../shared/lineJumps";
import { getJumps, setJumpsMeta } from "./drawingMeta";

export interface AutoJumpTracker {
  known: Set<string> | null;
}
export const newAutoJumpTracker = (): AutoJumpTracker => ({ known: null });

function apply(api: ExcalidrawImperativeAPI, changes: { el: ExcalidrawElement; customData: Record<string, unknown> }[]) {
  if (!changes.length) return 0;
  const byId = new Map(changes.map((c) => [c.el.id, newElementWith(c.el, { customData: c.customData } as never)]));
  api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map((e) => {
      const c = byId.get(e.id);
      // Only when the element is still the version we looked at (a newer edit wins; the next pass catches up).
      return c && e.version === c.version - 1 ? c : e;
    }),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  return byId.size;
}

/** Turn "line jumps everywhere" on (a style and size) or off for a drawing. Returns how many arrows changed. */
export function setJumpsEverywhere(api: ExcalidrawImperativeAPI, jumps: Jump | null): number {
  setJumpsMeta(api, jumps);
  return apply(api, autoJumpChanges(api.getSceneElements() as ExcalidrawElement[], jumps) as never);
}

/**
 * App's onChange: with the setting on, every arrow / line without its own jump gets the stamp (cheap and
 * idempotent, so undo / redo / paste / agent changes are all caught); with it off, new elements lose stamps
 * they brought along (pasted from a drawing that has it on). Skipped while something is being drawn.
 */
export function syncAutoJumps(api: ExcalidrawImperativeAPI, t: AutoJumpTracker, elements: readonly ExcalidrawElement[], st: AppState): void {
  const prev = t.known;
  const ids = new Set<string>();
  for (const e of elements) if (!e.isDeleted) ids.add(e.id);
  t.known = ids;
  const busy = st.newElement || (st as AppState & { multiElement?: unknown }).multiElement || st.editingTextElement;
  if (busy) return;
  const jumps = getJumps(api);
  let only: Set<string> | undefined;
  if (!jumps) {
    if (!prev) return;
    only = new Set([...ids].filter((id) => !prev.has(id)));
    if (!only.size) return;
  }
  const changes = autoJumpChanges(elements, jumps, only);
  if (!changes.length) return;
  // Deferred: Excalidraw is still inside its own update when onChange runs.
  queueMicrotask(() => apply(api, changes as never));
}

/** Label for menus and toasts. */
export const jumpsLabel = (j: Jump | null) => (j ? `${j.style === "arc" ? "Arc" : "Gap"} ${j.size} px` : "Off");
export { jumpsToString };
