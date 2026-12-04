// Pin / unpin the selection (shared/pin.ts). A pin goes on each selected unit's main element: an
// icon node's container, a zone's rectangle, the biggest shape of a group, or the shape itself.
// Unpinning clears the flag from every member, so a pin set on another member (by the agent, an
// older file) is cleared too. customData is not in Excalidraw's undo history (like properties).
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { newElementWith } from "@excalidraw/excalidraw";
import { anyPinned, isPinned, withPin } from "../../shared/pin";
import { boundsOf, isIconNode, isLinear, isZone, zoneOf, type El, type ElMap } from "./agent/sceneOps";
import { commitElements, selectedIds } from "./uiActions";
import type { Box } from "../../shared/geometry";

export interface PinUnit {
  /** Element the flag goes on. */
  main: El;
  members: El[];
}

const live = (api: ExcalidrawImperativeAPI): El[] => (api.getSceneElements() as El[]).filter((e) => !e.isDeleted);

/** The element of a unit that carries its pin. */
export function pinHolder(members: readonly El[]): El | null {
  const body = members.filter((m) => !isLinear(m) && m.type !== "text" && m.type !== "frame" && m.type !== "magicframe");
  return (
    body.find(isIconNode) ??
    body.find(isZone) ??
    [...body].sort((a, b) => b.width * b.height - a.width * a.height)[0] ??
    members.find((m) => m.type === "text" && !(m as El & { containerId?: string | null }).containerId) ??
    null
  );
}

/** Units of the given ids (outermost group, or the element; a label counts as its shape). Arrows, lines and frames are not units. */
export function pinUnits(ids: readonly string[], scene: readonly El[]): PinUnit[] {
  const map: ElMap = new Map(scene.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const out = new Map<string, PinUnit>();
  for (const id of ids) {
    let el = map.get(id);
    if (!el) continue;
    const container = (el as El & { containerId?: string | null }).containerId;
    if (el.type === "text" && container && map.get(container)) el = map.get(container)!;
    if (isLinear(el) || el.type === "frame" || el.type === "magicframe") continue;
    const g = el.groupIds.at(-1);
    const members = g ? [...map.values()].filter((m) => m.groupIds.includes(g) && !isLinear(m)) : [el];
    const main = pinHolder(members);
    if (!main || out.has(g ?? main.id)) continue;
    out.set(g ?? main.id, { main, members });
  }
  return [...out.values()];
}

/** Members that automation must leave in place: one is pinned, or they sit (at any depth) in a pinned zone. */
export function heldInScene(members: readonly El[], map: ElMap): boolean {
  if (anyPinned(members)) return true;
  for (const m of members) {
    const seen = new Set<string>();
    for (let z = zoneOf(m); z && !seen.has(z); z = map.get(z) ? zoneOf(map.get(z)!) : null) {
      seen.add(z);
      if (isPinned(map.get(z))) return true;
    }
  }
  return false;
}

export type PinState = "none" | "pinned" | "unpinned" | "mixed";

export function pinStateOf(units: readonly PinUnit[]): PinState {
  if (!units.length) return "none";
  const n = units.filter((u) => anyPinned(u.members)).length;
  return n === 0 ? "unpinned" : n === units.length ? "pinned" : "mixed";
}

export function selectionPinState(api: ExcalidrawImperativeAPI): PinState {
  return pinStateOf(pinUnits(selectedIds(api), live(api)));
}

/** The element changes that pin or unpin units (units already in that state are left alone). */
export function pinChanges(units: readonly PinUnit[], pinned: boolean): { changed: El[]; units: PinUnit[] } {
  const changed: El[] = [];
  const done: PinUnit[] = [];
  for (const u of units) {
    if (anyPinned(u.members) === pinned) continue;
    done.push(u);
    if (pinned) changed.push(newElementWith(u.main, { customData: withPin(u.main.customData, true) } as never) as El);
    else for (const m of u.members) if (isPinned(m)) changed.push(newElementWith(m, { customData: withPin(m.customData, false) } as never) as El);
  }
  return { changed, units: done };
}

/** Pin or unpin units; one commit. Returns how many units changed. */
export function setPinnedUnits(api: ExcalidrawImperativeAPI, units: readonly PinUnit[], pinned: boolean): number {
  const { changed, units: done } = pinChanges(units, pinned);
  if (changed.length) commitElements(api, changed, []);
  return done.length;
}

/** Pin the selection, or unpin it when everything selected is pinned. Returns a toast message. */
export function togglePinSelection(api: ExcalidrawImperativeAPI): { message: string; warn?: boolean } {
  const units = pinUnits(selectedIds(api), live(api));
  if (!units.length) return { message: "Select shapes, icons, groups or zones to pin (arrows follow what they connect)", warn: true };
  const pin = pinStateOf(units) !== "pinned";
  const n = setPinnedUnits(api, units, pin);
  const what = `${n} ${n === 1 ? "element" : "elements"}`;
  return pin
    ? { message: `Pinned ${what}: Tidy, Auto layout, align, snap and Claude leave ${n === 1 ? "it" : "them"} in place, and dragging won't move ${n === 1 ? "it" : "them"} (unpin to move)` }
    : { message: `Unpinned ${what}` };
}

/** Boxes of the selected pinned units, for the pin marks drawn over the canvas. */
export function selectedPinnedBoxes(api: ExcalidrawImperativeAPI): Box[] {
  return pinUnits(selectedIds(api), live(api))
    .filter((u) => anyPinned(u.members))
    .map((u) => boundsOf(u.members));
}
