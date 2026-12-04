// Tidy and Re-layout (menu Diagram, command palette). Both work on the selection, or on the whole
// drawing when nothing is selected, and are one undo step.
//  - Tidy keeps the arrangement: rows/columns lined up, gaps evened, overlaps pushed apart, zones grown
//    (`tidyDrawing`, the MCP `tidy` tool).
//  - Re-layout is the agent's auto_layout: a fresh ELK layout that follows the drawing's direction and
//    reading order, applied only when it measures clearly cleaner than what is there (onlyIfBetter).
// The judgment a layout engine lacks (roles, meaning) comes from Claude: the MCP `tidy_diagram` prompt.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { autoLayout, tidyDrawing } from "./agent/diagram";
import { commitElements, selectedIds } from "./uiActions";
import { keptNote } from "../../shared/pin";
import { layoutKind } from "../../shared/layoutKinds";

export interface TidyOutcome {
  scope: "selection" | "all";
  changed: boolean;
  message: string;
}

const scopeText = (s: TidyOutcome["scope"]) => (s === "all" ? "the drawing" : "the selection");
/** " (2 pinned elements kept in place)" when the command left pinned ones alone. */
const keptSuffix = (r: { kept?: unknown }) => {
  const note = keptNote(Array.isArray(r.kept) ? r.kept.length : 0);
  return note ? ` (${note})` : "";
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function commit(api: ExcalidrawImperativeAPI, r: { changed: unknown[]; added: unknown[] }): boolean {
  if (!r.changed.length && !r.added.length) return false;
  commitElements(api, r.changed as ExcalidrawElement[], r.added as ExcalidrawElement[]);
  return true;
}

export function tidyLayout(api: ExcalidrawImperativeAPI): TidyOutcome {
  const sel = selectedIds(api);
  const scope = sel.length ? "selection" : "all";
  const r = tidyDrawing(api.getSceneElements() as never, api.getAppState(), { ids: sel.length ? sel : undefined });
  const changed = commit(api, r);
  const s = r.result as { rows: number; columns: number; evened: number; overlaps: number; kept?: string[] };
  if (!changed) return { scope, changed, message: `${scopeText(scope)[0].toUpperCase()}${scopeText(scope).slice(1)} is already tidy${keptSuffix(s)}. Try Auto layout for a fresh arrangement.` };
  const what = [s.rows && plural(s.rows, "row"), s.columns && plural(s.columns, "column")].filter(Boolean).join(" and ");
  const parts = [what && `lined up ${what}`, s.evened && `evened ${plural(s.evened, "spacing")}`, s.overlaps && `fixed ${plural(s.overlaps, "overlap")}`].filter(Boolean);
  return { scope, changed, message: `Tidied ${scopeText(scope)}: ${parts.join(", ") || "small moves"}${keptSuffix(s)}. Undo to go back.` };
}

/**
 * Diagram menu → Layout: lay the selection (or the drawing) out in the chosen shape, always applied
 * (unlike Re-layout); pinned elements stay put. One undo step.
 */
export async function layoutAs(api: ExcalidrawImperativeAPI, kindId: string): Promise<TidyOutcome> {
  const kind = layoutKind(kindId);
  if (!kind) throw new Error(`unknown layout "${kindId}"`);
  const sel = selectedIds(api);
  const scope = sel.length ? "selection" : "all";
  const r = await autoLayout(api.getSceneElements() as never, api.getAppState(), {
    ids: sel.length ? sel : undefined,
    algorithm: kind.algorithm,
    direction: kind.direction,
    routing: kind.routing,
    // Boxes without arrows follow the flow too (else "Flow right" would stack them in a column).
    chainIsolated: true,
  });
  const changed = commit(api, r);
  const res = r.result as { kept?: string[]; note?: string };
  if (!changed) return { scope, changed, message: res.note ? `Left ${scopeText(scope)} as it is: ${res.note}.` : `${kind.label}: ${scopeText(scope)} already has that layout${keptSuffix(res)}.` };
  return { scope, changed, message: `Laid out ${scopeText(scope)}: ${kind.label.toLowerCase()}${keptSuffix(res)}. Undo to go back.` };
}

export async function relayout(api: ExcalidrawImperativeAPI): Promise<TidyOutcome> {
  const sel = selectedIds(api);
  const scope = sel.length ? "selection" : "all";
  const r = await autoLayout(api.getSceneElements() as never, api.getAppState(), { ids: sel.length ? sel : undefined, onlyIfBetter: true });
  const changed = commit(api, r);
  const res = r.result as { scoreBefore?: number; scoreLayout?: number; quality?: { score?: number }; direction?: string; kept?: string[]; note?: string };
  if (!changed && res.note) return { scope, changed, message: `Left ${scopeText(scope)} as it is: ${res.note}.` };
  if (!changed) return { scope, changed, message: `No cleaner layout found for ${scopeText(scope)}: left as it is${keptSuffix(res)}.` };
  const gain = res.scoreBefore !== undefined && res.quality?.score !== undefined && !res.kept?.length ? ` (score ${Math.round(res.scoreBefore)} → ${Math.round(res.quality.score)}, lower is cleaner)` : "";
  return { scope, changed, message: `Re-laid out ${scopeText(scope)}${res.direction ? `, flowing ${res.direction}` : ""}${gain}${keptSuffix(res)}. Undo to go back.` };
}
