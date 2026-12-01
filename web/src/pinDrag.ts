// Pinned units stay put when dragged or nudged by hand. Two patches in scripts/excalidrawPatch.mjs
// (`patchPinDrag`) pass the elements Excalidraw is about to move through
// `globalThis.__mydrawDragFilter(elements)`: the pointer drag (`dragSelectedElements`) and the arrow-key
// nudge (App's keydown). It returns the elements minus every held unit (pinned, or sitting at any depth
// in a pinned zone, see `heldInScene`) and their labels; the rest of the selection still moves, and
// arrows bound to a pinned unit follow the other end. Frame children dragged with their frame are not
// filtered (Excalidraw adds them after the filter).
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { isLinear, type El, type ElMap } from "./agent/sceneOps";
import { heldInScene } from "./pinOps";
import { isPinned } from "../../shared/pin";

declare global {
  var __mydrawDragFilter: ((els: readonly El[]) => readonly El[]) | undefined;
}

let scenes: () => Iterable<ExcalidrawImperativeAPI> = () => [];
let count = 0;

/** The open drawings (App's API map), searched for the one whose elements are being moved. */
export function setPinDragScenes(fn: () => Iterable<ExcalidrawImperativeAPI>): void {
  scenes = fn;
}

/** How many times a drag or nudge left something pinned behind (test hook). */
export const pinDragStats = () => ({ held: count });

const hasPinData = (els: readonly El[]) => els.some((e) => isPinned(e) || e.customData?.mydrawZoneId);

/** The elements that may move: held units (and their labels) removed. Pure apart from the scene lookup. */
export function movable(els: readonly El[], scene: readonly El[]): El[] {
  const map: ElMap = new Map(scene.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const verdict = new Map<string, boolean>();
  const held = (el: El): boolean => {
    if (isLinear(el)) return false;
    const container = (el as El & { containerId?: string | null }).containerId;
    if (el.type === "text" && container && map.get(container)) return held(map.get(container)!);
    const g = el.groupIds.at(-1);
    const key = g ?? el.id;
    let v = verdict.get(key);
    if (v === undefined) {
      const members = g ? [...map.values()].filter((m) => m.groupIds.includes(g) && !isLinear(m)) : [el];
      v = heldInScene(members, map);
      verdict.set(key, v);
    }
    return v;
  };
  return els.filter((e) => !held(e));
}

globalThis.__mydrawDragFilter = (els) => {
  if (!els.length) return els;
  const id = els[0].id;
  for (const api of scenes()) {
    const scene = api.getSceneElements() as El[];
    if (!scene.some((e) => e.id === id)) continue;
    if (!hasPinData(scene)) return els;
    const out = movable(els, scene);
    if (out.length !== els.length) count++;
    return out;
  }
  return els;
};
