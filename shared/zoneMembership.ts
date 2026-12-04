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
  for (const z of zones) {
    if (!changed.has(z.id)) continue;
    const parent = zoneHolding(zones, z, zoneFamily(zones, z.id))?.id ?? null;
    if (parent !== zoneOf(z)) out.push({ ids: [z.id], zone: parent });
  }
  return out;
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
