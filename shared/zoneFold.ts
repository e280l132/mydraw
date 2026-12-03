// Collapsible zones (plan-upgrades item 23), pure. A folded zone shrinks to its title bar; what is
// inside it is hidden (element pipeline, web/src/zoneFoldOps.ts); arrows from outside to hidden
// shapes are bound to the folded zone instead, their old ends kept to restore on unfold.
//
// Stored: `customData.mydrawFolded = {w, h, title}` on the zone rectangle (its unfolded size and
// title text); on an arrow, `customData.mydrawFoldBinding = {[zoneId]: {x, y, points, startBinding,
// endBinding}}` (one entry per zone that re-bound it, so nested folds unwind in order).
import { ZONE_KEY, ZONE_OF_KEY, ZONE_TITLE_KEY } from "./zoneMembership";

export const FOLDED_KEY = "mydrawFolded";
export const FOLD_BINDING_KEY = "mydrawFoldBinding";
/** Title bar height of a folded zone below its title text. */
export const FOLD_PAD = 10;
export const FOLD_MIN_HEIGHT = 36;

type Data = Record<string, unknown>;
type Pt = readonly [number, number];

export interface Binding {
  elementId: string;
  focus?: number;
  gap?: number;
  fixedPoint?: readonly [number, number] | null;
  [k: string]: unknown;
}

export interface FoldEl {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  groupIds?: readonly string[];
  containerId?: string | null;
  text?: string;
  points?: readonly Pt[];
  startBinding?: Binding | null;
  endBinding?: Binding | null;
  boundElements?: ReadonlyArray<{ id: string; type: string }> | null;
  customData?: Data | null;
}

export interface Folded {
  w: number;
  h: number;
  title?: string;
}

export interface SavedEnds {
  x: number;
  y: number;
  points: Pt[];
  startBinding: Binding | null;
  endBinding: Binding | null;
}

export const foldedOf = (el: FoldEl | undefined | null): Folded | null => {
  const f = el?.customData?.[FOLDED_KEY] as Folded | undefined;
  return f && typeof f === "object" && Number.isFinite(f.w) && Number.isFinite(f.h) ? f : null;
};
export const isZoneEl = (e: FoldEl) => !!e.customData?.[ZONE_KEY] && !e.isDeleted;
const isLinear = (e: FoldEl) => e.type === "arrow" || e.type === "line";
const zoneOf = (e: FoldEl) => (typeof e.customData?.[ZONE_OF_KEY] === "string" ? (e.customData[ZONE_OF_KEY] as string) : null);

/** The zone's title text element. */
export const titleOf = (elements: readonly FoldEl[], zoneId: string) => elements.find((e) => !e.isDeleted && e.customData?.[ZONE_TITLE_KEY] === zoneId);

/** Zones nested in `zoneId` (any depth), not including it. */
export function innerZones(elements: readonly FoldEl[], zoneId: string): Set<string> {
  const zones = elements.filter(isZoneEl);
  const out = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const z of zones) {
      const p = zoneOf(z);
      if (p && (p === zoneId || out.has(p)) && !out.has(z.id) && z.id !== zoneId) {
        out.add(z.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * What is inside a zone (any depth): members of it and of its inner zones, the inner zones and
 * their titles, bound texts of those, and the rest of their groups. Arrows are not included.
 */
export function zoneMembers(elements: readonly FoldEl[], zoneId: string): Set<string> {
  const live = elements.filter((e) => !e.isDeleted);
  const zone = live.find((e) => e.id === zoneId);
  const inner = innerZones(live, zoneId);
  const holders = new Set([zoneId, ...inner]);
  const out = new Set<string>();
  for (const e of live) {
    if (e.id === zoneId || isLinear(e)) continue;
    const z = zoneOf(e);
    if ((z && holders.has(z)) || inner.has(e.id)) out.add(e.id);
    const t = e.customData?.[ZONE_TITLE_KEY];
    if (typeof t === "string" && inner.has(t)) out.add(e.id);
  }
  // Whole groups (icon nodes, grouped shapes), but not the zone's own group (zone + title).
  const own = new Set(zone?.groupIds ?? []);
  const groups = new Set<string>();
  for (const e of live) if (out.has(e.id)) for (const g of e.groupIds ?? []) if (!own.has(g)) groups.add(g);
  for (const e of live) if (!isLinear(e) && e.id !== zoneId && (e.groupIds ?? []).some((g) => groups.has(g))) out.add(e.id);
  // Bound texts follow their container.
  for (const e of live) if (e.containerId && out.has(e.containerId)) out.add(e.id);
  return out;
}

/** Units counted in a folded title: members that are not texts bound to something, zone titles or images of icon nodes. */
export function memberCount(elements: readonly FoldEl[], zoneId: string): number {
  const ids = zoneMembers(elements, zoneId);
  const byId = new Map(elements.map((e) => [e.id, e]));
  const groups = new Set<string>();
  let n = 0;
  for (const id of ids) {
    const e = byId.get(id)!;
    if (e.containerId || e.customData?.[ZONE_TITLE_KEY]) continue;
    const g = e.groupIds?.at(-1);
    if (g) {
      if (groups.has(g)) continue;
      groups.add(g);
    }
    n++;
  }
  return n;
}

/** "▸ Title (5)" */
export const foldedTitle = (title: string, count: number) => `▸ ${title.replace(/^▸\s*/, "")} (${count})`;

/** Ids hidden by folded zones: members of every folded zone, and arrows whose ends are both hidden (or unbound and in a folded zone). */
export function foldHidden(elements: readonly FoldEl[]): Set<string> {
  const live = elements.filter((e) => !e.isDeleted);
  const out = new Set<string>();
  for (const z of live) if (isZoneEl(z) && foldedOf(z)) for (const id of zoneMembers(live, z.id)) out.add(id);
  if (!out.size) return out;
  const folded = new Set(live.filter((z) => isZoneEl(z) && foldedOf(z)).map((z) => z.id));
  for (const a of live) {
    if (!isLinear(a)) continue;
    const s = a.startBinding?.elementId;
    const t = a.endBinding?.elementId;
    if (s && t ? out.has(s) && out.has(t) : (s && out.has(s)) || (t && out.has(t)) || (!s && !t && zoneChainHas(a, folded, out))) out.add(a.id);
  }
  // Labels of hidden arrows.
  for (const e of live) if (e.containerId && out.has(e.containerId)) out.add(e.id);
  return out;
}

function zoneChainHas(a: FoldEl, folded: ReadonlySet<string>, hidden: ReadonlySet<string>): boolean {
  const z = zoneOf(a);
  return !!z && (folded.has(z) || hidden.has(z));
}

/** Where an arrow from `from` meets the folded bar: the middle of the left / right side when it comes from that side, else the top / bottom straight above or below it. */
export function edgePoint(box: { x: number; y: number; width: number; height: number }, from: Pt): [number, number] {
  const cy = box.y + box.height / 2;
  if (from[0] < box.x) return [box.x, cy];
  if (from[0] > box.x + box.width) return [box.x + box.width, cy];
  const x = Math.min(box.x + box.width - 16, Math.max(box.x + 16, from[0]));
  return [x, from[1] < cy ? box.y : box.y + box.height];
}

export interface FoldPlan {
  /** Element patches (by id): zone size + FOLDED_KEY, title text, arrows re-bound. */
  patches: Map<string, Data>;
  hidden: Set<string>;
}

const absPoints = (a: FoldEl): Pt[] => (a.points ?? [[0, 0]]).map(([px, py]) => [a.x + px, a.y + py] as Pt);

/**
 * Fold `zoneId`: the zone keeps its width and shrinks to its title bar; its title reads "▸ Title (n)";
 * arrows from outside to a member are bound to the zone (straight from their other end to the
 * facing side of the folded box), their old geometry kept under FOLD_BINDING_KEY[zoneId].
 * Null when it is not a zone or already folded.
 */
export function foldPlan(elements: readonly FoldEl[], zoneId: string): FoldPlan | null {
  const live = elements.filter((e) => !e.isDeleted);
  const zone = live.find((e) => e.id === zoneId);
  if (!zone || !isZoneEl(zone) || foldedOf(zone)) return null;
  const title = titleOf(live, zoneId);
  const members = zoneMembers(live, zoneId);
  const titleBottom = title ? title.y + title.height - zone.y : 0;
  const h = Math.min(zone.height, Math.max(FOLD_MIN_HEIGHT, titleBottom + FOLD_PAD));
  const patches = new Map<string, Data>();
  const zoneData: Data = { ...(zone.customData ?? {}), [FOLDED_KEY]: { w: zone.width, h: zone.height, ...(title ? { title: title.text ?? "" } : {}) } };
  patches.set(zone.id, { height: h, customData: zoneData });
  if (title) patches.set(title.id, { text: foldedTitle(title.text ?? "", memberCount(live, zoneId)) });
  const box = { x: zone.x, y: zone.y, width: zone.width, height: h };
  const hidden = new Set(members);
  for (const a of live) {
    if (a.type !== "arrow") continue;
    const s = a.startBinding?.elementId;
    const t = a.endBinding?.elementId;
    const sIn = !!s && members.has(s);
    const tIn = !!t && members.has(t);
    if (sIn && tIn) {
      hidden.add(a.id);
      continue;
    }
    if (!sIn && !tIn) continue;
    const pts = absPoints(a);
    const saved: SavedEnds = { x: a.x, y: a.y, points: (a.points ?? []).map((p) => [p[0], p[1]] as Pt), startBinding: a.startBinding ?? null, endBinding: a.endBinding ?? null };
    const otherEnd = sIn ? pts[pts.length - 1] : pts[0];
    const hit = edgePoint(box, otherEnd);
    const start: Pt = sIn ? hit : otherEnd;
    const end: Pt = sIn ? otherEnd : hit;
    const bind: Binding = { elementId: zone.id, focus: 0, gap: 4, fixedPoint: null };
    const fold = { ...((a.customData?.[FOLD_BINDING_KEY] as Data | undefined) ?? {}), [zone.id]: saved };
    patches.set(a.id, {
      x: start[0],
      y: start[1],
      points: [
        [0, 0],
        [end[0] - start[0], end[1] - start[1]],
      ],
      startBinding: sIn ? bind : (a.startBinding ?? null),
      endBinding: tIn ? bind : (a.endBinding ?? null),
      customData: { ...(a.customData ?? {}), [FOLD_BINDING_KEY]: fold },
    });
  }
  for (const e of live) if (e.containerId && hidden.has(e.containerId)) hidden.add(e.id);
  return { patches, hidden };
}

/**
 * Unfold `zoneId`: size and title back; arrows re-bound by this fold get their old ends and
 * geometry back (the caller re-routes them, since the far end may have moved). Null when not folded.
 */
export function unfoldPlan(elements: readonly FoldEl[], zoneId: string): { patches: Map<string, Data>; rerouted: string[] } | null {
  const live = elements.filter((e) => !e.isDeleted);
  const zone = live.find((e) => e.id === zoneId);
  const f = zone && foldedOf(zone);
  if (!zone || !f) return null;
  const patches = new Map<string, Data>();
  const data: Data = { ...(zone.customData ?? {}) };
  delete data[FOLDED_KEY];
  patches.set(zone.id, { width: f.w, height: f.h, customData: data });
  const title = titleOf(live, zoneId);
  if (title && typeof f.title === "string") patches.set(title.id, { text: f.title });
  const rerouted: string[] = [];
  for (const a of live) {
    const all = a.customData?.[FOLD_BINDING_KEY] as Record<string, SavedEnds> | undefined;
    const saved = all?.[zoneId];
    if (!saved) continue;
    const rest = { ...all };
    delete rest[zoneId];
    const cd: Data = { ...(a.customData ?? {}) };
    if (Object.keys(rest).length) cd[FOLD_BINDING_KEY] = rest;
    else delete cd[FOLD_BINDING_KEY];
    // The end that stayed outside may have moved while folded: keep it where it is now.
    const now = absPoints(a);
    const oldPts = saved.points.length ? saved.points : [[0, 0] as Pt];
    const old = oldPts.map(([px, py]) => [saved.x + px, saved.y + py] as Pt);
    const sKept = saved.startBinding?.elementId !== undefined && saved.startBinding.elementId === a.startBinding?.elementId;
    const tKept = saved.endBinding?.elementId !== undefined && saved.endBinding.elementId === a.endBinding?.elementId;
    if (sKept || (!saved.startBinding && a.startBinding?.elementId !== zoneId)) old[0] = now[0];
    if (tKept || (!saved.endBinding && a.endBinding?.elementId !== zoneId)) old[old.length - 1] = now[now.length - 1];
    const x0 = old[0][0];
    const y0 = old[0][1];
    patches.set(a.id, {
      x: x0,
      y: y0,
      points: old.map(([px, py]) => [px - x0, py - y0]),
      startBinding: saved.startBinding,
      endBinding: saved.endBinding,
      customData: cd,
    });
    rerouted.push(a.id);
  }
  return { patches, rerouted };
}

/** Apply patches to plain element objects (tests, in-memory layout). */
export function applyPatches<T extends FoldEl>(elements: readonly T[], patches: ReadonlyMap<string, Data>): T[] {
  return elements.map((e) => (patches.has(e.id) ? ({ ...e, ...patches.get(e.id) } as T) : e));
}

/** Folded zones, outermost first (so a parent unfolds before its children are looked at). */
export function foldedZones(elements: readonly FoldEl[]): string[] {
  const zones = elements.filter((e) => isZoneEl(e) && foldedOf(e));
  const depth = (z: FoldEl) => {
    let d = 0;
    const byId = new Map(elements.map((e) => [e.id, e]));
    for (let p = zoneOf(z); p && d < 50; p = zoneOf(byId.get(p) ?? ({} as FoldEl))) d++;
    return d;
  };
  return zones.sort((a, b) => depth(a) - depth(b)).map((z) => z.id);
}

/** Unfold every folded zone in memory (outermost first); returns the scene and the ids to fold again (innermost first). */
export function unfoldAll<T extends FoldEl>(elements: readonly T[]): { elements: T[]; refold: string[] } {
  let els = [...elements];
  const order = foldedZones(els);
  // Outer zones first: an outer fold re-bound arrows that an inner fold had bound to the inner zone.
  for (const id of order) {
    const p = unfoldPlan(els, id);
    if (p) els = applyPatches(els, p.patches);
  }
  return { elements: els, refold: [...order].reverse() };
}

/** Fold `ids` again in memory, in the given order. */
export function refoldAll<T extends FoldEl>(elements: readonly T[], ids: readonly string[]): T[] {
  let els = [...elements];
  for (const id of ids) {
    const p = foldPlan(els, id);
    if (p) els = applyPatches(els, p.patches);
  }
  return els;
}
