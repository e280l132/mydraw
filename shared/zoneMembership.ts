// Which zone a shape belongs to when it is moved, drawn or pasted by hand (zones drawn by hand,
// plan follow-up to item 20). A zone owns its contents through `customData.mydrawZoneId` on each
// member; the agent sets it explicitly, and this keeps it true to the picture after a change by
// hand: a unit whose centre lies in a zone belongs to the innermost such zone, one dragged out of
// every zone belongs to none. Pure; web/src/zoneMembership.ts applies it.

export interface MemberEl {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  locked?: boolean;
  groupIds: readonly string[];
  containerId?: string | null;
  customData?: Record<string, unknown> | null;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const ZONE_KEY = "mydrawZone";
export const ZONE_OF_KEY = "mydrawZoneId";
export const ZONE_TITLE_KEY = "mydrawZoneTitle";

export const isZoneRect = (e: MemberEl): boolean => !!e.customData?.[ZONE_KEY] && !e.isDeleted;
const zoneOf = (e: MemberEl): string | null => (typeof e.customData?.[ZONE_OF_KEY] === "string" ? (e.customData[ZONE_OF_KEY] as string) : null);

/** Elements that never belong to a zone on their own (they follow something else). */
function follower(e: MemberEl): boolean {
  const d = e.customData ?? {};
  if (e.type === "arrow" || e.type === "line") return true;
  if (e.type === "text" && e.containerId) return true;
  return !!(d[ZONE_TITLE_KEY] || d.mydrawLegend || d.mydrawStepOf || d.mydrawEndLabelOf || d.mydrawSteps || d.mydrawCellOf);
}

export interface Unit {
  /** Unit key: the outermost group, else the element id. */
  key: string;
  ids: string[];
  box: Box;
  zone: string | null;
}

/** Shapes, texts, images and groups that can sit in a zone (zones themselves are left out). */
export function unitsOf(elements: readonly MemberEl[]): Unit[] {
  const byKey = new Map<string, MemberEl[]>();
  const zoneGroups = new Set<string>();
  for (const e of elements) if (isZoneRect(e) && e.groupIds[0]) zoneGroups.add(e.groupIds[0]);
  for (const e of elements) {
    if (e.isDeleted || isZoneRect(e)) continue;
    if (follower(e) && !e.customData?.mydrawCellOf) continue;
    // A zone's own group (rectangle + title) is not a unit.
    if (e.groupIds.some((g) => zoneGroups.has(g))) continue;
    const key = e.groupIds.at(-1) ?? e.id;
    const list = byKey.get(key) ?? [];
    list.push(e);
    byKey.set(key, list);
  }
  const out: Unit[] = [];
  for (const [key, els] of byKey) {
    // Table cells only travel with their table (their container is in the same group).
    const own = els.filter((e) => !e.customData?.mydrawCellOf);
    const lead = own.length ? own : els;
    const x0 = Math.min(...els.map((e) => e.x));
    const y0 = Math.min(...els.map((e) => e.y));
    const x1 = Math.max(...els.map((e) => e.x + e.width));
    const y1 = Math.max(...els.map((e) => e.y + e.height));
    const zones = lead.map(zoneOf).filter((z): z is string => !!z);
    out.push({ key, ids: els.map((e) => e.id), box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, zone: zones[0] ?? null });
  }
  return out;
}

const inside = (b: Box, x: number, y: number) => x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height;
const contains = (outer: Box, inner: Box) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

/** The innermost zone whose rectangle holds the point (smallest area wins), skipping `except`. */
export function zoneAt(zones: readonly MemberEl[], x: number, y: number, except?: ReadonlySet<string>): MemberEl | null {
  let best: MemberEl | null = null;
  for (const z of zones) {
    if (except?.has(z.id) || !inside(z, x, y)) continue;
    if (!best || z.width * z.height < best.width * best.height) best = z;
  }
  return best;
}

/** The innermost zone that fully holds a box (for a zone drawn or moved inside another). */
export function zoneHolding(zones: readonly MemberEl[], box: Box, except?: ReadonlySet<string>): MemberEl | null {
  let best: MemberEl | null = null;
  for (const z of zones) {
    if (except?.has(z.id) || !contains(z, box)) continue;
    if (!best || z.width * z.height < best.width * best.height) best = z;
  }
  return best;
}

/** A zone and every zone nested in it, by id. */
export function zoneFamily(zones: readonly MemberEl[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const z of zones) {
      const p = zoneOf(z);
      if (p && out.has(p) && !out.has(z.id)) {
        out.add(z.id);
        grew = true;
      }
    }
  }
  return out;
}

/** A zone and every zone nested in it, from a zone -> parent map. */
function familyOf(parentOf: ReadonlyMap<string, string | null>, id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [z, p] of parentOf) {
      if (p && out.has(p) && !out.has(z)) {
        out.add(z);
        grew = true;
      }
    }
  }
  return out;
}

export interface MembershipChange {
  ids: string[];
  zone: string | null;
}

/**
 * Membership changes after a change by hand. `changed` = ids whose geometry changed or that are
 * new; when a zone changed, every unit is looked at (a zone moved over shapes or resized around
 * them takes them in, one resized away from them lets them go). Zones themselves get the innermost
 * zone that fully holds them as their parent.
 */
export function membershipChanges(elements: readonly MemberEl[], changed: ReadonlySet<string>): MembershipChange[] {
  const zones = elements.filter(isZoneRect);
  if (!zones.length && !elements.some((e) => !e.isDeleted && zoneOf(e))) return [];
  const zoneChanged = zones.some((z) => changed.has(z.id));
  const out: MembershipChange[] = [];
  for (const u of unitsOf(elements)) {
    if (!zoneChanged && !u.ids.some((id) => changed.has(id))) continue;
    const cx = u.box.x + u.box.width / 2;
    const cy = u.box.y + u.box.height / 2;
    const target = zoneAt(zones, cx, cy)?.id ?? null;
    if (target === u.zone) continue;
    // A unit whose zone is gone (deleted) with no zone under it: drop the stale reference.
    out.push({ ids: u.ids, zone: target });
  }
  // Parents as they stand while this runs, so two zones changed together can never end up inside
  // each other (moving one would then move the other back and forth without end).
  const parentOf = new Map(zones.map((z) => [z.id, zoneOf(z)]));
  for (const z of zones) {
    if (!changed.has(z.id)) continue;
    const family = familyOf(parentOf, z.id);
    // Only a strictly larger zone can hold it: two zones of one size on the same spot hold each other.
    const area = z.width * z.height;
    const bigger = zones.filter((o) => !family.has(o.id) && o.width * o.height > area + 0.5);
    const parent = zoneHolding(bigger, z)?.id ?? null;
    parentOf.set(z.id, parent);
    if (parent !== zoneOf(z)) out.push({ ids: [z.id], zone: parent });
  }
  return out;
}

/** Keys by which a title or header icon points at its zone; a copy carries them over unchanged. */
const ZONE_LINK_KEYS = [ZONE_TITLE_KEY, "mydrawZoneIcon"] as const;
const UNLOCKED = "mydrawZoneUnlocked";

/**
 * Titles and header icons copied with ⌘D, Alt-drag or copy / paste still point at the zone they
 * were copied from, so one zone has two titles and the copied zone none. Returns new customData
 * for each such element: pointed at the zone in its own group (a zone copied whole) when that zone
 * has no title of its own yet, else unlinked (a title copied alone becomes plain text). A link is
 * right when it is the only one for its zone or when it shares the zone's group.
 */
export function zoneLinkFixes(elements: readonly MemberEl[]): { id: string; customData: Record<string, unknown> }[] {
  const live = elements.filter((e) => !e.isDeleted);
  const zones = new Map(live.filter(isZoneRect).map((z) => [z.id, z]));
  const zoneInGroup = new Map<string, MemberEl>();
  for (const z of zones.values()) if (z.groupIds[0] && !zoneInGroup.has(z.groupIds[0])) zoneInGroup.set(z.groupIds[0], z);
  const out = new Map<string, Record<string, unknown>>();
  for (const key of ZONE_LINK_KEYS) {
    const claims = new Map<string, MemberEl[]>();
    for (const e of live) {
      const v = e.customData?.[key];
      if (typeof v !== "string") continue;
      const list = claims.get(v);
      if (list) list.push(e);
      else claims.set(v, [e]);
    }
    if (!claims.size) continue;
    const taken = new Set<string>();
    // Extra claims on a live zone (relinked or unlinked) and claims on a zone that is gone (relinked
    // only: the zone may come back with undo, and its title must still point at it then).
    const wrong: { e: MemberEl; orphan: boolean }[] = [];
    for (const [zid, list] of claims) {
      const z = zones.get(zid);
      const right = z && (list.length === 1 ? list[0] : (list.find((e) => !!e.groupIds[0] && e.groupIds[0] === z.groupIds[0]) ?? list[0]));
      if (right) taken.add(zid);
      for (const e of list) if (e !== right) wrong.push({ e, orphan: !z });
    }
    for (const { e, orphan } of wrong) {
      const home = e.groupIds[0] ? zoneInGroup.get(e.groupIds[0]) : undefined;
      const relink = !!home && !taken.has(home.id) && !claims.has(home.id);
      if (!relink && orphan) continue;
      const data: Record<string, unknown> = { ...(out.get(e.id) ?? e.customData ?? {}) };
      if (relink) {
        taken.add(home!.id);
        data[key] = home!.id;
      } else {
        delete data[key];
        delete data[UNLOCKED];
      }
      out.set(e.id, data);
    }
  }
  return [...out].map(([id, customData]) => ({ id, customData }));
}

/** Zones that share their own (innermost) group with another zone, by that group. */
function sharedZoneGroups<T extends MemberEl>(elements: readonly T[]): Map<string, T[]> {
  const byGroup = new Map<string, T[]>();
  for (const z of elements) {
    if (!isZoneRect(z) || !z.groupIds[0]) continue;
    const list = byGroup.get(z.groupIds[0]);
    if (list) list.push(z);
    else byGroup.set(z.groupIds[0], [z]);
  }
  for (const [g, list] of byGroup) if (list.length < 2) byGroup.delete(g);
  return byGroup;
}

/**
 * Gives every zone its own group and title. A click on a zone's title selects the rectangle inside
 * the zone's group, and Excalidraw keeps the group being edited on what it duplicates there (⌘D,
 * Alt-drag): the copy has no title and shares the original's group, so moving one moves both. Such a
 * copy gets a new group and copies of the title and header icon. `isNew` tells the copies apart when
 * known; else the zone that has a title is the original. `at` = where the original's rectangle was
 * when its title was last beside it (mid-drag the title is a step behind). Null = nothing to do.
 */
export function separateCopiedZones<T extends MemberEl>(elements: readonly T[], newId: () => string, isNew: (id: string) => boolean = () => false, at: (zone: T) => { x: number; y: number } = (z) => z): T[] | null {
  const shared = sharedZoneGroups(elements);
  if (!shared.size) return null;
  const links = (e: MemberEl, zone: string) => ZONE_LINK_KEYS.find((k) => e.customData?.[k] === zone);
  const replaced = new Map<string, T>();
  const added = new Map<string, T[]>();
  for (const [group, zones] of shared) {
    const old = zones.filter((z) => !isNew(z.id));
    const pool = old.length ? old : zones;
    const original = pool.find((z) => elements.some((e) => !e.isDeleted && e.groupIds[0] === group && links(e, z.id))) ?? pool[0];
    const parts = elements.filter((e) => !e.isDeleted && e.groupIds[0] === group && links(e, original.id));
    for (const z of zones) {
      if (z === original) continue;
      const g = newId();
      const regroup = (e: T): T => ({ ...e, groupIds: [g, ...e.groupIds.slice(1)] });
      replaced.set(z.id, regroup(z));
      // Parts duplicated with the rectangle (or already its own) move to the new group; else copy the original's.
      const own = elements.filter((e) => !e.isDeleted && e.groupIds[0] === group && !replaced.has(e.id) && (links(e, z.id) || (isNew(e.id) && links(e, original.id))));
      for (const e of own) replaced.set(e.id, { ...regroup(e), customData: { ...e.customData, [links(e, z.id) ?? links(e, original.id)!]: z.id } });
      if (own.length) continue;
      added.set(
        z.id,
        parts
          .filter((e) => !isNew(e.id))
          .map((e) => ({ ...regroup(e), id: newId(), x: e.x + z.x - at(original).x, y: e.y + z.y - at(original).y, locked: z.locked, customData: { ...e.customData, [links(e, original.id)!]: z.id } })),
      );
    }
  }
  return elements.flatMap((e) => [replaced.get(e.id) ?? e, ...(added.get(e.id) ?? [])]);
}

/** Units inside a box (centre inside), for a zone drawn around existing shapes. Keys of units. */
export function unitsInBox(elements: readonly MemberEl[], box: Box): Unit[] {
  return unitsOf(elements).filter((u) => inside(box, u.box.x + u.box.width / 2, u.box.y + u.box.height / 2));
}

/** The box around units plus padding and a title strip (zone around a selection / fit to contents). */
export function zoneBoxAround(boxes: readonly Box[], pad: number, titleHeight: number, minWidth: number): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.width));
  const y1 = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: x0 - pad, y: y0 - pad - titleHeight, width: Math.max(x1 - x0 + pad * 2, minWidth), height: y1 - y0 + pad * 2 + titleHeight };
}

/** The zone kinds offered for drawing by hand, with their default titles, most used first. */
export const HAND_ZONE_KINDS: readonly { kind: string; label: string }[] = [
  { kind: "vpc", label: "VPC" },
  { kind: "subnet-public", label: "Public subnet" },
  { kind: "subnet-private", label: "Private subnet" },
  { kind: "az", label: "Availability zone" },
  { kind: "region", label: "Region" },
  { kind: "cloud", label: "Cloud" },
  { kind: "network", label: "Network" },
  { kind: "dmz", label: "DMZ" },
  { kind: "onprem", label: "On-prem" },
  { kind: "cluster", label: "Cluster" },
  { kind: "namespace", label: "Namespace" },
  { kind: "security-group", label: "Security group" },
  { kind: "autoscaling", label: "Auto Scaling group" },
  { kind: "trust", label: "Trust boundary" },
  { kind: "tier", label: "Tier" },
  { kind: "group", label: "Logical group" },
];
