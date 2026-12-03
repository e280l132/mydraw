// Select by type (palette "Select all shapes / arrows / text / icons / zones / pinned / in this zone /
// same color", MCP `select {where}`). Pure: picks element ids from a scene by what they are; the
// renderer widens them to whole groups and selects them. tests/selectWhere.test.ts.

export const SELECT_TYPES = ["shape", "arrow", "line", "text", "icon", "zone", "image", "frame", "freedraw"] as const;
export type SelectType = (typeof SELECT_TYPES)[number];

export interface SelectWhere {
  type?: SelectType;
  /** customData.mydrawKind (the legend category build_diagram's `kind` writes). */
  kind?: string;
  /** Stroke or fill color (hex, any case). */
  color?: string;
  /** Inside this zone (at any depth). */
  zone?: string;
  /** Pinned (shared/pin.ts) or not. */
  pinned?: boolean;
  /** In this layer (id; elements without one are in "default"), shared/layers.ts. */
  layer?: string;
  /** Has this tag (case-insensitive). */
  tag?: string;
}

export interface SelectEl {
  id: string;
  type: string;
  isDeleted?: boolean;
  groupIds: readonly string[];
  strokeColor?: string;
  backgroundColor?: string;
  containerId?: string | null;
  customData?: Record<string, unknown> | null;
}

const SHAPE_TYPES = new Set(["rectangle", "ellipse", "diamond"]);

const isZone = (e: SelectEl) => !!e.customData?.mydrawZone;
const isIconNode = (e: SelectEl) => e.customData?.mydrawNode === "icon";
/** Parts of something else that are never selected on their own: labels, zone titles, legend, subtitles, an icon node's image and caption. */
function isPart(e: SelectEl, iconGroups: ReadonlySet<string>): boolean {
  if (e.type === "text" && e.containerId) return true;
  if (e.customData?.mydrawZoneTitle || e.customData?.mydrawLegend || e.customData?.mydrawSubtitleOf) return true;
  if (!isIconNode(e) && e.groupIds.length && iconGroups.has(e.groupIds[0])) return true;
  return false;
}

/** What kind of thing an element is, for select by type (null = a part of something else). */
export function selectTypeOf(e: SelectEl, iconGroups: ReadonlySet<string>): SelectType | null {
  if (isPart(e, iconGroups)) return null;
  if (isZone(e)) return "zone";
  if (isIconNode(e)) return "icon";
  if (e.type === "image") return "icon";
  if (SHAPE_TYPES.has(e.type)) return "shape";
  if (e.type === "arrow" || e.type === "line" || e.type === "text" || e.type === "freedraw") return e.type;
  if (e.type === "frame" || e.type === "magicframe") return "frame";
  return null;
}

function zoneChain(e: SelectEl, byId: ReadonlyMap<string, SelectEl>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let z = e.customData?.mydrawZoneId as string | undefined;
  while (typeof z === "string" && !seen.has(z)) {
    seen.add(z);
    out.push(z);
    z = byId.get(z)?.customData?.mydrawZoneId as string | undefined;
  }
  return out;
}

/** Ids matching every given condition (things, not their parts). */
export function selectWhere(scene: readonly SelectEl[], where: SelectWhere): string[] {
  const live = scene.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const iconGroups = new Set(live.filter((e) => isIconNode(e) && e.groupIds.length).map((e) => e.groupIds[0]));
  const color = where.color?.toLowerCase();
  // An icon node's image and caption carry the zone and color; the node's container is what is selected.
  const imageOf = new Map<string, SelectEl>();
  for (const e of live) if (e.type === "image" && e.groupIds.length && iconGroups.has(e.groupIds[0])) imageOf.set(e.groupIds[0], e);
  return live
    .filter((e) => {
      const t = selectTypeOf(e, iconGroups);
      if (!t) return false;
      if (where.type && t !== where.type) return false;
      if (where.kind !== undefined && e.customData?.mydrawKind !== where.kind) return false;
      if (where.pinned !== undefined && (e.customData?.mydrawPinned === true) !== where.pinned) return false;
      if (where.zone !== undefined && (e.id === where.zone || !zoneChain(e, byId).includes(where.zone))) return false;
      if (where.layer !== undefined && ((typeof e.customData?.mydrawLayer === "string" ? e.customData.mydrawLayer : "default") as string) !== where.layer) return false;
      if (where.tag !== undefined && !(Array.isArray(e.customData?.mydrawTags) && (e.customData.mydrawTags as unknown[]).some((t) => typeof t === "string" && t.toLowerCase() === where.tag!.toLowerCase()))) return false;
      if (color) {
        const img = isIconNode(e) && e.groupIds.length ? imageOf.get(e.groupIds[0]) : undefined;
        const colors = [e.strokeColor, e.backgroundColor, img?.customData?.mydrawIconColor as string | undefined].filter((c): c is string => !!c).map((c) => c.toLowerCase());
        if (!colors.includes(color)) return false;
      }
      return true;
    })
    .map((e) => e.id);
}

/** The color a "same color as selection" pick goes by: the fill when there is one, else the stroke. */
export function colorOfSelection(el: SelectEl): string | null {
  const fill = el.backgroundColor;
  if (fill && fill !== "transparent") return fill.toLowerCase();
  return el.strokeColor ? el.strokeColor.toLowerCase() : null;
}

export function isSelectType(v: unknown): v is SelectType {
  return typeof v === "string" && (SELECT_TYPES as readonly string[]).includes(v);
}

/** The palette's ready-made picks. */
export const SELECT_PICKS = [
  { id: "shapes", label: "Select all shapes", where: { type: "shape" } },
  { id: "arrows", label: "Select all arrows", where: { type: "arrow" } },
  { id: "lines", label: "Select all lines", where: { type: "line" } },
  { id: "text", label: "Select all text", where: { type: "text" } },
  { id: "icons", label: "Select all icons", where: { type: "icon" } },
  { id: "zones", label: "Select all zones", where: { type: "zone" } },
  { id: "pinned", label: "Select pinned elements", where: { pinned: true } },
  { id: "inZone", label: "Select everything in the selected zone", where: {} },
  { id: "sameColor", label: "Select elements with the same color", where: {} },
] as const satisfies readonly { id: string; label: string; where: SelectWhere }[];

export type SelectPickId = (typeof SELECT_PICKS)[number]["id"];
