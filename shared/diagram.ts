// The diagram description used by build_diagram (and produced by the Mermaid parser and the
// templates): nodes, edges, zones. Validation and defaults live here; layout in layout.ts; the
// renderer turns a laid-out diagram into Excalidraw elements (web/src/agent/diagram.ts).
import { C4_NODE_KINDS, C4_ZONE_KINDS, type C4NodeKind, type C4ZoneKind } from "./c4";
import { normalizeTags } from "./layers";
import { normalizeIconSketch, type IconSketch } from "./iconSketch";
import { resolveShadowInput, type Shadow } from "./shadow";
import { resolveJumpInput, type Jump } from "./lineJumps";
import { resolveFlowInput, type Flow } from "./flow";
import { STROKE_STYLE_NAMES, type StrokeStyleName } from "./dash";
import { resolveGradientInput, type Gradient } from "./gradient";
import { defaultPattern, resolvePatternInput, type FillPattern } from "./fillPattern";
import { requireFillStyle, type FillStyleId } from "./fills";
import { hexToRgb, rgbToHex } from "./colorMath";
import { linkProblem } from "./links";
import { fillLabelTemplate } from "./placeholders";
import { normalizeBadges, type Badge } from "./badges";
import { requireColor, resolveColor } from "./palettes";
import { ARROWHEADS, EDGE_WEIGHTS, LOOKS_LIST, NODE_EMPHASES, TYPE_ROLES, type Arrowhead, type EdgeWeight, type KindStyle, type LookName, type NodeEmphasis, type Typography } from "./diagramLook";
import { normalizeOutline, type TextOutline } from "./textOutline";
import type { LayoutAlgorithm, LayoutDirection } from "./layout";
import type { Routing } from "./routing";
import { SVG_SHAPES, type SvgShape } from "./shapeSvgs";
import { NODE_ROLES, type NodeRole } from "./nodeRoles";
import { inferZoneKind, neutralZoneStyle, ZONE_KIND_STYLES, ZONE_KINDS, type ZoneKind } from "./zoneKinds";
import { gridZoneIds, parseCell, type DiagramGrid, type GridBand } from "./gridLayout";
import { cardinalityHeads, DIAGRAM_TYPES, PALETTE_MODES, type DiagramType, type PaletteMode } from "./diagramTypes";
import { POOL_ORIENTATIONS, type PoolOrientation } from "./swimlanes";
import { LABEL_POSITIONS, type LabelPosition } from "./sideCaption";
import { PAPER_KINDS, type PaperKind } from "./paper";

/** Excalidraw's own shapes, plus the drawn ones of shared/shapeSvgs.ts (cylinder for a database, ...). */
/** A node's iconStyle (agent input), validated; undefined = the look decides. */
function iconStyleOf(v: unknown, id: string): IconSketch | null | undefined {
  if (v === undefined) return undefined;
  try {
    return normalizeIconSketch(v);
  } catch (e) {
    throw new Error(`node ${id} ${e instanceof Error ? e.message : e}`);
  }
}

/** start / end: a state machine's initial dot and final ring (small, no label inside). */
export type NodeShape = "rectangle" | "ellipse" | "diamond" | "start" | "end" | SvgShape;
/** Excalidraw's solid / dashed / dotted plus the extra dash styles (shared/dash.ts). */
export type LineStyle = StrokeStyleName;

export interface DiagramTable {
  rows: string[][];
  header?: boolean;
  columnWidths?: number[];
  style?: Record<string, unknown>;
}

export interface DiagramNode {
  id: string;
  label?: string;
  shape?: NodeShape;
  /** Stencil id or search text (e.g. "Amazon EC2"); the node becomes an icon with a caption. */
  icon?: string;
  /** A component of the drawing (name or id, item 19): the node becomes a linked instance of it, `label` its label, `data` its properties. */
  component?: string;
  /** A table (item 20): the node becomes a table of these rows (build_diagram `tables` make such nodes). */
  table?: DiagramTable;
  /** An entity (data model / class): its fields listed under the name, e.g. ["id PK", "user_id FK", "email"]. */
  fields?: string[];
  /** Recolor an SVG icon (hex). */
  iconColor?: string;
  /** Hand-drawn icon / drawn shape (null = original). Default: hand-drawn with look "sketch". */
  iconStyle?: IconSketch | null;
  zone?: string;
  /** Place in the diagram's grid: "row/column", or "row/*" across the whole row. Sets `zone` to that cell. */
  cell?: string;
  /** Stroke (and label) color, hex. */
  color?: string;
  /** Fill color, hex. */
  fill?: string;
  width?: number;
  height?: number;
  /** Custom properties (ip, hostname, ...), stored in the element's customData. */
  data?: Record<string, unknown>;
  link?: string;
  /** Category shown in the legend, e.g. "Server". */
  kind?: string;
  /** "primary": thicker border, bold label; "muted": grey and thin. */
  emphasis?: NodeEmphasis;
  /** Icon nodes (and person / server shapes): caption under the icon (default), or beside it on the right / left (icon + text rows, a name and host next to a load balancer). */
  labelPosition?: LabelPosition;
  /** Sit ON a zone's outline instead of inside it (an internet / NAT / VPN gateway on the VPC edge, a peering link on the boundary): the zone, the side and where along it (0-1, default 0.5). */
  mount?: NodeMount;
  /** C4 model element (look c4): person, system, container, component, database, external: sets the standard C4 colours and shape. */
  c4?: C4NodeKind;
  /** Label and subtitle colour inside the node (default: the stroke colour, darkened or lightened until readable on the fill). */
  textColor?: string;
  /** C4 technology ("Spring Boot", "PostgreSQL"): shown as a "[Spring Boot]" line above the subtitle (the description). */
  tech?: string;
  /** Second line under the label (an IP, a role), smaller and grey. */
  subtitle?: string;
  /** Shadow under the node (icon nodes: under the icon); null = none even with a diagram-wide shadow. */
  shadow?: Shadow | null;
  /** Shape nodes: gradient fill (shared/gradient.ts); overrides `fill`. */
  gradient?: Gradient | null;
  /** Shape nodes: fill pattern (solid default; hachure, cross-hatch, dots, dashed, zigzag, zigzag-line). */
  fillStyle?: FillStyleId;
  /** Shape nodes: hatch line width / spacing in px (shared/fillPattern.ts), apart from the border width. */
  fillPattern?: Partial<FillPattern>;
  /** Shape nodes: border style (solid default, dashed, dotted, or an extra dash style). */
  strokeStyle?: LineStyle;
  /** What the node is (entry, edge, compute, service, data, queue, storage, security, monitoring, external): the polished look colours it by role. Default: guessed from shape, kind, icon and label. */
  role?: NodeRole;
  /** Pinned (shared/pin.ts): auto_layout, tidy, align and snap leave it in place; a rebuild keeps it where it was. */
  pinned?: boolean;
  /** Data badges (shared/badges.ts): status dot, text pill, progress bar or glyph, from the node's data. */
  badges?: Badge[];
  /** Layer name or id (shared/layers.ts; created when missing). */
  layer?: string;
  /** Free-form tags (shared/layers.ts). */
  tags?: string[];
  /** Label font (a mydraw font name, see list_fonts) and size; default: the look's. */
  fontFamily?: string;
  fontSize?: number;
  /** Halo around the label's letters {color, width}. */
  textOutline?: TextOutline | null;
  /** Border width in px (overrides emphasis). */
  strokeWidth?: number;
  /** 0-100. */
  opacity?: number;
}

export interface DiagramZone {
  id: string;
  label?: string;
  parent?: string;
  /** Border and title color, hex. */
  color?: string;
  /** Fill color, hex (default: a light tint of `color`). */
  fill?: string;
  style?: LineStyle;
  /** Lock the zone so it isn't dragged by accident (default true). */
  locked?: boolean;
  /** What the zone is (vpc, az, subnet-public, ...): sets its colours and dash. Guessed from the label when absent. */
  kind?: ZoneKind;
  /** Small icon left of the title (stencil id or "Collection:query"): the AWS account / region / VPC group icons, a cloud's logo. */
  icon?: string;
  /** C4 boundary (look c4): system, container or enterprise: dashed grey box, label suffixed "[Software System]" / "[Container]". */
  c4?: C4ZoneKind;
  /** Set on the zones a grid adds (its outer zone, columns and cells): the grid's id. */
  grid?: string;
  /** Pinned (shared/pin.ts): the zone and its contents stay in place. */
  pinned?: boolean;
  /** Layer name or id (shared/layers.ts; created when missing). */
  layer?: string;
  /** Free-form tags (shared/layers.ts). */
  tags?: string[];
  /** Built folded to its title bar (shared/zoneFold.ts, item 23). */
  folded?: boolean;
  /** A swimlane pool (item 24): its lanes are the child zones of kind "lane", stacked as rows (horizontal) or columns. */
  pool?: PoolOrientation;
  /** Shadow under the zone (none by default). */
  shadow?: Shadow | null;
  /** Gradient fill (overrides the polished look's soft fade; null = flat). */
  gradient?: Gradient | null;
  /** Fill pattern (solid default). */
  fillStyle?: FillStyleId;
}

export interface DiagramEdge {
  id?: string;
  from: string;
  to: string;
  label?: string;
  color?: string;
  style?: LineStyle;
  width?: number;
  /** Arrowheads: "end" (default), "both", "none". */
  arrow?: "end" | "both" | "none";
  routing?: Routing;
  /** Category shown in the legend, e.g. "Replication"; edges of one kind share its style (DiagramSpec.kinds). */
  kind?: string;
  /** Step number of a flow (1, 2, ...): a numbered badge on the arrow; describe it in DiagramSpec.steps. */
  step?: number;
  /** "primary" (thick), "normal" (default) or "secondary" (thin, faded). */
  weight?: EdgeWeight;
  /** Arrowhead at the end / start (Excalidraw's: triangle, dot, diamond, crowfoot_many, ..., or none). */
  head?: Arrowhead;
  tail?: Arrowhead;
  /** Data models: "1-1", "1-n", "n-n", "0-n" (start-end) sets crow's-foot ends (type erd and any other). */
  cardinality?: string;
  /** Sequence diagrams: an answer to an earlier message (dashed, open head). */
  reply?: boolean;
  /** Sequence diagrams: a note under the message, held by a curly brace (the payload: fields, tokens, ids; several lines). */
  note?: string;
  /** Small labels beside the arrow's start / end (ports, interfaces, cardinality): item 25. */
  fromLabel?: string;
  toLabel?: string;
  /** Line jump where it crosses arrows drawn before it (item 26); null = none even with a diagram-wide jump. */
  jump?: Jump | null;
  /** Flow animation: dashes march toward the arrowhead (item 27); null = none even when its kind flows. */
  flow?: Flow | null;
  /** Shadow under the arrow (e.g. "glow" on a highlighted path). */
  shadow?: Shadow | null;
  /** Label font size (default: the look's). */
  labelSize?: number;
}

export interface DiagramView {
  name: string;
  /** Arrow kinds to keep (e.g. ["Traffic"]). */
  kinds?: string[];
  /** Arrow weights to keep (e.g. ["primary"] for the main path). */
  weights?: EdgeWeight[];
  /** Keep the numbered steps' arrows. */
  steps?: boolean;
  /** Node ids to keep besides the ends of kept arrows. */
  nodes?: string[];
}

export interface DiagramSpec {
  /**
   * What kind of diagram it is (shared/diagramTypes.ts): decides what the spec leaves open (layout,
   * routing, colours, legend, shapes). None = the architecture behaviour without presets.
   */
  type?: DiagramType;
  /** How nodes are coloured: role (architecture), branch, depth or mono (one accent). Default: the type's. */
  palette?: PaletteMode;
  /** Accent hue for depth / mono / branch palettes (a palette hue name: blue, teal, violet, ...). */
  accent?: string;
  /** Swimlanes (item 24): one pool of lanes; normalizeSpec turns it into zones (and node `lane` into `zone`). */
  lanes?: unknown;
  nodes: DiagramNode[];
  edges?: DiagramEdge[];
  zones?: DiagramZone[];
  /** Rows x columns of zones (tiers x availability zones), laid out as a grid; nodes join a cell with `cell`. */
  grid?: DiagramGrid;
  /** Which of the scored layouts to use: 0 (default) the best, n the n-th next distinct one (wraps). */
  layoutChoice?: number;
  /** Never try the other flow direction (build_diagram switches right <-> down when that is clearly cleaner). */
  keepDirection?: boolean;
  direction?: LayoutDirection;
  algorithm?: LayoutAlgorithm;
  /** Space between nodes, default 60. */
  spacing?: number;
  /** Default connector routing: "elbow" (default), "straight" or "curved". */
  routing?: Routing;
  /** Icon size (longest side), default 64. */
  iconSize?: number;
  /** Top-left corner. Default: right of the existing content. */
  x?: number;
  y?: number;
  /** Add a legend (true, or a title); false = none. Default: the polished look adds one when there are two or more roles or arrow kinds. */
  legend?: boolean | string;
  /** Icon rows in the legend: auto (default: only icons with a kind or no caption), all, none. */
  legendIcons?: "auto" | "all" | "none";
  /** Title text above the diagram. */
  title?: string;
  /** Caption position of every icon node that has none of its own (below, right, left). */
  labelPosition?: LabelPosition;
  /** A line under the title. */
  subtitle?: string;
  /** What each numbered step does (steps[0] = step 1), listed with its badge under the diagram. */
  steps?: string[];
  /** Node `data` keys shown as the node's subtitle (when it has none), e.g. ["instanceType", "ip"]. */
  showData?: string[];
  /** Where an imported diagram came from (import_infra): a re-import / "Refresh from source" reads it again. No secrets. */
  origin?: InfraOrigin;
  /** Every node's label through this template: `{label}` = the label, `%key%` = a data value shown live, e.g. "{label}\n%ip%". Applied once by normalizeSpec. */
  labelTemplate?: string;
  /** Extra pages: the same diagram again in a frame per view, with only the view's arrows (and their nodes) at full strength. */
  views?: DiagramView[];
  /** "polished" (default: colour by role, soft shadows), "professional" (plain, white nodes) or "sketch" (hand-drawn). */
  look?: LookName;
  /** Paper behind the diagram, part of the drawing and its exports: grid, dots, none. Default: the look's (whiteboard = grid). */
  paper?: PaperKind;
  /** Sequence diagrams: participants as a head and a dashed lifeline (default), or as tall columns the messages run between (service-to-service data flows). */
  lifelines?: "line" | "column";
  /** Default shadow for every node (a node's own `shadow` wins). */
  shadow?: Shadow | null;
  /** Default line jump for every arrow (an edge's own `jump` wins): "arc", "gap" or {style, size}. */
  jump?: Jump | null;
  /** Style per edge kind, so every arrow of a kind looks the same; kinds without one get a colour of their own. */
  kinds?: Record<string, KindStyle>;
  /** Fonts per text role (title, subtitle, heading = zone titles, body = node labels, caption, mono = node subtitles, edge) and a size `scale`. */
  typography?: Typography;
  /** Title colour (default: the look's). */
  titleColor?: string;
  /** Hairline under the title block (default: the look's; polished draws one). */
  titleRule?: boolean;
  /** Nodes without an icon or shape whose label is exactly an icon's name ("Amazon S3", "Redis") get that icon (default true). */
  autoIcons?: boolean;
  /** Mark the main path's arrows primary and management/monitoring arrows secondary when no edge or kind sets a weight (default true). */
  autoEmphasis?: boolean;
}

export const DIRECTIONS: readonly LayoutDirection[] = ["right", "down", "left", "up"];
export const ALGORITHMS: readonly LayoutAlgorithm[] = ["layered", "tree", "radial", "force", "grid", "circle", "orgchart", "mindmap", "timeline"];
export const ROUTINGS: readonly Routing[] = ["elbow", "straight", "curved"];
const SHAPES: readonly NodeShape[] = ["rectangle", "ellipse", "diamond", "start", "end", ...SVG_SHAPES];
const STYLES: readonly LineStyle[] = STROKE_STYLE_NAMES;

/** Zone colors used in turn when a zone has none: [border, fill]. */
export const ZONE_PALETTE: readonly [string, string][] = [
  ["#1971c2", "#e7f5ff"],
  ["#2f9e44", "#ebfbee"],
  ["#e8590c", "#fff4e6"],
  ["#9c36b5", "#f8f0fc"],
  ["#0c8599", "#e3fafc"],
  ["#c2255c", "#fff0f6"],
];

/** Light tint of a color (mixed with white). */
export function tint(hex: string, amount = 0.9): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount);
}

type Loose = Record<string, unknown>;

export const MOUNT_SIDES = ["top", "bottom", "left", "right"] as const;
export interface NodeMount {
  zone: string;
  side: (typeof MOUNT_SIDES)[number];
  /** Where along the side, 0 = start (left / top) to 1 = end; default 0.5. */
  at?: number;
}

function mountIn(v: unknown, what: string): NodeMount | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error(`${what} must be {zone, side: top|bottom|left|right, at?}`);
  const o = v as Loose;
  if (typeof o.zone !== "string" || !o.zone) throw new Error(`${what} needs a zone id`);
  const side = oneOf(o.side ?? "top", MOUNT_SIDES, `${what} side`)!;
  const at = o.at === undefined ? undefined : typeof o.at === "number" && Number.isFinite(o.at) ? Math.min(1, Math.max(0, o.at)) : (() => { throw new Error(`${what} at must be a number 0-1`); })();
  return { zone: o.zone, side, ...(at !== undefined ? { at } : {}) };
}

/** A drill-down link: an http(s) address or a path to a .excalidraw drawing (see shared/links.ts). */
function link(v: unknown, what: string): string | undefined {
  const s = str(v, what);
  const bad = s ? linkProblem(s) : null;
  if (bad) throw new Error(`${what}: ${bad}`);
  return s;
}

function str(v: unknown, what: string, required = false): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (required) throw new Error(`${what} is required`);
    return undefined;
  }
  if (typeof v !== "string" && typeof v !== "number") throw new Error(`${what} must be a string`);
  return String(v);
}

function color(v: unknown, what: string): string | undefined {
  const s = str(v, what);
  if (s === undefined) return undefined;
  const h = resolveColor(s);
  if (!h) throw new Error(`${what} must be a hex color like #1971c2 or a palette name like blue-600, aws.orange`);
  return h;
}

function oneOf<T extends string>(v: unknown, list: readonly T[], what: string): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (!list.includes(v as T)) throw new Error(`${what} must be one of ${list.join(", ")}`);
  return v as T;
}

/** Gradient input; from/to may be color names. */
function gradientIn(v: unknown, what: string): Gradient | null | undefined {
  try {
    if (v && typeof v === "object") {
      const o = { ...(v as Record<string, unknown>) };
      for (const k of ["from", "to"] as const) if (o[k] !== undefined) o[k] = requireColor(o[k], `${k}`);
      v = o;
    }
    return resolveGradientInput(v);
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Hatch pattern input {weight?, gap?} (px); kept partial, the builder fills in the shape's own. */
function patternIn(v: unknown, what: string): Partial<FillPattern> | undefined {
  if (v === undefined || v === null) return undefined;
  try {
    const p = resolvePatternInput(v, defaultPattern(2))!;
    const o = v as Record<string, unknown>;
    return { ...(o.weight !== undefined ? { weight: p.weight } : {}), ...(o.gap !== undefined ? { gap: p.gap } : {}) };
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function fillIn(v: unknown, what: string): FillStyleId {
  try {
    return requireFillStyle(v);
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function flowIn(v: unknown, what: string): Flow | null | undefined {
  if (v === undefined) return undefined;
  try {
    return resolveFlowInput(v);
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function jumpIn(v: unknown, what: string): Jump | null | undefined {
  // "auto" = no jump of its own: the drawing's "line jumps at every crossing" setting decides.
  if (v === undefined || v === "auto" || v === "default") return undefined;
  try {
    return resolveJumpInput(v);
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function shadowIn(v: unknown, what: string): Shadow | null | undefined {
  try {
    return resolveShadowInput(v);
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function num(v: unknown, what: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} must be a number`);
  return v;
}

/** true or nothing (false is the default, so it is not stored). */
function flag(v: unknown, what: string): true | undefined {
  if (v === undefined || v === null || v === false) return undefined;
  if (v !== true) throw new Error(`${what} must be true or false`);
  return true;
}

function arr(v: unknown, what: string): Loose[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every((x) => x && typeof x === "object" && !Array.isArray(x))) throw new Error(`${what} must be an array of objects`);
  return v as Loose[];
}

/** Validate an agent-supplied diagram and fill in edge ids. Throws with a readable message. */
export interface InfraOrigin {
  source: string;
  path?: string;
  url?: string;
  context?: string;
  /** The server's self-signed certificate was accepted for this import (not a secret). */
  insecure?: boolean;
  filters?: Record<string, string | boolean | string[]>;
}

function originOf(raw: unknown): InfraOrigin | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Loose;
  if (typeof r.source !== "string") return null;
  const out: InfraOrigin = { source: r.source.slice(0, 40) };
  for (const k of ["path", "url", "context"] as const) if (typeof r[k] === "string") out[k] = (r[k] as string).slice(0, 2000);
  if (r.insecure === true) out.insecure = true;
  if (r.filters && typeof r.filters === "object") {
    const f: Record<string, string | boolean | string[]> = {};
    for (const [k, v] of Object.entries(r.filters as Loose)) if (typeof v === "string" || typeof v === "boolean" || (Array.isArray(v) && v.every((x) => typeof x === "string"))) f[k] = v as never;
    out.filters = f;
  }
  return out;
}

function tableIn(v: unknown, id: string): DiagramTable | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error(`node ${id} table must be an object`);
  const t = v as Record<string, unknown>;
  if (!Array.isArray(t.rows) || !t.rows.length || !t.rows.every(Array.isArray)) throw new Error(`table ${id}: rows must be a non-empty array of rows (arrays of cell texts)`);
  const rows = (t.rows as unknown[][]).map((r) => r.map((c) => (c === null || c === undefined ? "" : String(c))));
  const widths = Array.isArray(t.columnWidths) ? t.columnWidths.filter((w): w is number => typeof w === "number" && Number.isFinite(w) && w > 0) : undefined;
  return {
    rows,
    ...(typeof t.header === "boolean" ? { header: t.header } : {}),
    ...(widths?.length ? { columnWidths: widths } : {}),
    ...(t.style && typeof t.style === "object" && !Array.isArray(t.style) ? { style: t.style as Record<string, unknown> } : {}),
  };
}

/** `layer` (a name or id) and `tags` of a node or zone (item 22). */
function layerTags(r: Record<string, unknown>, what: string): { layer?: string; tags?: string[] } {
  const out: { layer?: string; tags?: string[] } = {};
  if (r.layer !== undefined && r.layer !== null) {
    if (typeof r.layer !== "string" || !r.layer.trim()) throw new Error(`${what} layer must be a layer name`);
    out.layer = r.layer.trim();
  }
  if (r.tags !== undefined && r.tags !== null) {
    const t = normalizeTags(r.tags);
    if (t.length) out.tags = t;
  }
  return out;
}

/**
 * Swimlanes (item 24): `lanes: {id?, title?, orientation?, parent?, lanes: [{id, label} | "name"]}`
 * becomes a pool zone (`pool: orientation`) with a child zone of kind "lane" per lane, and node `lane`
 * becomes its `zone`. Done once: a spec that already has the pool zone is left as it is.
 */
function lanesToZones(r: Loose): { zones: Loose[]; nodes: Loose[] } {
  let zones = arr(r.zones, "zones");
  const nodes = arr(r.nodes, "nodes").map((n) => (n.lane !== undefined && n.zone === undefined ? { ...n, zone: n.lane } : n)).map(({ lane: _lane, ...n }) => n as Loose);
  if (r.lanes === undefined || r.lanes === null) return { zones, nodes };
  if (typeof r.lanes !== "object" || Array.isArray(r.lanes)) throw new Error("lanes must be an object: {title?, orientation?, lanes: [{id, label}]}");
  const L = r.lanes as Loose;
  const poolId = str(L.id, "lanes.id") ?? "pool";
  const orientation = oneOf(L.orientation, POOL_ORIENTATIONS, "lanes.orientation") ?? "horizontal";
  if (!Array.isArray(L.lanes) || !L.lanes.length) throw new Error("lanes.lanes must list the lanes: [{id, label}] or names");
  const list = (L.lanes as unknown[]).map((x, i) => {
    if (typeof x === "string") return { id: x.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `lane${i + 1}`, label: x };
    if (!x || typeof x !== "object") throw new Error(`lanes.lanes[${i}] must be {id, label} or a name`);
    const o = x as Loose;
    const id = str(o.id, `lanes.lanes[${i}].id`, true)!;
    return { id, label: str(o.label ?? o.name, `lane ${id} label`) ?? id };
  });
  if (!zones.some((z) => z.id === poolId)) {
    zones = [
      ...zones,
      { id: poolId, label: str(L.title ?? L.label, "lanes.title") ?? "", kind: "pool", pool: orientation, ...(L.parent !== undefined ? { parent: L.parent } : {}) },
      ...list.map((l) => ({ id: l.id, label: l.label, kind: "lane", parent: poolId })),
    ];
  }
  return { zones, nodes };
}

export function normalizeSpec(raw: unknown): DiagramSpec {
  if (!raw || typeof raw !== "object") throw new Error("diagram must be an object with nodes");
  const r = raw as Loose;
  const ids = new Set<string>();
  const claim = (id: string, what: string) => {
    if (ids.has(id)) throw new Error(`${what}: id "${id}" is used twice`);
    ids.add(id);
  };

  // Zones a grid added in an earlier pass are made again from the grid (normalizing twice is fine).
  const { zones: rawZones, nodes: rawNodes } = lanesToZones(r);
  const zones: DiagramZone[] = rawZones.filter((z) => !(r.grid && typeof z.grid === "string")).map((z, i) => {
    const id = str(z.id, `zones[${i}].id`, true)!;
    claim(id, "zones");
    return {
      id,
      label: str(z.label ?? z.name, `zone ${id} label`),
      parent: str(z.parent, `zone ${id} parent`),
      color: color(z.color, `zone ${id} color`),
      fill: color(z.fill, `zone ${id} fill`),
      style: oneOf(z.style, STYLES, `zone ${id} style`),
      locked: z.locked === undefined ? undefined : z.locked !== false,
      kind: oneOf(z.kind, ZONE_KINDS, `zone ${id} kind`),
      icon: str(z.icon, `zone ${id} icon`),
      c4: oneOf(z.c4, C4_ZONE_KINDS, `zone ${id} c4`),
      pinned: flag(z.pinned, `zone ${id} pinned`),
      folded: flag(z.folded, `zone ${id} folded`),
      pool: oneOf(z.pool, POOL_ORIENTATIONS, `zone ${id} pool`),
      shadow: shadowIn(z.shadow, `zone ${id} shadow`),
      gradient: gradientIn(z.gradient, `zone ${id} gradient`),
      fillStyle: z.fillStyle === undefined || z.fillStyle === null ? undefined : fillIn(z.fillStyle, `zone ${id} fillStyle`),
      ...layerTags(z, `zone ${id}`),
    };
  });
  // Tables (item 20) are nodes laid out as boxes of their size, then built as tables.
  const tableNodes = arr(r.tables, "tables").map((t) => {
    const { rows, header, columnWidths, style, ...rest } = t;
    return { ...rest, table: { rows, header, columnWidths, style } } as Loose;
  });
  const nodes: DiagramNode[] = [...rawNodes, ...tableNodes].map((n, i) => {
    const id = str(n.id, `nodes[${i}].id`, true)!;
    claim(id, "nodes");
    const data = n.data && typeof n.data === "object" && !Array.isArray(n.data) ? (n.data as Loose) : undefined;
    return {
      id,
      label: str(n.label ?? n.text, `node ${id} label`),
      shape: oneOf(n.shape, SHAPES, `node ${id} shape`),
      icon: str(n.icon ?? n.stencil, `node ${id} icon`),
      component: str(n.component, `node ${id} component`),
      table: tableIn(n.table, id),
      fields: fieldsIn(n.fields, id),
      iconColor: color(n.iconColor, `node ${id} iconColor`),
      iconStyle: iconStyleOf(n.iconStyle, id),
      zone: str(n.zone, `node ${id} zone`),
      cell: str(n.cell, `node ${id} cell`),
      color: color(n.color, `node ${id} color`),
      fill: color(n.fill, `node ${id} fill`),
      width: num(n.width, `node ${id} width`),
      height: num(n.height, `node ${id} height`),
      data,
      link: link(n.link, `node ${id} link`),
      kind: str(n.kind, `node ${id} kind`),
      emphasis: oneOf(n.emphasis, NODE_EMPHASES, `node ${id} emphasis`),
      subtitle: str(n.subtitle, `node ${id} subtitle`),
      labelPosition: oneOf(n.labelPosition ?? r.labelPosition, LABEL_POSITIONS, `node ${id} labelPosition`),
      mount: mountIn(n.mount, `node ${id} mount`),
      c4: oneOf(n.c4, C4_NODE_KINDS, `node ${id} c4`),
      tech: str(n.tech, `node ${id} tech`),
      textColor: str(n.textColor, `node ${id} textColor`),
      shadow: shadowIn(n.shadow, `node ${id} shadow`),
      gradient: gradientIn(n.gradient, `node ${id} gradient`),
      fillStyle: n.fillStyle === undefined || n.fillStyle === null ? undefined : fillIn(n.fillStyle, `node ${id} fillStyle`),
      fillPattern: patternIn(n.fillPattern, `node ${id} fillPattern`),
      strokeStyle: oneOf(n.strokeStyle, STYLES, `node ${id} strokeStyle`),
      role: oneOf(n.role, NODE_ROLES, `node ${id} role`),
      pinned: flag(n.pinned, `node ${id} pinned`),
      fontFamily: str(n.fontFamily, `node ${id} fontFamily`),
      fontSize: range(n.fontSize, 8, 96, `node ${id} fontSize`),
      textOutline: outlineIn(n.textOutline, `node ${id} textOutline`),
      strokeWidth: range(n.strokeWidth, 0.5, 12, `node ${id} strokeWidth`),
      opacity: range(n.opacity, 5, 100, `node ${id} opacity`),
      ...layerTags(n, `node ${id}`),
      ...((): { badges?: Badge[] } => {
        const b = normalizeBadges(n.badges ?? r.badges);
        return b.length ? { badges: b } : {};
      })(),
    };
  });
  if (!nodes.length && !zones.length) throw new Error("diagram needs at least one node");
  // The grid's zones (columns and cells) first, so arrows may end at a tier or a cell.
  const grid = gridOf(r.grid, zones, claim);
  let auto = 1;
  const rawEdges = arr(r.edges, "edges");
  // Explicit edge ids first, so generated ones (e1, e2, ...) never clash with them.
  const explicit = new Set(rawEdges.map((e) => e.id).filter((id) => id !== undefined && id !== null && id !== "").map(String));
  const edges: DiagramEdge[] = rawEdges.map((e, i) => {
    const from = str(e.from ?? e.source, `edges[${i}].from`, true)!;
    const to = str(e.to ?? e.target, `edges[${i}].to`, true)!;
    const gridHint = grid ? ` (grid zones: columns ${grid.columns.map((c) => gridZoneIds(grid).column(c.id)).join(", ")}; cells like ${gridZoneIds(grid).cell(grid.rows[0].id, grid.columns[0].id)}; rows have no zone of their own)` : "";
    if (!ids.has(from)) throw new Error(`edges[${i}]: no node or zone "${from}"${gridHint}`);
    if (!ids.has(to)) throw new Error(`edges[${i}]: no node or zone "${to}"${gridHint}`);
    let id = str(e.id, `edges[${i}].id`);
    if (!id) {
      do id = `e${auto++}`;
      while (ids.has(id) || explicit.has(id));
    }
    claim(id, "edges");
    return {
      id,
      from,
      to,
      label: str(e.label, `edge ${id} label`),
      color: color(e.color, `edge ${id} color`),
      style: oneOf(e.style, STYLES, `edge ${id} style`),
      width: num(e.width, `edge ${id} width`),
      arrow: oneOf(e.arrow, ["end", "both", "none"] as const, `edge ${id} arrow`),
      routing: oneOf(e.routing, ROUTINGS, `edge ${id} routing`),
      kind: str(e.kind, `edge ${id} kind`),
      step: stepOf(e.step, `edge ${id} step`),
      weight: oneOf(e.weight, EDGE_WEIGHTS, `edge ${id} weight`),
      head: oneOf(e.head, ARROWHEADS, `edge ${id} head`),
      tail: oneOf(e.tail, ARROWHEADS, `edge ${id} tail`),
      cardinality: cardinalityIn(e.cardinality, `edge ${id} cardinality`),
      reply: e.reply === true ? true : undefined,
      note: str(e.note, `edge ${e.id ?? `${e.from}->${e.to}`} note`),
      fromLabel: str(e.fromLabel ?? e.startLabel, `edge ${id} fromLabel`),
      toLabel: str(e.toLabel ?? e.endLabel, `edge ${id} toLabel`),
      jump: jumpIn(e.jump, `edge ${id} jump`),
      flow: flowIn(e.flow, `edge ${id} flow`),
      shadow: shadowIn(e.shadow, `edge ${id} shadow`),
      labelSize: range(e.labelSize, 8, 48, `edge ${id} labelSize`),
    };
  });
  if (grid) {
    zones.push(...gridZones(grid, { nodes, edges }));
    const zid = gridZoneIds(grid);
    for (const n of nodes) {
      if (!n.cell) continue;
      const { row, col } = parseCell(n.cell, grid);
      // A cell; across a column: that column's band; across a row: between the columns (grid or parent).
      const zone = row && col ? zid.cell(row, col) : col ? zid.column(col) : (zid.outer ?? grid.parent);
      if (n.zone && n.zone !== zone) throw new Error(`node "${n.id}": give either zone or cell, not both`);
      n.cell = `${row ?? "*"}/${col ?? "*"}`;
      n.zone = zone;
    }
  } else {
    const stray = nodes.find((n) => n.cell);
    if (stray) throw new Error(`node "${stray.id}" has a cell but the diagram has no grid`);
  }
  const showData = r.showData === undefined ? undefined : Array.isArray(r.showData) && r.showData.every((k) => typeof k === "string") ? (r.showData as string[]) : (() => { throw new Error("showData must be an array of data keys"); })();
  if (showData?.length) {
    for (const n of nodes) {
      if (n.subtitle || !n.data) continue;
      const parts = showData.map((k) => n.data![k]).filter((v) => v !== undefined && v !== null && v !== "").map(String);
      if (parts.length) n.subtitle = parts.join(" · ");
    }
  }
  if (r.labelTemplate !== undefined) {
    if (typeof r.labelTemplate !== "string") throw new Error("labelTemplate must be a string");
    for (const n of nodes) n.label = fillLabelTemplate(r.labelTemplate, n.label ?? n.id);
  }
  const views = viewsOf(r.views, new Set(nodes.map((n) => n.id)));
  const zoneIds = new Set(zones.map((z) => z.id));
  for (const n of nodes) {
    if (!n.mount) continue;
    if (!zoneIds.has(n.mount.zone)) throw new Error(`node "${n.id}": mount zone "${n.mount.zone}" does not exist`);
    // Laid out with the zone it sits on (so it lands near what it connects), then moved onto the outline.
    if (!n.zone) n.zone = n.mount.zone;
  }
  for (const n of nodes) if (n.zone && !zoneIds.has(n.zone)) throw new Error(`node "${n.id}": no zone "${n.zone}"`);
  for (const z of zones) if (z.parent && !zoneIds.has(z.parent)) throw new Error(`zone "${z.id}": no parent zone "${z.parent}"`);

  return {
    ...(r.type !== undefined && r.type !== null ? { type: oneOf(r.type, DIAGRAM_TYPES, "type") } : {}),
    ...(r.palette !== undefined && r.palette !== null ? { palette: oneOf(r.palette, PALETTE_MODES, "palette") } : {}),
    ...(r.accent !== undefined && r.accent !== null ? { accent: hueIn(r.accent) } : {}),
    nodes,
    edges,
    zones,
    ...(originOf(r.origin) ? { origin: originOf(r.origin)! } : {}),
    ...(grid ? { grid } : {}),
    ...(views ? { views } : {}),
    direction: oneOf(r.direction, DIRECTIONS, "direction"),
    ...(r.keepDirection === true ? { keepDirection: true } : {}),
    ...(typeof r.layoutChoice === "number" && Number.isInteger(r.layoutChoice) && r.layoutChoice > 0 ? { layoutChoice: Math.min(r.layoutChoice, 99) } : {}),
    algorithm: oneOf(r.algorithm, ALGORITHMS, "algorithm"),
    spacing: num(r.spacing, "spacing"),
    routing: oneOf(r.routing, ROUTINGS, "routing"),
    iconSize: num(r.iconSize, "iconSize"),
    x: num(r.x, "x"),
    y: num(r.y, "y"),
    legend: typeof r.legend === "string" ? r.legend : r.legend === true ? true : r.legend === false ? false : undefined,
    legendIcons: oneOf(r.legendIcons, ["auto", "all", "none"] as const, "legendIcons"),
    title: str(r.title, "title"),
    subtitle: str(r.subtitle, "subtitle"),
    labelPosition: oneOf(r.labelPosition, LABEL_POSITIONS, "labelPosition"),
    steps: stepsOf(r.steps),
    look: oneOf(r.look, LOOKS_LIST, "look"),
    shadow: shadowIn(r.shadow, "shadow"),
    jump: jumpIn(r.jump, "jump"),
    kinds: kindsOf(r.kinds),
    typography: typographyOf(r.typography),
    titleColor: color(r.titleColor, "titleColor"),
    autoIcons: r.autoIcons === false ? false : undefined,
    autoEmphasis: r.autoEmphasis === false ? false : undefined,
    paper: oneOf(r.paper, PAPER_KINDS, "paper"),
    lifelines: oneOf(r.lifelines, ["line", "column"] as const, "lifelines"),
    titleRule: typeof r.titleRule === "boolean" ? r.titleRule : r.titleRule === undefined || r.titleRule === null ? undefined : (() => { throw new Error("titleRule must be true or false"); })(),
  };
}

/** An entity's field list: strings (or {name, type, key}) -> "name type KEY" lines. */
function fieldsIn(v: unknown, id: string): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new Error(`node ${id} fields must be an array of strings like "id PK"`);
  return v.map((f, i) => {
    if (typeof f === "string" || typeof f === "number") return String(f);
    if (f && typeof f === "object" && typeof (f as Loose).name === "string") {
      const o = f as Loose;
      return [o.name, o.type, o.key].filter((x) => typeof x === "string" && x).join(" ");
    }
    throw new Error(`node ${id} fields[${i}] must be a string like "id PK" or {name, type, key}`);
  });
}

function cardinalityIn(v: unknown, what: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !cardinalityHeads(v)) throw new Error(`${what} must be like "1-1", "1-n", "n-n" or "0-n"`);
  return v;
}

/** An accent hue: a palette hue name (blue, teal, violet, ...). */
function hueIn(v: unknown): string {
  if (typeof v !== "string" || !resolveColor(`${v}-500`) || /^#/.test(v)) throw new Error("accent must be a palette hue name: blue, sky, cyan, teal, emerald, green, lime, amber, orange, tangerine, red, rose, pink, fuchsia, purple, violet, indigo, brown, slate, gray");
  return v;
}

/** A number within [lo, hi] (or nothing). */
function range(v: unknown, lo: number, hi: number, what: string): number | undefined {
  const n = num(v, what);
  if (n === undefined) return undefined;
  if (n < lo || n > hi) throw new Error(`${what} must be from ${lo} to ${hi}`);
  return n;
}

/** {color, width} text outline; colour names allowed. null = none. */
function outlineIn(v: unknown, what: string): TextOutline | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === false) return null;
  if (typeof v !== "object") throw new Error(`${what} must be {color, width}`);
  const o = v as Loose;
  const out = normalizeOutline({ ...o, color: requireColor(o.color, `${what}.color`) });
  if (!out) throw new Error(`${what} must be {color, width}`);
  return out;
}

/** Untrusted `typography` -> font names per text role and a scale. */
function typographyOf(v: unknown): Typography | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error(`typography must be an object: { ${TYPE_ROLES.join(", ")}, scale }`);
  const o = v as Loose;
  const out: Typography = {};
  for (const [k, x] of Object.entries(o)) {
    if (k === "scale") {
      out.scale = range(x, 0.75, 1.5, "typography.scale");
      continue;
    }
    if (!(TYPE_ROLES as readonly string[]).includes(k)) throw new Error(`typography.${k}: not a text role (${TYPE_ROLES.join(", ")}, scale)`);
    const name = str(x, `typography.${k}`);
    if (name) out[k as keyof Typography] = name as never;
  }
  return out;
}

function viewsOf(v: unknown, nodeIds: ReadonlySet<string>): DiagramView[] | undefined {
  if (v === undefined || v === null) return undefined;
  return arr(v, "views").map((x, i) => {
    const strs = (a: unknown, what: string) => (a === undefined ? undefined : Array.isArray(a) && a.every((s) => typeof s === "string") ? (a as string[]) : (() => { throw new Error(`views[${i}].${what} must be an array of strings`); })());
    const nodes = strs(x.nodes, "nodes");
    for (const n of nodes ?? []) if (!nodeIds.has(n)) throw new Error(`views[${i}]: no node "${n}"`);
    const weights = strs(x.weights, "weights");
    for (const w of weights ?? []) if (!(EDGE_WEIGHTS as readonly string[]).includes(w)) throw new Error(`views[${i}].weights: ${w} is not one of ${EDGE_WEIGHTS.join(", ")}`);
    return { name: str(x.name, `views[${i}].name`, true)!, kinds: strs(x.kinds, "kinds"), weights: weights as EdgeWeight[] | undefined, steps: x.steps === true ? true : undefined, nodes };
  });
}

function stepsOf(v: unknown): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || !v.every((t) => typeof t === "string")) throw new Error("steps must be an array of strings (steps[0] describes step 1)");
  return v.map((t) => t.trim());
}

function stepOf(v: unknown, what: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 99) throw new Error(`${what} must be a whole number from 1 to 99`);
  return v;
}

/** Untrusted `grid` -> a validated grid; its ids (and the zone ids it adds) are claimed. */
function gridOf(v: unknown, zones: readonly DiagramZone[], claim: (id: string, what: string) => void): DiagramGrid | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error("grid must be an object {id, rows, columns}");
  const g = v as Loose;
  const id = str(g.id ?? "grid", "grid id", true)!;
  const bands = (list: unknown, what: string): GridBand[] => {
    if (!Array.isArray(list) || !list.length) throw new Error(`grid ${what} must be a non-empty array of {id, label, kind}`);
    const seen = new Set<string>();
    return list.map((b, i) => {
      const o = (typeof b === "string" ? { id: b, label: b } : b) as Loose;
      const bid = str(o.id, `grid ${what}[${i}].id`, true)!;
      if (bid.includes("/") || bid === "*") throw new Error(`grid ${what} id "${bid}" may not contain "/" or be "*"`);
      if (seen.has(bid)) throw new Error(`grid ${what} id "${bid}" is used twice`);
      seen.add(bid);
      return { id: bid, label: str(o.label ?? o.name, `grid ${what} ${bid} label`), kind: oneOf(o.kind, ZONE_KINDS, `grid ${what} ${bid} kind`) };
    });
  };
  const grid: DiagramGrid = {
    id,
    label: str(g.label, "grid label"),
    parent: str(g.parent, "grid parent"),
    rows: bands(g.rows, "rows"),
    columns: bands(g.columns, "columns"),
    ...(g.fixed === true ? { fixed: true } : {}),
  };
  if (grid.parent && !zones.some((z) => z.id === grid.parent)) throw new Error(`grid: no parent zone "${grid.parent}"`);
  if (g.cells && typeof g.cells === "object" && !Array.isArray(g.cells)) {
    grid.cells = {};
    for (const [k, label] of Object.entries(g.cells as Loose)) {
      const { row, col } = parseCell(k, grid);
      if (!col || !row) throw new Error(`grid cells: "${k}" must name one row and one column`);
      grid.cells[`${row}/${col}`] = str(label, `grid cell ${k}`) ?? "";
    }
  }
  for (const z of gridZones(grid)) claim(z.id, "zones");
  return grid;
}

/**
 * The zones a grid adds: an outer zone when it has a label, a band per column, a box per cell.
 * With the diagram's nodes, a column holding only nodes across all its rows (an ALB at "*\/public")
 * gets no empty cells (they only left empty boxes and space), unless a cell has its own label or an
 * arrow ends at it.
 */
export function gridZones(g: DiagramGrid, use?: { nodes: readonly { cell?: string }[]; edges: readonly { from: string; to: string }[] }): DiagramZone[] {
  const zid = gridZoneIds(g);
  const out: DiagramZone[] = [];
  if (zid.outer) out.push({ id: zid.outer, label: g.label, parent: g.parent, grid: g.id });
  for (const c of g.columns) out.push({ id: zid.column(c.id), label: c.label, parent: zid.outer ?? g.parent, kind: c.kind ?? "az", grid: g.id });
  const cellsOf = (c: string) => (use?.nodes ?? []).map((n) => n.cell?.split("/")).filter((p): p is string[] => !!p && p[1] === c);
  const bare = (c: string) => !!use && cellsOf(c).length > 0 && cellsOf(c).every((p) => p[0] === "*");
  for (const c of g.columns) {
    for (const r of g.rows) {
      const id = zid.cell(r.id, c.id);
      if (bare(c.id) && !g.cells?.[`${r.id}/${c.id}`] && !use!.edges.some((e) => e.from === id || e.to === id)) continue;
      const label = g.cells?.[`${r.id}/${c.id}`] || r.label;
      out.push({ id, label, parent: zid.column(c.id), kind: r.kind ?? inferZoneKind(r.label) ?? "tier", grid: g.id });
    }
  }
  return out;
}

/** Untrusted `kinds` -> validated kind styles. */
function kindsOf(v: unknown): Record<string, KindStyle> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error("kinds must be an object: { \"Traffic\": { color, style, weight, head } }");
  const out: Record<string, KindStyle> = {};
  for (const [k, raw] of Object.entries(v as Loose)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`kinds.${k} must be an object`);
    const s = raw as Loose;
    out[k] = {
      color: color(s.color, `kinds.${k}.color`),
      style: oneOf(s.style, STYLES, `kinds.${k}.style`),
      weight: oneOf(s.weight, EDGE_WEIGHTS, `kinds.${k}.weight`),
      head: oneOf(s.head, ARROWHEADS, `kinds.${k}.head`),
      tail: oneOf(s.tail, ARROWHEADS, `kinds.${k}.tail`),
      flow: flowIn(s.flow, `kinds.${k}.flow`),
    };
  }
  return out;
}

/** Depth of each zone (0 = top level). */
export function zoneDepths(zones: readonly DiagramZone[]): Map<string, number> {
  const byId = new Map(zones.map((z) => [z.id, z]));
  const depth = new Map<string, number>();
  const get = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!;
    const p = byId.get(id)?.parent;
    const d = p ? get(p) + 1 : 0;
    depth.set(id, d);
    return d;
  };
  for (const z of zones) get(z.id);
  return depth;
}

export interface ZoneLook {
  stroke: string;
  fill: string;
  style: LineStyle;
  /** The kind that decided the look (given or guessed from the label), if any. */
  kind?: ZoneKind;
}

/**
 * Border, fill and dash for each zone. A colour given on the zone wins (fill = its tint); else
 * the zone's kind, given or guessed from its label (VPC, AZ, public subnet, ...: shared/zoneKinds.ts);
 * else a neutral slate by depth. Zones no longer take palette colours in turn: a rainbow of zones
 * says nothing about them.
 */
/** Pale fills and soft borders a "pastel" zone palette (look whiteboard) gives zones in turn. */
/** Look dark: zone fills by depth and the neon outlines of top-level zones. */
export const DARK_ZONE_FILLS = ["#111a2e", "#16223b", "#1c2a47", "#223352"] as const;
export const DARK_ZONE_STROKES = ["#22d3ee", "#a78bfa", "#34d399", "#f472b6", "#fbbf24", "#60a5fa"] as const;

export const PASTEL_ZONES: readonly { fill: string; stroke: string }[] = [
  { fill: "#fff9db", stroke: "#ffe066" },
  { fill: "#ebfbee", stroke: "#b2f2bb" },
  { fill: "#f3f0ff", stroke: "#d0bfff" },
  { fill: "#fff4e6", stroke: "#ffd8a8" },
  { fill: "#e3fafc", stroke: "#99e9f2" },
  { fill: "#fff0f6", stroke: "#fcc2d7" },
  { fill: "#e7f5ff", stroke: "#a5d8ff" },
  { fill: "#f8f9fa", stroke: "#ced4da" },
];

/**
 * Colours of every zone: its own colour, else its kind's (given or guessed from the label), else a
 * neutral grey by depth. palette "pastel": a zone without a given kind or colour gets the next pale hue
 * (kinds guessed from labels are not used: an engineer's working diagram colours groups, not tiers).
 */
export function zoneColors(zones: readonly DiagramZone[], palette: "kind" | "pastel" | "dark" = "kind"): Map<string, ZoneLook> {
  const out = new Map<string, ZoneLook>();
  const depths = zoneDepths(zones);
  let pastel = 0;
  let neon = 0;
  for (const z of zones) {
    const given0 = z.color && z.color !== "transparent" ? z.color : undefined;
    // Dark: deep navy panels getting lighter with depth, each top-level zone its own neon outline.
    if (palette === "dark") {
      const depth = depths.get(z.id) ?? 0;
      const kind = z.kind ?? inferZoneKind(z.label);
      const stroke = given0 ?? DARK_ZONE_STROKES[(depth === 0 ? neon++ : Math.max(0, neon - 1)) % DARK_ZONE_STROKES.length];
      out.set(z.id, { stroke, fill: z.fill ?? DARK_ZONE_FILLS[Math.min(depth, DARK_ZONE_FILLS.length - 1)], style: z.style ?? (kind ? ZONE_KIND_STYLES[kind].style : "solid"), ...(kind ? { kind } : {}) });
      continue;
    }
    if (palette === "pastel" && !z.kind && !given0 && !(z as unknown as Loose).grid) {
      const p = PASTEL_ZONES[pastel++ % PASTEL_ZONES.length];
      out.set(z.id, { stroke: p.stroke, fill: z.fill ?? p.fill, style: z.style ?? "solid" });
      continue;
    }
    const kind = z.kind ?? inferZoneKind(z.label);
    const base = kind ? ZONE_KIND_STYLES[kind] : neutralZoneStyle(depths.get(z.id) ?? 0);
    const given = z.color && z.color !== "transparent" ? z.color : undefined;
    out.set(z.id, {
      stroke: given ?? base.stroke,
      fill: z.fill ?? (given ? tint(given) : base.fill),
      style: z.style ?? base.style,
      ...(kind ? { kind } : {}),
    });
  }
  return out;
}

/**
 * Rename every id of a diagram that clashes with `taken` (e.g. a Mermaid diagram or template added
 * to a drawing that already has nodes "A" or "e1"): all ids get the same "-2", "-3", ... suffix.
 */
export function uniquifySpec(spec: DiagramSpec, taken: ReadonlySet<string>): DiagramSpec {
  const ids = [
    ...spec.nodes.map((n) => n.id),
    ...(spec.zones ?? []).flatMap((z) => [z.id, `${z.id}.title`]),
    ...(spec.edges ?? []).map((e) => e.id).filter((x): x is string => !!x),
  ];
  if (!ids.some((id) => taken.has(id))) return spec;
  let n = 2;
  while (ids.some((id) => taken.has(`${id}-${n}`))) n++;
  const r = (id: string) => `${id}-${n}`;
  const ro = (id: string | undefined) => (id === undefined ? undefined : r(id));
  return {
    ...spec,
    nodes: spec.nodes.map((x) => ({ ...x, id: r(x.id), zone: ro(x.zone) })),
    zones: (spec.zones ?? []).map((z) => ({ ...z, id: r(z.id), parent: ro(z.parent) })),
    edges: (spec.edges ?? []).map((e) => ({ ...e, id: ro(e.id), from: r(e.from), to: r(e.to) })),
  };
}

/**
 * The same diagram with its grid's rows and columns swapped (AZs as rows instead of columns, or
 * the other way round), normalized; null when there is no grid, it is `fixed`, or something refers
 * to the grid's zones (an arrow to a cell, a zone inside one) that would not survive the swap.
 * Band kinds are made explicit so the swap keeps each band's look: the old columns (AZ bands by
 * default) become rows of cells, the old rows (tiers) become column bands.
 */
export function transposeGrid(spec: DiagramSpec): DiagramSpec | null {
  const g = spec.grid;
  if (!g || g.fixed) return null;
  const gridZoneIds = new Set((spec.zones ?? []).filter((z) => z.grid === g.id).map((z) => z.id));
  const outer = g.label ? g.id : null;
  const inner = new Set([...gridZoneIds].filter((id) => id !== outer));
  if ((spec.edges ?? []).some((e) => inner.has(e.from) || inner.has(e.to))) return null;
  if ((spec.zones ?? []).some((z) => !z.grid && z.parent && inner.has(z.parent))) return null;
  // Only a grid that runs against the flow is swapped: the convention is tiers along the flow (AZ
  // columns in a top-down diagram, AZ rows in a left-to-right one), and a grid that follows it
  // stays as drawn whatever the score says (its zone ids stay what the caller wrote).
  const horizontal = (spec.direction ?? "right") === "right" || spec.direction === "left";
  const azColumns = g.columns.every((c) => (c.kind ?? "az") === "az");
  const azRows = g.rows.every((r) => (r.kind ?? inferZoneKind(r.label)) === "az");
  if (!(horizontal ? azColumns : azRows)) return null;
  const rows = g.columns.map((c) => ({ ...c, kind: c.kind ?? ("az" as const) }));
  const columns = g.rows.map((r) => ({ ...r, kind: r.kind ?? inferZoneKind(r.label) ?? ("tier" as const) }));
  const cells = g.cells ? Object.fromEntries(Object.entries(g.cells).map(([k, v]) => [k.split("/").reverse().join("/"), v])) : undefined;
  const swapped = {
    ...spec,
    zones: (spec.zones ?? []).filter((z) => z.grid !== g.id),
    grid: { ...g, rows, columns, ...(cells ? { cells } : {}) },
    nodes: spec.nodes.map((n) => (n.cell ? { ...n, cell: n.cell.split("/").reverse().join("/"), zone: undefined } : n)),
  };
  return normalizeSpec(swapped as unknown as Record<string, unknown>);
}
