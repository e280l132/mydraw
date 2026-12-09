// Dimension lines (item 7): an arrow with bar ends whose label is its length in the drawing's units
// (customData.mydrawDimension, shared/scale.ts). "Dimension line" (palette) arms the arrow tool; the
// next arrow drawn becomes one. Labels follow the length and the scale: App's onChange runs
// `syncDimensions`, which relabels (AFTER_COMMIT, so it joins the drag or the edit that changed them)
// once the pointer is up. "Measure selected lines" sums lengths (cable runs).
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { DIMENSION_KEY, elementLength, formatLength, type DrawingScale } from "../../shared/scale";
import { applyUpdates, boundTextOf, type El, type ElMap } from "./agent/sceneOps";
import { getScale } from "./drawingMeta";
import { selectedIds } from "./uiActions";
import { AFTER_COMMIT } from "./afterCommit";

type Loose = Record<string, unknown>;

export const isDimension = (e: { customData?: Loose | null }) => !!e.customData?.[DIMENSION_KEY];

/** The label a dimension line should show. */
export function dimensionText(el: El, scale: DrawingScale | null): string {
  return formatLength(elementLength(el as never), scale);
}

/** Skeleton fields that make an arrow a dimension line. */
export function dimensionFields(): Loose {
  return { startArrowhead: "bar", endArrowhead: "bar", customData: { [DIMENSION_KEY]: true } };
}

/** Per tab: the next arrow drawn becomes a dimension line. */
const armed = new WeakSet<ExcalidrawImperativeAPI>();
const known = new WeakMap<ExcalidrawImperativeAPI, Set<string>>();

export function armDimension(api: ExcalidrawImperativeAPI): void {
  armed.add(api);
  known.set(api, new Set(api.getSceneElements().map((e) => e.id)));
  api.setActiveTool({ type: "arrow" });
  // Run from the palette, its closing (focus back to the canvas) could reset the tool: set it again.
  requestAnimationFrame(() => {
    if (armed.has(api) && api.getAppState().activeTool.type !== "arrow") api.setActiveTool({ type: "arrow" });
  });
}

/**
 * Called from App's onChange: stamp a just-drawn arrow when armed, and keep every dimension's label
 * equal to its length. Deferred (Excalidraw is inside its own update) and only with the pointer up.
 */
export function syncDimensions(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], st: AppState): void {
  const busy = st.cursorButton === "down" || !!st.newElement || !!(st as AppState & { multiElement?: unknown }).multiElement || !!st.editingTextElement;
  if (busy) return;
  const live = (elements as readonly El[]).filter((e) => !e.isDeleted);
  const map: ElMap = new Map(live.map((e) => [e.id, e]));
  const scale = getScale(api);
  const updates: Loose[] = [];
  const stamped: El[] = [];
  if (armed.has(api)) {
    const before = known.get(api) ?? new Set();
    const fresh = live.find((e) => e.type === "arrow" && !before.has(e.id) && !isDimension(e));
    if (fresh) {
      armed.delete(api);
      stamped.push(newElementWith(fresh, dimensionFields() as never) as El);
      map.set(fresh.id, stamped[0]);
    }
  }
  for (const e of map.values()) {
    if (e.type !== "arrow" || !isDimension(e)) continue;
    const text = dimensionText(e, scale);
    const label = boundTextOf(e, map) as (El & { text?: string }) | undefined;
    if (label?.text !== text) updates.push({ id: e.id, label: text });
  }
  if (!updates.length && !stamped.length) return;
  queueMicrotask(() => {
    const scene = api.getSceneElements() as El[];
    const withStamp = stamped.length ? scene.map((e) => stamped.find((s) => s.id === e.id) ?? e) : scene;
    const r = updates.length ? applyUpdates(updates, withStamp, api.getAppState()) : { changed: [] as El[], added: [] as El[] };
    const changed = new Map([...stamped, ...r.changed].map((e) => [e.id, e]));
    api.updateScene({
      elements: [...(api.getSceneElementsIncludingDeleted() as El[]).map((e) => changed.get(e.id) ?? e), ...r.added] as ExcalidrawElement[],
      captureUpdate: AFTER_COMMIT,
    });
  });
}

/** Palette "Measure selected lines": the total length of the selected lines and arrows. */
export function measureSelection(api: ExcalidrawImperativeAPI): { message: string; warn?: boolean } {
  const map = new Map((api.getSceneElements() as El[]).map((e) => [e.id, e]));
  const lines = selectedIds(api).map((id) => map.get(id)!).filter((e) => e && (e.type === "line" || e.type === "arrow" || e.type === "freedraw"));
  if (!lines.length) return { message: "Select lines or arrows to measure", warn: true };
  const total = lines.reduce((n, e) => n + elementLength(e as never), 0);
  const scale = getScale(api);
  return { message: `Total length: ${formatLength(total, scale)} (${lines.length} ${lines.length === 1 ? "line" : "lines"})${scale ? "" : ". Set a drawing scale to measure in real units"}` };
}

/** "W 3 m × H 1.5 m" for the selection when the drawing has a scale (null without one or nothing selected). */
export function selectionMeasure(api: ExcalidrawImperativeAPI | undefined, _tick?: number): string | null {
  void _tick;
  if (!api) return null;
  const scale = getScale(api);
  if (!scale) return null;
  const sel = api.getAppState().selectedElementIds;
  const els = api.getSceneElements().filter((e) => sel[e.id] && !e.isDeleted);
  if (!els.length) return null;
  if (els.length === 1 && (els[0].type === "line" || els[0].type === "arrow")) return `Length ${formatLength(elementLength(els[0] as never), scale)}`;
  const x1 = Math.min(...els.map((e) => e.x));
  const y1 = Math.min(...els.map((e) => e.y));
  const x2 = Math.max(...els.map((e) => e.x + e.width));
  const y2 = Math.max(...els.map((e) => e.y + e.height));
  return `W ${formatLength(x2 - x1, scale)} × H ${formatLength(y2 - y1, scale)}`;
}
