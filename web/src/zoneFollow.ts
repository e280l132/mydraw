// A zone's contents follow it when the zone is moved by hand (or by any edit that moves only the
// zone rectangle). Agent `move` already carries contents; those elements have moved too, so they
// are left alone here.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import { badgeFixes } from "../../shared/stepBadges";
import { endLabelFixes, endLabelRef } from "../../shared/endLabels";
import { anyPinned, isPinned } from "../../shared/pin";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { applyUpdates, isZone, withGroupsAndLabels } from "./agent/sceneOps";
import { AFTER_COMMIT } from "./afterCommit";

export type Positions = Map<string, { x: number; y: number; w: number; h: number }>;

/** The element belongs to a pinned unit (its outermost group, or its container for a label). */
interface LiveIndex {
  byId: Map<string, ExcalidrawElement>;
  /** Members of each group id (outermost group = groupIds.at(-1)). */
  byGroup: Map<string, ExcalidrawElement[]>;
}

function indexLive(live: readonly ExcalidrawElement[]): LiveIndex {
  const byId = new Map<string, ExcalidrawElement>();
  const byGroup = new Map<string, ExcalidrawElement[]>();
  for (const e of live) {
    byId.set(e.id, e);
    for (const g of e.groupIds) {
      const list = byGroup.get(g);
      if (list) list.push(e);
      else byGroup.set(g, [e]);
    }
  }
  return { byId, byGroup };
}

function pinnedUnit(m: ExcalidrawElement, ix: LiveIndex): boolean {
  const container = (m as ExcalidrawElement & { containerId?: string | null }).containerId;
  const owner = (m.type === "text" && container && ix.byId.get(container)) || m;
  const g = owner.groupIds.at(-1);
  return g ? anyPinned(ix.byGroup.get(g) ?? []) : isPinned(owner);
}

/**
 * Where the last follow put each element it moved, per drawing. A zone found there moved because it
 * sits in a zone that moved, not because the user moved it: its contents were moved in that same
 * pass, so it is not followed again (with zones inside each other by mistake, a follow would
 * otherwise bounce between them without end).
 */
const followed = new WeakMap<ExcalidrawImperativeAPI, Map<string, { x: number; y: number }>>();

/** Positions at the last change event, per drawing: a zone's title is beside the zone as it was there. */
const lastSeen = new WeakMap<ExcalidrawImperativeAPI, Positions>();
export const lastPositions = (api: ExcalidrawImperativeAPI): Positions | undefined => lastSeen.get(api);

export function snapshot(elements: readonly ExcalidrawElement[]): Positions {
  const out: Positions = new Map();
  for (const e of elements) if (!e.isDeleted) out.set(e.id, { x: e.x, y: e.y, w: e.width, h: e.height });
  return out;
}

/**
 * Compare the scene with the previous snapshot; for each zone that moved without being resized,
 * translate the contents that did not move. Returns the new snapshot.
 */
export function followZones(
  api: ExcalidrawImperativeAPI,
  prev: Positions | undefined,
  elements: readonly ExcalidrawElement[],
  appState: AppState,
): Positions {
  const now = snapshot(elements);
  lastSeen.set(api, now);
  const ours = followed.get(api);
  followed.delete(api);
  if (!prev?.size) return now;
  const live = elements.filter((e) => !e.isDeleted);
  const moves: Array<{ id: string; dx: number; dy: number }> = [];
  const claimed = new Set<string>();
  let ix: LiveIndex | undefined; // built once, only when a zone moved
  // Outer zones first, so a nested zone's contents are moved once (by the outermost zone that moved).
  for (const z of live.filter(isZone)) {
    const p = prev.get(z.id);
    if (!p) continue;
    const o = ours?.get(z.id);
    if (o && Math.abs(z.x - o.x) < 0.01 && Math.abs(z.y - o.y) < 0.01) continue;
    const dx = z.x - p.x;
    const dy = z.y - p.y;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
    if (Math.abs(z.width - p.w) > 0.01 || Math.abs(z.height - p.h) > 0.01) {
      // Resized: the contents stay, the title (and its header icon) keep their place at the zone's top-left corner.
      for (const t of live.filter((m) => m.customData?.mydrawZoneTitle === z.id || m.customData?.mydrawZoneIcon === z.id)) {
        const q = prev.get(t.id);
        if (q && Math.abs(t.x - q.x) < 0.01 && Math.abs(t.y - q.y) < 0.01) {
          claimed.add(t.id);
          moves.push({ id: t.id, dx, dy });
        }
      }
      continue;
    }
    for (const m of withGroupsAndLabels([z.id], live)) {
      if (m.id === z.id || claimed.has(m.id)) continue;
      if (pinnedUnit(m, (ix ??= indexLive(live)))) continue; // pinned units stay put (web/src/pinDrag.ts)
      if (m.type === "text" && (m as ExcalidrawElement & { containerId?: string | null }).containerId) continue; // follows its container
      const q = prev.get(m.id);
      if (!q || Math.abs(m.x - q.x) > 0.01 || Math.abs(m.y - q.y) > 0.01) continue; // already moved with the zone
      claimed.add(m.id);
      moves.push({ id: m.id, dx, dy });
    }
  }
  if (!moves.length) {
    followBadges(api, live, appState);
    return now;
  }
  const r = applyUpdates(moves, live, appState);
  const byId = new Map(r.changed.map((e) => [e.id, e]));
  followed.set(api, new Map(r.changed.map((e) => [e.id, { x: e.x, y: e.y }])));
  const all = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  // During a drag: EVENTUALLY, recorded together with the drag Excalidraw commits at its end. After a
  // change that is already committed (an arrow-key nudge, a palette command): AFTER_COMMIT
  // (web/src/afterCommit.ts), since EVENTUALLY would leave later edits of these elements out of undo.
  api.updateScene({ elements: [...all, ...r.added], captureUpdate: captureFor(appState) });
  return now;
}

/**
 * Numbered step badges and end labels (item 25) stay on / beside their arrows when the user drags a
 * shape (Excalidraw re-routes the bound arrow; they are separate elements); end labels of a deleted
 * arrow go too. The text being edited is left alone. During a drag: part of the drag's undo step.
 */
function followBadges(api: ExcalidrawImperativeAPI, live: readonly ExcalidrawElement[], appState: AppState): void {
  const badges = live.some((e) => e.customData?.mydrawStepOf);
  const ends = live.some((e) => endLabelRef(e));
  if (!badges && !ends) return;
  const editing = appState.editingTextElement?.id;
  const fixes = new Map([...(badges ? badgeFixes(live as never) : []), ...(ends ? endLabelFixes(live as never, undefined, editing ? new Set([editing]) : undefined) : [])]);
  if (!fixes.size) return;
  const all = api.getSceneElementsIncludingDeleted().map((e) => (fixes.has(e.id) ? newElementWith(e, fixes.get(e.id)! as never) : e));
  api.updateScene({ elements: all, captureUpdate: captureFor(appState) });
}

/** EVENTUALLY only inside a pointer gesture Excalidraw will commit; otherwise AFTER_COMMIT. */
function captureFor(appState: AppState) {
  const gesture = appState.cursorButton === "down" || !!appState.selectedElementsAreBeingDragged || !!appState.resizingElement;
  return gesture ? CaptureUpdateAction.EVENTUALLY : AFTER_COMMIT;
}
