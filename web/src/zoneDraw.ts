// The Zone tool (toolbar, menus, palette): pick a kind, then drag a box on the canvas; the zone holds
// the shapes whose centre is inside and its title opens for typing. A click without a drag makes a
// 360 × 240 zone there. Esc cancels. App installs zoneDrawDown first in its capture pointerdown.
import { CaptureUpdateAction, sceneCoordsToViewportCoords, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { setLocked } from "./zoneEdit";
import { kindTitle, zoneFromBox } from "./zoneOps";

export const ZONE_TOOL_EVENT = "mydraw:zone-tool";
let armed: { kind: string } | null = null;
let rootEl: HTMLElement | null = null;

const announce = () => window.dispatchEvent(new CustomEvent(ZONE_TOOL_EVENT, { detail: armed?.kind ?? null }));

export const zoneToolKind = (): string | null => armed?.kind ?? null;

const onKey = (e: KeyboardEvent) => {
  if (e.key !== "Escape" || !armed) return;
  e.preventDefault();
  e.stopPropagation();
  disarmZoneTool();
};

/** Arm the Zone tool for `kind` (the next drag on the canvas draws the zone). */
export function armZoneTool(api: ExcalidrawImperativeAPI, kind: string, root: HTMLElement | null): void {
  armed = { kind };
  rootEl = root;
  api.setActiveTool({ type: "selection" });
  api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {}, editingGroupId: null } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER });
  root?.classList.add("md-zone-arming");
  window.addEventListener("keydown", onKey, true);
  announce();
}

export function disarmZoneTool(): void {
  armed = null;
  rootEl?.classList.remove("md-zone-arming");
  window.removeEventListener("keydown", onKey, true);
  announce();
}

/** Capture pointerdown on the canvas while armed: draws the zone. True when it took the press. */
export function zoneDrawDown(api: ExcalidrawImperativeAPI, e: PointerEvent, onToast: (msg: string, warn?: boolean) => void): boolean {
  if (!armed) return false;
  if (e.button !== 0) {
    disarmZoneTool();
    return false;
  }
  const kind = armed.kind;
  const x0 = e.clientX;
  const y0 = e.clientY;
  const box = document.createElement("div");
  box.className = "md-zone-draw";
  Object.assign(box.style, { left: `${x0}px`, top: `${y0}px`, width: "0px", height: "0px" });
  document.body.appendChild(box);
  let x1 = x0;
  let y1 = y0;
  const move = (ev: PointerEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    x1 = ev.clientX;
    y1 = ev.clientY;
    Object.assign(box.style, { left: `${Math.min(x0, x1)}px`, top: `${Math.min(y0, y1)}px`, width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px` });
  };
  const up = (ev: PointerEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    box.remove();
    disarmZoneTool();
    const st = api.getAppState();
    const a = viewportCoordsToSceneCoords({ clientX: Math.min(x0, x1), clientY: Math.min(y0, y1) }, st);
    const b = viewportCoordsToSceneCoords({ clientX: Math.max(x0, x1), clientY: Math.max(y0, y1) }, st);
    const dragged = Math.abs(x1 - x0) > 8 && Math.abs(y1 - y0) > 8;
    const scene = dragged ? { x: a.x, y: a.y, width: Math.max(80, b.x - a.x), height: Math.max(60, b.y - a.y) } : { x: a.x - 180, y: a.y - 120, width: 360, height: 240 };
    try {
      const id = zoneFromBox(api, scene, kind);
      editZoneTitle(api, id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  return true;
}

/** Open a zone's title for typing (unlocks the zone until it is deselected), all text selected. */
export function editZoneTitle(api: ExcalidrawImperativeAPI, zoneId: string): boolean {
  const scene = api.getSceneElements();
  const zone = scene.find((e) => e.id === zoneId);
  const title = scene.find((e) => e.customData?.mydrawZoneTitle === zoneId && !e.isDeleted);
  if (!zone || !title) return false;
  const ids = new Set([zone.id, title.id]);
  api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map((el) => (ids.has(el.id) ? setLocked(el, false) : el)),
    appState: { editingGroupId: zone.groupIds[0] ?? null, selectedElementIds: { [title.id]: true }, selectedGroupIds: {} } as Partial<AppState> as AppState,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  requestAnimationFrame(() => {
    const t = api.getSceneElements().find((e) => e.id === title.id);
    if (!t) return;
    const p = sceneCoordsToViewportCoords({ sceneX: t.x + t.width / 2, sceneY: t.y + t.height / 2 }, api.getAppState());
    const canvas = document.elementsFromPoint(p.x, p.y).find((e) => e instanceof HTMLCanvasElement);
    canvas?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, view: window }));
    // Select the default title so typing replaces it.
    window.setTimeout(() => {
      const ta = document.querySelector<HTMLTextAreaElement>("textarea.excalidraw-wysiwyg");
      ta?.select();
    }, 30);
  });
  return true;
}

export { kindTitle };
