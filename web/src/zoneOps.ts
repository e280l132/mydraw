// Zones by hand and by the agent: create (from a box, around shapes or a selection), change kind,
// fit to contents, select contents, rename, remove keeping contents, and keep membership true after
// changes by hand (shared/zoneMembership.ts). The agent's create_zone uses createZone too.
import { foldHidden, type FoldEl } from "../../shared/zoneFold";
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { requireColor } from "../../shared/palettes";
import { tint } from "../../shared/diagram";
import { inferZoneKind, isZoneKind, ZONE_KIND_STYLES, ZONE_KINDS, type ZoneKind } from "../../shared/zoneKinds";
import { HAND_ZONE_KINDS, isZoneRect, membershipChanges, unitsInBox, unitsOf, separateCopiedZones, zoneBoxAround, zoneFamily, zoneHolding, zoneLinkFixes, type Box, type MemberEl } from "../../shared/zoneMembership";
import { DASH_KEY, isDashId } from "../../shared/dash";
import { makeZone, zoneTitleSize } from "./agent/diagram";
import { setLocked } from "./zoneEdit";
import { lastPositions } from "./zoneFollow";
import { bindTarget, boundsOf, isZone, measureText, randomId, withGroupsAndLabels, zoneOf, type El, type ElMap } from "./agent/sceneOps";
import { AFTER_COMMIT } from "./afterCommit";

type Loose = Record<string, unknown>;
type Commit = (api: ExcalidrawImperativeAPI, changed: readonly El[], added?: readonly El[], beforeId?: string) => void;

/** Plain commit: changed + added, one undo step; added go just below `beforeId` when given. */
export const commitZone: Commit = (api, changed, added = [], beforeId) => {
  if (!changed.length && !added.length) return;
  const byId = new Map(changed.map((e) => [e.id, e]));
  const current = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  const at = beforeId ? current.findIndex((e) => e.id === beforeId) : -1;
  const placed = at >= 0 ? [...current.slice(0, at), ...added.map((e) => ({ ...e, index: null }) as El), ...current.slice(at)] : [...current, ...added];
  api.updateScene({ elements: placed, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
};

export interface CreateZoneParams {
  id?: unknown;
  label?: unknown;
  ids?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  padding?: unknown;
  parent?: unknown;
  kind?: unknown;
  color?: unknown;
  fill?: unknown;
  style?: unknown;
  locked?: unknown;
}

/**
 * Create a zone (create_zone, the Zone tool, Zone around selection). Members = `ids`; the box = x, y,
 * width, height when given (members inside it), else around the members. Parent = `parent`, else
 * the zone all members share, else the innermost zone that holds the box. One undo step.
 */
export function createZone(api: ExcalidrawImperativeAPI, p: CreateZoneParams, commit: Commit = commitZone) {
  const scene = api.getSceneElements();
  const st = api.getAppState();
  const map: ElMap = new Map(scene.map((e) => [e.id, e]));
  const font = st.currentItemFontFamily as number;
  const label = typeof p.label === "string" && p.label ? p.label : null;
  const id = typeof p.id === "string" && p.id ? p.id : randomId();
  if (api.getSceneElementsIncludingDeleted().some((e) => e.id === id || e.id === `${id}.title`)) throw new Error(`id "${id}" is already used in this drawing`);
  const pad = typeof p.padding === "number" ? p.padding : 24;
  const { titleHeight, minWidth } = zoneTitleSize(label ?? undefined, font);
  if (p.ids !== undefined && (!Array.isArray(p.ids) || !p.ids.every((x) => typeof x === "string"))) throw new Error("ids must be an array of ids");
  const memberIds = (p.ids as string[] | undefined) ?? [];
  const members = memberIds.map((m) => {
    const el = map.get(m);
    if (!el) throw new Error(`no element with id "${m}"`);
    return bindTarget(el, map);
  });
  let box: Box;
  if ([p.x, p.y, p.width, p.height].every((v) => typeof v === "number")) {
    box = { x: p.x as number, y: p.y as number, width: p.width as number, height: p.height as number };
  } else if (members.length) {
    const b = boundsOf(withGroupsAndLabels(members.map((m) => m.id), scene));
    box = { x: b.x - pad, y: b.y - pad - titleHeight, width: Math.max(b.width + pad * 2, minWidth), height: b.height + pad * 2 + titleHeight };
  } else throw new Error("give ids of the elements inside the zone, or x, y, width and height");
  let parent: string | null = typeof p.parent === "string" ? p.parent : null;
  if (parent && !isZone(map.get(parent))) throw new Error(`"${parent}" is not a zone`);
  if (!parent && members.length) {
    const zs = new Set(members.map((m) => zoneOf(m)));
    if (zs.size === 1) parent = [...zs][0];
  }
  if (!parent) {
    const zones = (scene as unknown as MemberEl[]).filter(isZoneRect);
    const memberZones = new Set(members.filter((m) => isZone(m)).flatMap((m) => [...zoneFamily(zones, m.id)]));
    parent = zoneHolding(zones, box, memberZones)?.id ?? null;
  }
  if (p.kind !== undefined && !isZoneKind(p.kind)) throw new Error(`kind must be one of ${ZONE_KINDS.join(", ")}`);
  // Colour given, else the kind's look (given or read from the label), else the old blue.
  const kind = isZoneKind(p.kind) ? p.kind : inferZoneKind(label ?? undefined);
  const kindLook = kind && typeof p.color !== "string" ? ZONE_KIND_STYLES[kind] : undefined;
  const stroke = typeof p.color === "string" ? requireColor(p.color, "color") : (kindLook?.stroke ?? "#1971c2");
  const fillColor = typeof p.fill === "string" ? requireColor(p.fill, "fill") : (kindLook?.fill ?? tint(stroke));
  const zone = makeZone({
    id,
    label,
    box,
    stroke,
    fill: fillColor,
    ...(kind ? { customData: { mydrawZoneKind: kind } } : {}),
    style: p.style === "dashed" || p.style === "dotted" ? p.style : (kindLook?.style ?? "solid"),
    strokeWidth: parent ? 1 : 2,
    roughness: st.currentItemRoughness,
    fontFamily: font,
    locked: p.locked !== false,
    parent,
  });
  // Every element of a member unit belongs (groups move as one).
  const unitEls = withGroupsAndLabels(members.map((m) => m.id), scene).filter((e) => !(e.type === "text" && (e as El & { containerId?: string | null }).containerId));
  const changed = unitEls.map((m) => newElementWith(m, { customData: { ...(m.customData ?? {}), mydrawZoneId: id } }));
  // Behind its contents: just below the lowest member (or on top when it has none).
  const order = api.getSceneElementsIncludingDeleted();
  const memberSet = new Set(withGroupsAndLabels(members.map((m) => m.id), scene).map((e) => e.id));
  const first = order.find((e) => memberSet.has(e.id));
  commit(api, changed, zone, first?.id);
  return { zone: id, title: zone[1]?.id ?? null, members: members.map((m) => m.id), parent, bounds: box };
}

/** Default title of a kind ("Public subnet"). */
export const kindTitle = (kind: string): string => HAND_ZONE_KINDS.find((k) => k.kind === kind)?.label ?? "Zone";

/** The Zone tool: a zone of `kind` in `box`, holding the shapes whose centre is inside. Returns its id. */
export function zoneFromBox(api: ExcalidrawImperativeAPI, box: Box, kind: string, label = kindTitle(kind)): string {
  const scene = api.getSceneElements() as unknown as MemberEl[];
  const units = unitsInBox(scene, box);
  // Lead element of each unit (its first non-text element), so createZone brings the whole unit.
  const ids = units.map((u) => u.ids.find((i) => scene.find((e) => e.id === i)?.type !== "text") ?? u.ids[0]);
  return createZone(api, { label, kind, ids, ...box }).zone;
}

/** Zone around the selected shapes. Null when nothing that can sit in a zone is selected. */
export function zoneAroundSelection(api: ExcalidrawImperativeAPI, kind: string, label = kindTitle(kind)): string | null {
  const st = api.getAppState();
  const scene = api.getSceneElements();
  const picked = new Set(withGroupsAndLabels(Object.keys(st.selectedElementIds).filter((k) => st.selectedElementIds[k]), scene).map((e) => e.id));
  const units = unitsOf(scene as unknown as MemberEl[]).filter((u) => u.ids.some((i) => picked.has(i)));
  // Selected zones go inside the new one too.
  const zones = scene.filter((e) => picked.has(e.id) && isZone(e));
  if (!units.length && !zones.length) return null;
  const ids = [...units.map((u) => u.ids.find((i) => scene.find((e) => e.id === i)?.type !== "text") ?? u.ids[0]), ...zones.map((z) => z.id)];
  return createZone(api, { label, kind, ids }).zone;
}

/** The zone the selection is (its rectangle or title selected), else null. */
export function selectedZone(api: ExcalidrawImperativeAPI): El | null {
  const st = api.getAppState();
  const scene = api.getSceneElements();
  for (const id of Object.keys(st.selectedElementIds)) {
    if (!st.selectedElementIds[id]) continue;
    const e = scene.find((x) => x.id === id);
    if (!e) continue;
    if (isZone(e)) return e;
    const of = e.customData?.mydrawZoneTitle;
    if (typeof of === "string") return scene.find((x) => x.id === of) ?? null;
  }
  return null;
}

const titleOf = (scene: readonly El[], zoneId: string) => scene.find((e) => e.customData?.mydrawZoneTitle === zoneId && !e.isDeleted);

/** Restyle a zone as another kind (colours, dash); the title follows the border colour. One undo step. */
export function setZoneKind(api: ExcalidrawImperativeAPI, zoneId: string, kind: ZoneKind): void {
  const scene = api.getSceneElements();
  const z = scene.find((e) => e.id === zoneId);
  if (!z || !isZone(z)) throw new Error("select a zone first");
  const look = ZONE_KIND_STYLES[kind];
  const data: Loose = { ...(z.customData ?? {}), mydrawZoneKind: kind };
  delete data[DASH_KEY];
  const changed: El[] = [newElementWith(z, { strokeColor: look.stroke, backgroundColor: look.fill, strokeStyle: isDashId(look.style) ? "dashed" : look.style, customData: data } as never)];
  const t = titleOf(scene, zoneId) as (El & { text: string }) | undefined;
  if (t) {
    const patch: Loose = {};
    if (t.strokeColor === z.strokeColor) patch.strokeColor = look.stroke;
    // A title still at the old kind's default name takes the new kind's.
    const oldKind = z.customData?.mydrawZoneKind;
    if (typeof oldKind === "string" && t.text === kindTitle(oldKind)) {
      const text = kindTitle(kind);
      Object.assign(patch, { text, originalText: text, width: zoneTitleWidth(text, t) });
    }
    if (Object.keys(patch).length) changed.push(newElementWith(t, patch as never));
  }
  commitZone(api, changed);
}

function zoneTitleWidth(text: string, t: El): number {
  const x = t as El & { fontSize: number; fontFamily: number };
  return measureText(text, x.fontSize, x.fontFamily).width;
}

/** Members of a zone (every element it carries when it moves), without the zone and its title. */
export function zoneContents(scene: readonly El[], zoneId: string): El[] {
  const t = titleOf(scene, zoneId);
  return withGroupsAndLabels([zoneId], scene).filter((e) => e.id !== zoneId && e.id !== t?.id);
}

/** Fit a zone around its contents (padding 24, room for the title). One undo step. */
export function fitZone(api: ExcalidrawImperativeAPI, zoneId: string): boolean {
  if (api.getSceneElements().find((e) => e.id === zoneId)?.customData?.mydrawFolded) return false; // folded (item 23): unfold first
  const scene = api.getSceneElements();
  const z = scene.find((e) => e.id === zoneId);
  if (!z || !isZone(z)) return false;
  const inside = zoneContents(scene, zoneId);
  if (!inside.length) return false;
  const t = titleOf(scene, zoneId);
  const font = (t as (El & { fontFamily: number }) | undefined)?.fontFamily ?? (api.getAppState().currentItemFontFamily as number);
  const { titleHeight, minWidth } = zoneTitleSize((t as (El & { text: string }) | undefined)?.text, font);
  const b = boundsOf(inside);
  const box = zoneBoxAround([b], 24, titleHeight, minWidth);
  const changed: El[] = [newElementWith(z, { ...box } as never)];
  if (t) changed.push(newElementWith(t, { x: t.x + (box.x - z.x), y: t.y + (box.y - z.y) } as never));
  commitZone(api, changed);
  return true;
}

/** Select what is inside a zone (not the zone). */
export function selectZoneContents(api: ExcalidrawImperativeAPI, zoneId: string): number {
  const inside = zoneContents(api.getSceneElements(), zoneId).filter((e) => !e.locked);
  const groups: Record<string, true> = {};
  for (const e of inside) if (e.groupIds.at(-1)) groups[e.groupIds.at(-1)!] = true;
  api.updateScene({
    appState: { selectedElementIds: Object.fromEntries(inside.map((e) => [e.id, true])), selectedGroupIds: groups, editingGroupId: null } as Partial<AppState> as AppState,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  return inside.length;
}

/** Remove a zone, keeping what was in it (it moves up to the zone around, if any). One undo step. */
export function removeZone(api: ExcalidrawImperativeAPI, zoneId: string): boolean {
  const scene = api.getSceneElements();
  const z = scene.find((e) => e.id === zoneId);
  if (!z || !isZone(z)) return false;
  const parent = zoneOf(z);
  const changed: El[] = [];
  for (const e of scene) {
    if (e.id === zoneId || e.customData?.mydrawZoneTitle === zoneId) changed.push(newElementWith(e, { isDeleted: true } as never));
    else if (e.customData?.mydrawZoneId === zoneId) {
      const data: Loose = { ...e.customData };
      if (parent) data.mydrawZoneId = parent;
      else delete data.mydrawZoneId;
      changed.push(newElementWith(e, { customData: data } as never));
    }
  }
  commitZone(api, changed);
  return true;
}

// ---------- membership after changes by hand ----------

type Geo = Map<string, string>;
const geoOf = (e: El) => `${Math.round(e.x)},${Math.round(e.y)},${Math.round(e.width)},${Math.round(e.height)}`;
const lastGeo = new WeakMap<ExcalidrawImperativeAPI, Geo>();
const pendingSync = new WeakMap<ExcalidrawImperativeAPI, boolean>();
let lastInput = 0;
let pointerDown = false;
if (typeof window !== "undefined") {
  const mark = () => (lastInput = Date.now());
  window.addEventListener("pointerdown", () => ((pointerDown = true), mark()), true);
  window.addEventListener("pointerup", () => ((pointerDown = false), mark()), true);
  window.addEventListener("keyup", mark, true);
  window.addEventListener("paste", mark, true);
}

/**
 * App onChange: after a change by hand (a pointer or key was used just before), shapes whose centre
 * is now in a zone join the innermost one, shapes dragged out of every zone leave, a moved or
 * resized zone takes in / lets go of shapes and gets the zone around it as its parent. Agent
 * commands set membership themselves and are left alone. Joined to the change's undo step.
 */
export function syncZoneMembership(api: ExcalidrawImperativeAPI, elements: readonly El[], appState: AppState): void {
  const live = elements.filter((e) => !e.isDeleted);
  // No zones and nobody in one: nothing to sync, and no geometry snapshot worth building on every change.
  if (!live.some((e) => isZone(e) || e.customData?.mydrawZoneId)) {
    lastGeo.delete(api);
    return;
  }
  const prev = lastGeo.get(api);
  const now: Geo = new Map(live.map((e) => [e.id, geoOf(e)]));
  if (appState.editingTextElement || appState.newElement || appState.multiElement || pointerDown) return; // wait for the end of the gesture (snapshot kept)
  lastGeo.set(api, now);
  if (!prev || Date.now() - lastInput > 1500) return;
  const changed = new Set<string>();
  for (const [id, g] of now) if (prev.get(id) !== g) changed.add(id);
  if (!changed.size) return;
  if (pendingSync.get(api)) return;
  pendingSync.set(api, true);
  window.setTimeout(() => {
    pendingSync.set(api, false);
    // Collapsible zones (item 23): hidden members keep their zone, and a folded zone takes nobody in.
    const all0 = api.getSceneElements();
    const hiddenNow = foldHidden(all0 as unknown as FoldEl[]);
    const foldedIds = new Set(all0.filter((e) => e.customData?.mydrawFolded).map((e) => e.id));
    const scene = hiddenNow.size || foldedIds.size ? all0.filter((e) => !hiddenNow.has(e.id) && !foldedIds.has(e.id) && !foldedIds.has(e.customData?.mydrawZoneTitle as string)) : all0;
    const moves = membershipChanges(scene as unknown as MemberEl[], changed);
    // A zone or title copied (⌘D, Alt-drag, paste) still points at the original: relink or unlink it.
    const links = new Map(zoneLinkFixes(all0 as unknown as MemberEl[]).map((f) => [f.id, f.customData]));
    if (!moves.length && !links.size) return;
    const to = new Map<string, string | null>();
    for (const m of moves) for (const id of m.ids) to.set(id, m.zone);
    const all = api.getSceneElementsIncludingDeleted().map((e) => {
      if (!to.has(e.id) && !links.has(e.id)) return e;
      const data: Loose = { ...(links.get(e.id) ?? e.customData ?? {}) };
      if (!to.has(e.id)) return newElementWith(e, { customData: data } as never);
      const z = to.get(e.id);
      if (z) data.mydrawZoneId = z;
      else delete data.mydrawZoneId;
      return newElementWith(e, { customData: data } as never);
    });
    api.updateScene({ elements: all, captureUpdate: AFTER_COMMIT });
  }, 0);
}

/** New versions of what `separateCopiedZones` / `zoneLinkFixes` changed, so Excalidraw sees the change. */
function bumped(next: readonly El[], before: ReadonlyMap<string, El>): El[] {
  return next.map((e) => {
    const was = before.get(e.id);
    return was === e ? e : newElementWith(was ?? e, { groupIds: e.groupIds, customData: e.customData, ...(was ? {} : { seed: Math.floor(Math.random() * 2 ** 31) }) } as never);
  });
}

/**
 * Excalidraw's `onDuplicate` (⌘D and Alt-drag, before the copies reach the scene): a copied zone is
 * a zone of its own at once, with its own group, title and header icon. Undone with the duplicate.
 */
export function duplicateZones(next: readonly El[], prev: readonly El[], api: ExcalidrawImperativeAPI | null): El[] | undefined {
  if (!next.some((e) => isZone(e) || e.customData?.mydrawZoneTitle || e.customData?.mydrawZoneIcon)) return undefined;
  const old = new Set(prev.map((e) => e.id));
  const seen = api ? lastPositions(api) : undefined;
  const split = (separateCopiedZones(next as unknown as MemberEl[], randomId, (id) => !old.has(id), (z) => seen?.get(z.id) ?? z) ?? next) as unknown as El[];
  const links = new Map(zoneLinkFixes(split as unknown as MemberEl[]).map((f) => [f.id, f.customData]));
  if (split === next && !links.size) return undefined;
  return bumped(split.map((e) => (links.has(e.id) ? ({ ...e, customData: links.get(e.id) } as El) : e)), new Map(next.map((e) => [e.id, e])));
}

/** Drawings saved while copied zones still shared the original's group (0.10.1 and before): split them on open. */
export function repairSharedZones(elements: readonly El[]): El[] | null {
  const split = separateCopiedZones(elements as unknown as MemberEl[], randomId) as unknown as El[] | null;
  return split && bumped(split, new Map(elements.map((e) => [e.id, e])));
}

/** Title font sizes offered for a zone (Excalidraw's S / M / L / XL). */
export const ZONE_TITLE_SIZES = [
  { id: "small", label: "S", size: 16 },
  { id: "medium", label: "M", size: 20 },
  { id: "large", label: "L", size: 28 },
  { id: "veryLarge", label: "XL", size: 36 },
] as const;

/** A zone's title element (null when it has none). */
export function zoneTitle(api: ExcalidrawImperativeAPI, zoneId: string): (El & { text: string; fontSize: number; fontFamily: number }) | null {
  return (titleOf(api.getSceneElements(), zoneId) as (El & { text: string; fontSize: number; fontFamily: number }) | undefined) ?? null;
}

/** Set a zone title's font size; it keeps its top-left corner. One undo step. */
export function setZoneTitleSize(api: ExcalidrawImperativeAPI, zoneId: string, fontSize: number): boolean {
  const t = zoneTitle(api, zoneId);
  if (!t || t.fontSize === fontSize) return false;
  const m = measureText(t.text, fontSize, t.fontFamily);
  commitZone(api, [newElementWith(t, { fontSize, width: m.width, height: m.height } as never)]);
  return true;
}

/** Select a zone's title alone (inside the zone's group), so the panel's text controls apply to it. */
export function selectZoneTitle(api: ExcalidrawImperativeAPI, zoneId: string): boolean {
  const scene = api.getSceneElements();
  const z = scene.find((e) => e.id === zoneId);
  const t = titleOf(scene, zoneId);
  if (!z || !t) return false;
  const ids = new Set([z.id, t.id]);
  api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map((e) => (ids.has(e.id) && e.locked ? setLocked(e, false) : e)),
    appState: { editingGroupId: z.groupIds[0] ?? null, selectedElementIds: { [t.id]: true }, selectedGroupIds: {} } as Partial<AppState> as AppState,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  return true;
}
