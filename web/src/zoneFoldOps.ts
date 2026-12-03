// Collapsible zones (plan-upgrades item 23): fold a zone to its title bar and back. Model in
// shared/zoneFold.ts. Members of folded zones are hidden through the element pipeline (stage
// "zoneFold": not drawn, not hit, left out of exports); a chevron is drawn right of every zone
// title on screen, and a click on it (App's capture pointerdown, before zoneTitleClick) folds or
// unfolds. A fold or unfold is one undo step (geometry, customData and arrows in one commit).
import { CaptureUpdateAction, newElementWith, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { foldedOf, foldHidden, foldPlan, isZoneEl, refoldAll, titleOf, unfoldAll, unfoldPlan, foldedZones, type FoldEl } from "../../shared/zoneFold";
import { ZONE_TITLE_KEY } from "../../shared/zoneMembership";
import { changed, registerStage, unregisterStage, type RenderStage } from "./elementPipeline";
import { reroute, type El } from "./agent/sceneOps";
import { fitTexts } from "./componentOps";

type Loose = Record<string, unknown>;

/** Hidden ids per drawing (api), recomputed when its scene changes. */
const hiddenBy = new Map<ExcalidrawImperativeAPI, Set<string>>();
const seen = new WeakMap<ExcalidrawImperativeAPI, string>();
let registered = false;
const CHEVRON = 7;
const CHEVRON_GAP = 8;

const isHidden = (id: string) => {
  for (const s of hiddenBy.values()) if (s.has(id)) return true;
  return false;
};

/** Is this title's zone folded? (Titles are looked up by their zone id on the active scenes.) */
const foldedZoneIds = new Set<string>();

const stage: RenderStage = {
  id: "zoneFold",
  order: 6,
  skip: (el) => isHidden(el.id),
  after: {
    canvas(el, info) {
      // The chevron: on screen only, right of the zone title.
      if (info.exporting || el.type !== "text" || typeof el.customData?.[ZONE_TITLE_KEY] !== "string") return;
      const folded = foldedZoneIds.has(el.customData[ZONE_TITLE_KEY] as string);
      const t = el as El & { x: number; y: number; width: number; height: number };
      const ctx = info.ctx;
      const cx = t.x + t.width + CHEVRON_GAP + CHEVRON / 2 + info.scrollX;
      const cy = t.y + t.height / 2 + info.scrollY;
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = (el as El & { strokeColor: string }).strokeColor || "#1e1e1e";
      ctx.beginPath();
      if (folded) {
        ctx.moveTo(cx - CHEVRON / 2, cy - CHEVRON / 2 - 1);
        ctx.lineTo(cx + CHEVRON / 2, cy);
        ctx.lineTo(cx - CHEVRON / 2, cy + CHEVRON / 2 + 1);
      } else {
        ctx.moveTo(cx - CHEVRON / 2 - 1, cy - CHEVRON / 3);
        ctx.lineTo(cx + CHEVRON / 2 + 1, cy - CHEVRON / 3);
        ctx.lineTo(cx, cy + CHEVRON / 2);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    },
  },
};

function ensureStage() {
  if (!registered) {
    registered = true;
    registerStage(stage);
  }
}

/** App onChange: recompute what folded zones hide (only when the scene changed). */
export function syncFolds(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[]): void {
  ensureStage();
  let key = "";
  let any = false;
  for (const e of elements) {
    if (e.customData?.mydrawFolded) any = true;
    if (any) break;
  }
  if (any) key = elements.map((e) => `${e.id}:${e.version}`).join(",");
  if (seen.get(api) === key) return;
  seen.set(api, key);
  const before = hiddenBy.get(api);
  const next = any ? foldHidden(elements as unknown as FoldEl[]) : new Set<string>();
  for (const z of elements) if (isZoneEl(z as unknown as FoldEl)) foldedZoneIds.delete(z.id);
  for (const z of elements) if (!z.isDeleted && foldedOf(z as unknown as FoldEl)) foldedZoneIds.add(z.id);
  if (before && before.size === next.size && [...next].every((id) => before.has(id))) return;
  hiddenBy.set(api, next);
  changed();
}

export function forgetFolds(api: ExcalidrawImperativeAPI): void {
  hiddenBy.delete(api);
  changed();
}

export const isFoldHidden = (api: ExcalidrawImperativeAPI, id: string) => !!hiddenBy.get(api)?.has(id);
export const isFolded = (api: ExcalidrawImperativeAPI, zoneId: string) => !!foldedOf(api.getSceneElements().find((e) => e.id === zoneId) as unknown as FoldEl);

/** Patches -> new elements: texts measured again, arrows of an unfold routed to where their ends are now. */
function commitPatches(api: ExcalidrawImperativeAPI, patches: ReadonlyMap<string, Loose>, rerouted: readonly string[] = []): void {
  const all = api.getSceneElementsIncludingDeleted() as El[];
  const out = new Map<string, El>();
  for (const e of all) {
    const p = patches.get(e.id);
    if (!p || e.isDeleted) continue;
    let n = newElementWith(e, p as never) as El;
    if (n.type === "text" && "text" in p) n = fitTexts([{ ...n, originalText: p.text } as El])[0];
    out.set(e.id, n);
  }
  // Unfold: arrows go back to their old ends; route them again (the far end may have moved).
  const map = new Map(all.filter((e) => !e.isDeleted).map((e) => [e.id, out.get(e.id) ?? e]));
  for (const id of rerouted) {
    const a = map.get(id);
    if (!a) continue;
    for (const r of reroute(a, map)) {
      out.set(r.id, r);
      map.set(r.id, r);
    }
  }
  api.updateScene({ elements: all.map((e) => out.get(e.id) ?? e), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  syncFolds(api, api.getSceneElements());
}

/**
 * Fold (true), unfold (false) or toggle (undefined) a zone. One undo step. Returns the new state,
 * or throws when it is not a zone.
 */
export function foldZone(api: ExcalidrawImperativeAPI, zoneId: string, folded?: boolean): boolean {
  const els = api.getSceneElements() as unknown as FoldEl[];
  const zone = els.find((e) => e.id === zoneId);
  if (!zone || !isZoneEl(zone)) throw new Error(`no zone "${zoneId}"`);
  const now = !!foldedOf(zone);
  const want = folded ?? !now;
  if (want === now) return now;
  if (want) {
    const p = foldPlan(els, zoneId);
    if (p) commitPatches(api, p.patches);
  } else {
    const p = unfoldPlan(els, zoneId);
    if (p) commitPatches(api, p.patches, p.rerouted);
  }
  // A selection inside the zone would point at hidden elements.
  return want;
}

/** Unfold every folded zone (outermost first), one undo step. Returns how many. */
export function unfoldEverything(api: ExcalidrawImperativeAPI): number {
  let els = api.getSceneElements() as unknown as FoldEl[];
  const order = foldedZones(els);
  if (!order.length) return 0;
  const patches = new Map<string, Loose>();
  const rerouted = new Set<string>();
  for (const id of order) {
    const p = unfoldPlan(els, id);
    if (!p) continue;
    els = els.map((e) => (p.patches.has(e.id) ? ({ ...e, ...p.patches.get(e.id) } as FoldEl) : e));
    for (const [k, v] of p.patches) patches.set(k, { ...(patches.get(k) ?? {}), ...v });
    for (const r of p.rerouted) rerouted.add(r);
  }
  commitPatches(api, patches, [...rerouted]);
  return order.length;
}

/** The chevron right of a zone title under a viewport point, if any. */
function chevronAt(api: ExcalidrawImperativeAPI, clientX: number, clientY: number): string | null {
  const st = api.getAppState();
  const { x, y } = viewportCoordsToSceneCoords({ clientX, clientY }, st);
  const slack = 4 / st.zoom.value;
  for (const t of api.getSceneElements()) {
    const of = t.customData?.[ZONE_TITLE_KEY];
    if (t.isDeleted || t.type !== "text" || typeof of !== "string" || isHidden(t.id)) continue;
    const x0 = t.x + t.width + CHEVRON_GAP - slack - 2;
    const x1 = t.x + t.width + CHEVRON_GAP + CHEVRON + slack + 2;
    if (x >= x0 && x <= x1 && y >= t.y - slack && y <= t.y + t.height + slack) return of;
  }
  return null;
}

/** App's capture pointerdown: a click on a zone's chevron folds / unfolds it. True when handled. */
export function zoneFoldDown(api: ExcalidrawImperativeAPI, e: PointerEvent): boolean {
  if (e.button !== 0 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return false;
  const st = api.getAppState();
  if (st.activeTool.type !== "selection" || st.editingTextElement) return false;
  const zoneId = chevronAt(api, e.clientX, e.clientY);
  if (!zoneId) return false;
  e.preventDefault();
  e.stopPropagation();
  foldZone(api, zoneId);
  return true;
}

/** Over a chevron? (hover cursor) */
export const isOverChevron = (api: ExcalidrawImperativeAPI, e: PointerEvent) => !!chevronAt(api, e.clientX, e.clientY);

/** For get_scene / zone menus: the folded zone ids and the zone of a title. */
export function zoneTitleZone(api: ExcalidrawImperativeAPI, id: string): string | null {
  const t = api.getSceneElements().find((e) => e.id === id);
  return t && typeof t.customData?.[ZONE_TITLE_KEY] === "string" ? (t.customData[ZONE_TITLE_KEY] as string) : null;
}

export const unregisterFoldStage = () => {
  if (registered) unregisterStage(stage.id);
  registered = false;
};

export { titleOf };

/**
 * Run a layout (auto_layout, tidy) on the scene with every folded zone open, then fold them again
 * where the layout put them. `fn` gets the open scene and returns changed / added elements like
 * the layout commands; the result is the same shape, against the real (folded) scene.
 */
export async function withFoldsOpen<R extends { changed: El[]; added: El[] }>(api: ExcalidrawImperativeAPI, fn: (scene: readonly El[]) => R | Promise<R>): Promise<R> {
  const scene0 = api.getSceneElements() as El[];
  if (!scene0.some((e) => e.customData?.mydrawFolded)) return fn(scene0);
  const { elements: open, refold } = unfoldAll(scene0 as unknown as FoldEl[]);
  const r = await fn(open as unknown as El[]);
  const byId = new Map(r.changed.map((e) => [e.id, e]));
  const merged = (open as unknown as El[]).map((e) => byId.get(e.id) ?? e);
  const added = new Set(r.added.map((e) => e.id));
  const folded = refoldAll([...merged, ...r.added] as unknown as FoldEl[], refold) as unknown as El[];
  const orig = new Map(scene0.map((e) => [e.id, e]));
  const changedOut: El[] = [];
  const addedOut: El[] = [];
  const SKIP = new Set(["id", "version", "versionNonce", "updated", "seed"]);
  for (const e of folded) {
    if (added.has(e.id)) {
      addedOut.push(e);
      continue;
    }
    const o = orig.get(e.id);
    if (!o) continue;
    const patch: Loose = {};
    for (const [k, v] of Object.entries(e)) if (!SKIP.has(k) && JSON.stringify(v) !== JSON.stringify((o as unknown as Loose)[k])) patch[k] = v;
    if (Object.keys(patch).length) changedOut.push(newElementWith(o, patch as never) as El);
  }
  return { ...r, changed: changedOut, added: addedOut };
}
