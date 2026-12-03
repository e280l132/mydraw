// Swimlanes (plan-upgrades item 24) in the scene: create a pool, lane commands (add / delete / move /
// resize / orientation), and the sync that keeps a pool tiled after changes by hand (App onChange).
// Rules in shared/swimlanes.ts; a pool and its lanes are zones (web/src/zoneOps.ts), so membership,
// moving, folding (item 23) and the zone commands work on them unchanged.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  defaultSizes,
  insertLane,
  isOrientation,
  LANE_OF_KEY,
  MAX_LANES,
  moveLane,
  newPool,
  POOL_KEY,
  poolBoxes,
  readLayout,
  reconcilePool,
  removeLane,
  reorient,
  resizeLane,
  type Box,
  type PoolLayout,
  type PoolOrientation,
} from "../../shared/swimlanes";
import { ZONE_KIND_STYLES } from "../../shared/zoneKinds";
import { unitsOf, type MemberEl } from "../../shared/zoneMembership";
import { foldHidden, type FoldEl } from "../../shared/zoneFold";
import { makeZone, ZONE_FONT_SIZE } from "./agent/diagram";
import { isZone, measureText, randomId, reroute, withGroupsAndLabels, type El, type ElMap } from "./agent/sceneOps";

type Loose = Record<string, unknown>;
type Commit = (api: ExcalidrawImperativeAPI, changed: readonly El[], added?: readonly El[], beforeId?: string) => void;

/** Room under the pool title before the first lane (and above a title-less pool's lanes). */
const HEADER_GAP = 8;
const TITLE_Y = 10;
/** Lane fills, alternating (zebra) so neighbouring lanes read apart. */
const LANE_FILLS = ["#f8f9fa", "#ffffff"];

export const isPool = (e: El | undefined): boolean => !!e && !e.isDeleted && isZone(e) && !!e.customData?.[POOL_KEY];
export const laneOf = (e: El | undefined): string | null => (e && !e.isDeleted && isZone(e) && typeof e.customData?.[LANE_OF_KEY] === "string" ? (e.customData[LANE_OF_KEY] as string) : null);
export const isLane = (e: El | undefined): boolean => !!laneOf(e);

export function orientationOf(pool: El): PoolOrientation {
  const o = (pool.customData?.[POOL_KEY] as { orientation?: unknown } | undefined)?.orientation;
  return isOrientation(o) ? o : "horizontal";
}

const titleOf = (scene: readonly El[], zoneId: string) => scene.find((e) => !e.isDeleted && e.customData?.mydrawZoneTitle === zoneId) as (El & { text: string }) | undefined;
const boxOf = (e: El): Box => ({ x: e.x, y: e.y, width: e.width, height: e.height });

/** Height of a pool's title strip (from its title element). */
export function headerOf(scene: readonly El[], pool: El): number {
  const t = titleOf(scene, pool.id);
  return t ? Math.round(t.y - pool.y + t.height + HEADER_GAP) : HEADER_GAP;
}

/** The lane rectangles of a pool (any order). */
export function lanesOf(scene: readonly El[], poolId: string): El[] {
  return scene.filter((e) => laneOf(e) === poolId);
}

/** The pool's layout as drawn (lanes in order). */
export function poolLayout(scene: readonly El[], pool: El): PoolLayout {
  return readLayout(
    orientationOf(pool),
    headerOf(scene, pool),
    boxOf(pool),
    lanesOf(scene, pool.id).map((l) => ({ id: l.id, box: boxOf(l), folded: !!l.customData?.mydrawFolded })),
  );
}

/** What a lane carries when it moves: its members (nested zones, groups, labels), not itself or its title. */
function laneContents(scene: readonly El[], laneId: string): El[] {
  const t = titleOf(scene, laneId);
  return withGroupsAndLabels([laneId], scene).filter((e) => e.id !== laneId && e.id !== t?.id);
}

/**
 * Element changes that put a pool in `layout`: pool and lane boxes, titles kept at their corners,
 * each lane's contents moved by (new box - base box) (base defaults to where the lane is now),
 * arrows translated with both ends or routed again. Works on any element array (scene or a build).
 */
export function layoutChanges(elements: readonly El[], poolId: string, layout: PoolLayout, base?: ReadonlyMap<string, Box>): Map<string, El> {
  const live = elements.filter((e) => !e.isDeleted);
  const map: ElMap = new Map(live.map((e) => [e.id, e]));
  const pool = map.get(poolId);
  const out = new Map<string, El>();
  if (!pool) return out;
  const { pool: pbox, lanes } = poolBoxes(layout);
  const moved = new Map<string, { dx: number; dy: number }>();
  const put = (e: El, patch: Loose) => {
    const n = newElementWith(out.get(e.id) ?? e, patch as never) as El;
    out.set(e.id, n);
  };
  const shift = (e: El, dx: number, dy: number) => {
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
    if (moved.has(e.id)) return;
    moved.set(e.id, { dx, dy });
    put(e, { x: e.x + dx, y: e.y + dy });
  };
  const setBox = (e: El, b: Box) => {
    if (Math.abs(e.x - b.x) < 0.01 && Math.abs(e.y - b.y) < 0.01 && Math.abs(e.width - b.width) < 0.01 && Math.abs(e.height - b.height) < 0.01) return;
    moved.set(e.id, { dx: b.x - e.x, dy: b.y - e.y });
    put(e, { ...b });
  };
  // Pool rectangle + title.
  const pt = titleOf(live, poolId);
  if (pt) shift(pt, pbox.x - pool.x, pbox.y - pool.y);
  setBox(pool, pbox);
  // Lanes, their titles and contents.
  for (const [id, b] of lanes) {
    const lane = map.get(id);
    if (!lane) continue;
    const from = base?.get(id) ?? boxOf(lane);
    for (const m of laneContents(live, id)) shift(m, b.x - from.x, b.y - from.y);
    const t = titleOf(live, id);
    if (t) shift(t, b.x - lane.x, b.y - lane.y);
    setBox(lane, b);
  }
  // Arrows: moved with both ends by the same offset = translated; otherwise routed again.
  const now: ElMap = new Map(live.map((e) => [e.id, out.get(e.id) ?? e]));
  for (const a of live) {
    if ((a.type !== "arrow" && a.type !== "line") || moved.has(a.id)) continue;
    const ar = a as El & { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null };
    const s = ar.startBinding ? moved.get(ar.startBinding.elementId) : undefined;
    const t = ar.endBinding ? moved.get(ar.endBinding.elementId) : undefined;
    if (!s && !t) continue;
    if (s && t && Math.abs(s.dx - t.dx) < 0.01 && Math.abs(s.dy - t.dy) < 0.01) {
      shift(a, s.dx, s.dy);
      const label = live.find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === a.id);
      if (label) shift(label, s.dx, s.dy);
      continue;
    }
    for (const r of reroute(a, now)) {
      out.set(r.id, r);
      now.set(r.id, r);
    }
  }
  return out;
}

// ---------- create ----------

export interface CreateSwimlanesParams {
  id?: unknown;
  title?: unknown;
  lanes?: unknown;
  orientation?: unknown;
  x?: unknown;
  y?: unknown;
  laneSize?: unknown;
  size?: unknown;
}

/** Lane labels from a count or a list. */
function laneLabels(v: unknown): string[] {
  if (v === undefined) return ["Lane 1", "Lane 2", "Lane 3"];
  if (typeof v === "number") {
    if (!Number.isInteger(v) || v < 1 || v > MAX_LANES) throw new Error(`lanes must be 1-${MAX_LANES}`);
    return Array.from({ length: v }, (_, i) => `Lane ${i + 1}`);
  }
  if (!Array.isArray(v) || !v.length || v.length > MAX_LANES || !v.every((x) => typeof x === "string")) throw new Error(`lanes must be a count or 1-${MAX_LANES} lane names`);
  return v as string[];
}

/** Lane rectangle + title for a pool. */
function makeLane(o: { id: string; label: string; box: Box; pool: string; index: number; roughness: number; font: number }): El[] {
  const look = ZONE_KIND_STYLES.lane;
  return makeZone({
    id: o.id,
    label: o.label,
    box: o.box,
    stroke: look.stroke,
    fill: LANE_FILLS[o.index % 2],
    style: "solid",
    strokeWidth: 1,
    roughness: o.roughness,
    fontFamily: o.font,
    parent: o.pool,
    customData: { mydrawZoneKind: "lane", [LANE_OF_KEY]: o.pool },
  });
}

/** Insert a pool with lanes (behind everything). One undo step. */
export function createSwimlanes(api: ExcalidrawImperativeAPI, p: CreateSwimlanesParams, commit: Commit) {
  const st = api.getAppState();
  const all = api.getSceneElementsIncludingDeleted();
  const used = new Set(all.map((e) => e.id));
  const id = typeof p.id === "string" && p.id ? p.id : randomId();
  if (used.has(id)) throw new Error(`id "${id}" is already used in this drawing`);
  if (p.orientation !== undefined && !isOrientation(p.orientation)) throw new Error('orientation must be "horizontal" (lanes are rows) or "vertical" (columns)');
  const orientation: PoolOrientation = isOrientation(p.orientation) ? p.orientation : "horizontal";
  const labels = laneLabels(p.lanes);
  const title = typeof p.title === "string" ? p.title : "Pool";
  const font = st.currentItemFontFamily as number;
  const header = title ? Math.round(TITLE_Y + measureText(title, ZONE_FONT_SIZE, font).height + HEADER_GAP) : HEADER_GAP;
  const d = defaultSizes(orientation);
  const num = (v: unknown, name: string) => {
    if (v === undefined) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${name} must be a number`);
    return v;
  };
  const laneSize = num(p.laneSize, "laneSize") ?? d.lane;
  const cross = num(p.size, "size") ?? d.cross;
  const ids = labels.map((_, i) => {
    let lid = `${id}.lane${i + 1}`;
    while (used.has(lid)) lid = randomId();
    used.add(lid);
    return lid;
  });
  const probe = newPool({ orientation, x: 0, y: 0, header, ids, laneSize, cross });
  const size = poolBoxes(probe).pool;
  // Default place: centred in the view.
  const zoom = st.zoom.value;
  const x = num(p.x, "x") ?? Math.round(-st.scrollX + st.width / zoom / 2 - size.width / 2);
  const y = num(p.y, "y") ?? Math.round(-st.scrollY + st.height / zoom / 2 - size.height / 2);
  const layout = { ...probe, x, y };
  const { pool: pbox, lanes } = poolBoxes(layout);
  const look = ZONE_KIND_STYLES.pool;
  const added: El[] = makeZone({
    id,
    label: title || null,
    box: pbox,
    stroke: look.stroke,
    fill: look.fill,
    style: "solid",
    strokeWidth: 2,
    roughness: st.currentItemRoughness,
    fontFamily: font,
    customData: { mydrawZoneKind: "pool", [POOL_KEY]: { orientation } },
  });
  ids.forEach((lid, i) => added.push(...makeLane({ id: lid, label: labels[i], box: lanes.get(lid)!, pool: id, index: i, roughness: st.currentItemRoughness, font })));
  const first = api.getSceneElements()[0];
  commit(api, [], added, first?.id);
  return { pool: id, orientation, lanes: ids.map((lid, i) => ({ id: lid, label: labels[i], ...lanes.get(lid)! })), bounds: pbox };
}

// ---------- lane commands ----------

export type LaneOp = "addBefore" | "addAfter" | "delete" | "moveBack" | "moveForward";

/** The pool and lane a selected zone / zone title / shape in a lane belongs to. */
export function selectedLane(api: ExcalidrawImperativeAPI): { pool: El; lane: El | null } | null {
  const st = api.getAppState();
  const scene = api.getSceneElements();
  const map = new Map(scene.map((e) => [e.id, e]));
  for (const id of Object.keys(st.selectedElementIds)) {
    if (!st.selectedElementIds[id]) continue;
    let e = map.get(id);
    const of = e?.customData?.mydrawZoneTitle;
    if (typeof of === "string") e = map.get(of);
    // Walk up the zones: a shape in a lane, a lane, a pool.
    for (let i = 0; e && i < 30; i++) {
      if (isPool(e)) return { pool: e, lane: null };
      const p = laneOf(e);
      if (p && map.get(p)) return { pool: map.get(p)!, lane: e };
      const z = e.customData?.mydrawZoneId;
      e = typeof z === "string" ? map.get(z) : undefined;
    }
  }
  return null;
}

/** Commit a new layout for a pool (plus added / deleted elements). */
function commitLayout(api: ExcalidrawImperativeAPI, poolId: string, layout: PoolLayout, commit: Commit, extra: { added?: El[]; deleted?: El[]; scene?: readonly El[] } = {}) {
  const scene = extra.scene ?? api.getSceneElements();
  const changes = layoutChanges(scene, poolId, layout);
  for (const d of extra.deleted ?? []) changes.set(d.id, newElementWith(d, { isDeleted: true } as never) as El);
  const lanes = lanesOf(scene, poolId);
  // New lanes go just above the pool's other lanes in the stacking order (behind their contents).
  commit(api, [...changes.values()], extra.added ?? [], lanes[0]?.id);
}

/** Put a pool in `layout` (lanes reordered / resized). One undo step. */
export function applyPoolLayout(api: ExcalidrawImperativeAPI, poolId: string, layout: PoolLayout, commit: Commit): void {
  commitLayout(api, poolId, layout, commit);
}

/** Add / delete / move a lane. Returns a message for the toast. One undo step. */
export function laneOp(api: ExcalidrawImperativeAPI, poolId: string, laneId: string | null, op: LaneOp, commit: Commit, label?: string): { message: string; lane?: string } {
  const scene = api.getSceneElements();
  const pool = scene.find((e) => e.id === poolId);
  if (!pool || !isPool(pool)) throw new Error(`"${poolId}" is not a swimlane pool`);
  const layout = poolLayout(scene, pool);
  const lanes = layout.lanes.map((l) => l.id);
  const idx = laneId ? lanes.indexOf(laneId) : lanes.length - 1;
  if (idx < 0) throw new Error(`"${laneId}" is not a lane of this pool`);
  const vertical = orientationOf(pool) === "vertical";
  if (op === "addBefore" || op === "addAfter") {
    const at = op === "addBefore" ? idx : idx + 1;
    const id = randomId();
    const next = insertLane(layout, at, id);
    const box = poolBoxes(next).lanes.get(id)!;
    const st = api.getAppState();
    const text = label ?? `Lane ${lanes.length + 1}`;
    const neighbour = scene.find((e) => e.id === lanes[Math.min(idx, lanes.length - 1)]);
    const added = makeLane({ id, label: text, box, pool: poolId, index: at, roughness: neighbour?.roughness ?? st.currentItemRoughness, font: (titleOf(scene, lanes[0]) as (El & { fontFamily?: number }) | undefined)?.fontFamily ?? (st.currentItemFontFamily as number) });
    commitLayout(api, poolId, next, commit, { added });
    return { message: `Lane added ${op === "addBefore" ? (vertical ? "left" : "above") : vertical ? "right" : "below"}`, lane: id };
  }
  if (!laneId) throw new Error("select a lane first (click its title)");
  if (op === "delete") {
    const next = removeLane(layout, laneId);
    const lane = scene.find((e) => e.id === laneId)!;
    const t = titleOf(scene, laneId);
    const gone = [lane, ...(t ? [t] : []), ...laneContents(scene, laneId)];
    // Arrows to what goes are deleted with it (and their labels).
    const goneIds = new Set(gone.map((e) => e.id));
    for (const a of scene) {
      const ar = a as El & { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null };
      if ((a.type === "arrow" && ((ar.startBinding && goneIds.has(ar.startBinding.elementId)) || (ar.endBinding && goneIds.has(ar.endBinding.elementId)))) || goneIds.has(a.id)) {
        if (!goneIds.has(a.id)) gone.push(a);
        goneIds.add(a.id);
      }
    }
    for (const e of scene) if (e.type === "text" && (e as El & { containerId?: string | null }).containerId && goneIds.has((e as El & { containerId: string }).containerId) && !goneIds.has(e.id)) gone.push(e);
    const keep = scene.filter((e) => !goneIds.has(e.id));
    commitLayout(api, poolId, next, commit, { deleted: gone, scene: keep });
    return { message: `Lane deleted with what was in it (${gone.length - (t ? 2 : 1)} element${gone.length - (t ? 2 : 1) === 1 ? "" : "s"}); ⌘Z brings it back` };
  }
  const to = op === "moveBack" ? idx - 1 : idx + 1;
  if (to < 0 || to >= lanes.length) return { message: `The lane is already the ${op === "moveBack" ? "first" : "last"} one` };
  commitLayout(api, poolId, moveLane(layout, laneId, to), commit);
  return { message: `Lane moved ${op === "moveBack" ? (vertical ? "left" : "up") : vertical ? "right" : "down"}` };
}

/** Agent: resize a lane along the main axis, set the size across, or switch orientation. One undo step. */
export function resizePool(api: ExcalidrawImperativeAPI, poolId: string, o: { lane?: string; size?: number; cross?: number; orientation?: PoolOrientation }, commit: Commit): PoolLayout {
  const scene = api.getSceneElements();
  const pool = scene.find((e) => e.id === poolId);
  if (!pool || !isPool(pool)) throw new Error(`"${poolId}" is not a swimlane pool`);
  let layout = poolLayout(scene, pool);
  const turned = !!o.orientation && o.orientation !== layout.orientation;
  if (turned) layout = reorient(layout, o.orientation!);
  if (o.lane !== undefined && typeof o.size === "number") layout = resizeLane(layout, o.lane, o.size);
  if (typeof o.cross === "number") layout = { ...layout, cross: Math.max(160, o.cross) };
  const changes = layoutChanges(scene, poolId, layout);
  if (turned) {
    const p = changes.get(poolId) ?? pool;
    changes.set(poolId, newElementWith(p, { customData: { ...(p.customData ?? {}), [POOL_KEY]: { orientation: o.orientation } } } as never) as El);
  }
  commit(api, [...changes.values()]);
  return layout;
}

/** get_scene: a pool's orientation and lanes in order. */
export function poolSummary(scene: readonly El[], pool: El): Loose {
  const layout = poolLayout(scene, pool);
  return { orientation: layout.orientation, lanes: layout.lanes.map((l) => l.id) };
}

// ---------- keep pools tiled after changes by hand ----------

type Snapshot = Map<string, Box>;
const lastBoxes = new WeakMap<ExcalidrawImperativeAPI, Snapshot>();
const pending = new WeakMap<ExcalidrawImperativeAPI, boolean>();
let pointerDown = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerDown = true), true);
  window.addEventListener("pointerup", () => (pointerDown = false), true);
}

function snapshotOf(scene: readonly El[]): Snapshot {
  const out: Snapshot = new Map();
  for (const e of scene) if (isPool(e) || isLane(e)) out.set(e.id, boxOf(e));
  return out;
}

/** Changes that tile every pool again (empty = all tiled). */
export function planPools(scene: readonly El[], prev?: Snapshot): Map<string, El> {
  const live = scene.filter((e) => !e.isDeleted);
  const out = new Map<string, El>();
  const pools = live.filter((e) => isPool(e) && !e.customData?.mydrawFolded);
  if (!pools.length) return out;
  const hidden = foldHidden(live as unknown as FoldEl[]);
  const visible = live.filter((e) => !hidden.has(e.id));
  const units = unitsOf(visible as unknown as MemberEl[]);
  const map = new Map(live.map((e) => [e.id, e]));
  // The lane a zone id is in (itself, or a lane around it).
  const laneFor = (zone: string | null): string | null => {
    for (let z = zone, i = 0; z && i < 30; i++) {
      const el = map.get(z);
      if (!el) return null;
      if (isLane(el)) return el.id;
      z = typeof el.customData?.mydrawZoneId === "string" ? (el.customData.mydrawZoneId as string) : null;
    }
    return null;
  };
  const content = new Map<string, Box>();
  for (const u of units) {
    const lane = laneFor(u.zone);
    if (!lane) continue;
    const c = content.get(lane);
    content.set(
      lane,
      c
        ? { x: Math.min(c.x, u.box.x), y: Math.min(c.y, u.box.y), width: Math.max(c.x + c.width, u.box.x + u.box.width) - Math.min(c.x, u.box.x), height: Math.max(c.y + c.height, u.box.y + u.box.height) - Math.min(c.y, u.box.y) }
        : u.box,
    );
  }
  for (const pool of pools) {
    const lanes = lanesOf(live, pool.id);
    if (!lanes.length) continue;
    const r = reconcilePool({
      orientation: orientationOf(pool),
      header: headerOf(live, pool),
      pool: boxOf(pool),
      poolPrev: prev?.get(pool.id),
      lanes: lanes.map((l) => ({ id: l.id, box: boxOf(l), prev: prev?.get(l.id), folded: !!l.customData?.mydrawFolded, content: content.get(l.id) ?? null })),
    });
    if (!r.changed) continue;
    for (const [id, el] of layoutChanges(live.map((e) => out.get(e.id) ?? e), pool.id, r.layout, r.base)) out.set(id, el);
  }
  return out;
}

/**
 * App onChange: once a gesture is over, tile every pool again (a lane resized or dragged, a pool
 * resized, a lane folded or deleted, a shape grown past a lane's edge). Joined to the change's undo
 * step (EVENTUALLY, after the zone membership sync's own update).
 */
export function syncSwimlanes(api: ExcalidrawImperativeAPI, elements: readonly El[], appState: AppState): void {
  if (!elements.some((e) => !e.isDeleted && e.customData?.[POOL_KEY])) {
    lastBoxes.delete(api);
    return;
  }
  if (appState.editingTextElement || appState.newElement || appState.multiElement || appState.cursorButton === "down" || pointerDown) return;
  if (pending.get(api)) return;
  const prev = lastBoxes.get(api);
  if (!planPools(elements, prev).size) {
    lastBoxes.set(api, snapshotOf(elements));
    return;
  }
  pending.set(api, true);
  window.setTimeout(() => {
    pending.set(api, false);
    const scene = api.getSceneElements();
    const changes = planPools(scene, lastBoxes.get(api));
    if (changes.size) {
      const all = api.getSceneElementsIncludingDeleted().map((e) => changes.get(e.id) ?? e);
      api.updateScene({ elements: all, captureUpdate: CaptureUpdateAction.EVENTUALLY });
    }
    lastBoxes.set(api, snapshotOf(api.getSceneElements()));
  }, 0);
}

export function forgetSwimlanes(api: ExcalidrawImperativeAPI): void {
  lastBoxes.delete(api);
}

/** Test hook: elements that would change to tile every pool (0 = all tiled). */
export function untiledPools(api: ExcalidrawImperativeAPI): number {
  return planPools(api.getSceneElements()).size;
}

/**
 * build_diagram `lanes` (item 24): the pool and lane zones come out of ELK as nested boxes; stack
 * the lanes in the spec's order, each one as wide (rows) or tall (columns) as the widest, keeping
 * every node's position across the lanes (so the flow still reads left to right / top to bottom).
 */
export function tileBuiltPools(elements: readonly El[], pools: readonly { id: string; orientation: PoolOrientation; lanes: readonly string[] }[]): El[] {
  let els = [...elements];
  for (const p of pools) {
    const pool = els.find((e) => e.id === p.id);
    const lanes = p.lanes.map((id) => els.find((e) => e.id === id)).filter((e): e is El => !!e);
    if (!pool || !lanes.length) continue;
    const o = p.orientation;
    const header = headerOf(els, pool);
    const horizontal = o === "horizontal";
    const start = horizontal ? Math.min(pool.x, ...lanes.map((l) => l.x)) : Math.min(pool.y + header, ...lanes.map((l) => l.y));
    const end = horizontal ? Math.max(...lanes.map((l) => l.x + l.width)) : Math.max(...lanes.map((l) => l.y + l.height));
    const layout: PoolLayout = {
      orientation: o,
      x: horizontal ? start : pool.x,
      y: horizontal ? pool.y : start - header,
      header,
      cross: Math.max(160, end - start),
      lanes: lanes.map((l) => ({ id: l.id, size: Math.max(80, horizontal ? l.height : l.width) })),
    };
    // Contents keep their place across the lanes; only the stacking direction moves them.
    const base = new Map(lanes.map((l) => [l.id, horizontal ? { ...boxOf(l), x: layout.x } : { ...boxOf(l), y: layout.y + header }]));
    const changes = layoutChanges(els, p.id, layout, base);
    els = els.map((e) => changes.get(e.id) ?? e);
  }
  return els;
}
