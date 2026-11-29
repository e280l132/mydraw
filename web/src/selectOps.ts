// Select by type and Make same size, for the UI (palette, Edit menu, Align section) and the agent.
// Pure picking is in shared/selectWhere.ts and shared/arrange.ts; this widens ids to what Excalidraw
// selects together (whole groups) and resizes through applyUpdates (labels re-fit, arrows follow).
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { colorOfSelection, SELECT_PICKS, selectWhere, type SelectPickId, type SelectWhere } from "../../shared/selectWhere";
import { sameSizeChanges, sizeReference, type SizeDimension, type UnitBox } from "../../shared/arrange";
import { applyUpdates, bindTarget, boxOf, isIconNode, isZone, zoneOf, type El, type ElMap } from "./agent/sceneOps";
import { heldInScene } from "./pinOps";
import { commitElements, selectedIds } from "./uiActions";

const liveOf = (api: ExcalidrawImperativeAPI): El[] => (api.getSceneElements() as El[]).filter((e) => !e.isDeleted);

/** Select these ids the way a click would: an element in a group selects the whole outermost group. */
export function selectInApp(api: ExcalidrawImperativeAPI, ids: readonly string[]): void {
  const live = liveOf(api);
  const byId: ElMap = new Map(live.map((e) => [e.id, e]));
  const selected: Record<string, true> = {};
  const groups: Record<string, true> = {};
  for (const id of ids) {
    const e = byId.get(id);
    if (!e) continue;
    const g = e.groupIds.at(-1);
    if (g) {
      groups[g] = true;
      for (const m of live) if (m.groupIds.includes(g)) selected[m.id] = true;
    } else selected[id] = true;
  }
  api.updateScene({ appState: { selectedElementIds: selected, selectedGroupIds: groups } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER });
}

/** The condition of a palette pick, from the current selection where it needs one. */
export function pickWhere(api: ExcalidrawImperativeAPI, pick: SelectPickId): SelectWhere | string {
  const p = SELECT_PICKS.find((x) => x.id === pick);
  if (!p) return `unknown selection "${pick}"`;
  if (pick !== "inZone" && pick !== "sameColor") return p.where;
  const map: ElMap = new Map(liveOf(api).map((e) => [e.id, e]));
  const sel = selectedIds(api).map((id) => map.get(id)!).filter(Boolean);
  if (pick === "inZone") {
    const zone = sel.find(isZone) ?? sel.map((e) => (zoneOf(e) ? map.get(zoneOf(e)!) : undefined)).find(Boolean);
    return zone ? { zone: zone.id } : "Select a zone (or something in one) first";
  }
  const first = sel.find((e) => !(e.type === "text" && (e as El & { containerId?: string | null }).containerId));
  if (!first) return "Select a shape first: its color is the one to match";
  const owner = bindTarget(first, map);
  const color = isIconNode(owner) ? (sel.find((e) => e.type === "image")?.customData?.mydrawIconColor as string | undefined) : colorOfSelection(owner as never);
  return color ? { color } : "That shape has no color to match";
}

/** Run a palette pick; returns a toast message (warn = nothing selected). */
export function selectPick(api: ExcalidrawImperativeAPI, pick: SelectPickId): { message: string; warn?: boolean } {
  const where = pickWhere(api, pick);
  if (typeof where === "string") return { message: where, warn: true };
  const ids = selectWhere(liveOf(api) as never, where);
  if (!ids.length) return { message: "Nothing matches", warn: true };
  selectInApp(api, ids);
  return { message: `Selected ${ids.length} ${ids.length === 1 ? "element" : "elements"}` };
}

/** Things Make same size resizes: shapes, images, frames and free text, not arrows; icon nodes keep their size. */
const SIZABLE = new Set(["rectangle", "ellipse", "diamond", "image", "frame", "magicframe"]);

/**
 * Elements of `ids` that can be resized as one: bound text and icon images count as their shape or node.
 * Returns the units and how many icon nodes were left alone.
 */
export function sizeUnits(ids: readonly string[], scene: readonly El[]): { units: (UnitBox & { el: El })[]; icons: number } {
  const map: ElMap = new Map(scene.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const seen = new Set<string>();
  const units: (UnitBox & { el: El })[] = [];
  let icons = 0;
  for (const id of ids) {
    const raw = map.get(id);
    if (!raw) throw new Error(`no element with id "${id}"`);
    const container = (raw as El & { containerId?: string | null }).containerId;
    const el = raw.type === "text" && container && map.get(container) ? map.get(container)! : bindTarget(raw, map);
    if (seen.has(el.id)) continue;
    seen.add(el.id);
    if (isIconNode(el)) {
      icons++;
      continue;
    }
    if (!SIZABLE.has(el.type) || isZone(el) || el.customData?.mydrawLegend) continue;
    units.push({ key: el.id, box: boxOf(el), pinned: heldInScene([el], map), el });
  }
  return { units, icons };
}

/** The element updates that make units the same size (see sameSizeChanges). */
export function sameSizeUpdates(ids: readonly string[], scene: readonly El[], dimension: SizeDimension, to?: string): { updates: { id: string; x: number; y: number; width: number; height: number }[]; icons: number; reference?: string } {
  const { units, icons } = sizeUnits(ids, scene);
  const ref = sizeReference(units, to);
  if (to !== undefined && !ref) throw new Error(`"${to}" is not one of the shapes being resized`);
  if (!ref || units.length < 2) return { updates: [], icons };
  const changes = sameSizeChanges(units, dimension, ref.box);
  return { updates: changes.map((c) => ({ id: c.key, x: c.x, y: c.y, width: c.width, height: c.height })), icons, reference: ref.key };
}

/** UI: make the selection the same size; one undo step. Returns a toast message. */
export function matchSelectionSize(api: ExcalidrawImperativeAPI, dimension: SizeDimension): { message: string; warn?: boolean } {
  let r;
  try {
    r = sameSizeUpdates(selectedIds(api), api.getSceneElements() as El[], dimension);
  } catch (e) {
    return { message: e instanceof Error ? e.message : String(e), warn: true };
  }
  const iconNote = r.icons ? ` (icons keep their size)` : "";
  if (!r.updates.length) return { message: r.reference ? `Already the same ${dimension === "both" ? "size" : dimension}${iconNote}` : `Select two or more shapes to make them the same size${iconNote}`, warn: !r.reference };
  const res = applyUpdates(r.updates, api.getSceneElements() as El[], api.getAppState());
  commitElements(api, res.changed, res.added);
  const what = dimension === "both" ? "size" : dimension;
  return { message: `Made ${r.updates.length} ${r.updates.length === 1 ? "shape" : "shapes"} the same ${what} as the largest${iconNote}` };
}
