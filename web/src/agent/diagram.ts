// Diagram generation for agent commands: icon nodes, zones, ELK-laid-out diagrams (build_diagram,
// mermaid_to_scene, apply_template), legends and auto layout of existing elements. Like sceneOps,
// nothing here calls updateScene: callers commit the returned elements as one undo step.
import { applyC4, withoutC4 } from "../../../shared/c4";
import { resolveShadowInput, withShadow } from "../../../shared/shadow";
import { inferEdgeWeights } from "../../../shared/edgeInference";
import { designCheck, readable, type DesignEl, type DesignResult } from "../../../shared/designCheck";
import { inferRole, isNodeRole, ROLE_STYLES, type RoleStyle } from "../../../shared/nodeRoles";
import { DASH_KEY, dashPatch, isDashId, type StrokeStyleName } from "../../../shared/dash";
import { canGradient, gradientPatch } from "../../../shared/gradient";
import { patternOf, takesPattern, withPattern } from "../../../shared/fillPattern";
import { withJump, withNoJump } from "../../../shared/lineJumps";
import { flowPatch } from "../../../shared/flow";
import { convertToExcalidrawElements, newElementWith } from "@excalidraw/excalidraw";
import { END_LABEL_KEY, endLabelRef } from "../../../shared/endLabels";
import type { ExcalidrawImageElement, FileId } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, BinaryFiles, DataURL } from "@excalidraw/excalidraw/types";
import { tint, transposeGrid, zoneColors, zoneDepths, type DiagramEdge, type DiagramNode, type DiagramSpec } from "../../../shared/diagram";
import { applyTypePreset, withoutPreset } from "../../../shared/diagramTypes";
import { algorithmForShape, classifyGraph } from "../../../shared/graphShape";
import { buildSequenceDiagram } from "./sequenceDiagram";
import type { Box, Point } from "../../../shared/geometry";
import { translateLayout, type LayoutAlgorithm, type LayoutDirection, type LayoutInput, type LayoutResult } from "../../../shared/layout";
import { cellKey, gridZoneIds, layoutGrid, straddlingCells, type GridEdgeIn } from "../../../shared/gridLayout";
import { routeDiagram, titleWalls } from "../../../shared/router";
import { BADGE_OFFSET, pointAlong } from "../../../shared/stepBadges";
import { layoutBest, qualitySummary, translateRoutes, VARIANTS, type LayoutBestResult } from "../../../shared/layoutBest";
import { droppableEdges } from "../../../shared/softEdges";
import { straightenLayout } from "../../../shared/straighten";
import { compactLayout } from "../../../shared/compact";
import { balanceLayout } from "../../../shared/balance";
import { placeSide, splitSide } from "../../../shared/aside";
import { bundleFanouts } from "../../../shared/trunks";
import { freeSpot } from "../../../shared/freeSpot";
import { qualityScene } from "../../../shared/layoutPipeline";
import { measureQuality, type QualityReport } from "../../../shared/diagramQuality";
import { qualityInputOf } from "../../../shared/lintQuality";
import { byReadingOrder, inferDirection, nodeOverlaps, OVERLAP_WEIGHT, overlapArea, tidyLayout } from "../../../shared/tidy";
import { anyPinned, clearOfPinned, heldBy, insideAny } from "../../../shared/pin";
import { heldInScene } from "../pinOps";
import { labelOffsetLimit, tidyRoutes } from "../../../shared/edgeTidy";
import { distToPolyline, labelAtOf, withLabelAt } from "../../../shared/labelGuard";
import type { LibraryItem } from "../../../shared/library";
import { resolveColor } from "../../../shared/palettes";
import type { Routing } from "../../../shared/routing";
import { isRecolorableIcon, recoloredIcon, restyledIcon } from "../library/iconColor";
import { DEFAULT_ICON_SKETCH } from "../../../shared/iconSketch";
import { cloneForInsert, loadStencil } from "../library/stencilContent";
import type { IconSketch } from "../../../shared/iconSketch";
import { TRUE_COLOR_SVG_MIME, trueColorFile } from "../library/trueColor";
import { svgToDataURL } from "../../../shared/recolor";
import { CAPTION_SHAPES, CAPTION_SHAPE_SIZE, isSvgShape, SHAPE_PADDING, shapeSvg, type ShapeSvgOptions, type SvgShape } from "../../../shared/shapeSvgs";
import { edgeLook, kindStyles, lookOf, withTypography, type TextStyle } from "../../../shared/diagramLook";
import { withOutline } from "../../../shared/textOutline";
import { PAPER_KEY, paperBox, paperSvg } from "../../../shared/paper";
import { CAPTION_SIDE_KEY, sideCaptionAt, sideIconAt, sideNodeSize, type CaptionSide } from "../../../shared/sideCaption";
import { fontIdByName, fontNameById } from "../fontRegistry";
import {
  applyUpdates,
  boundsOf,
  boundTextOf,
  boxOf,
  connectorElements,
  iconImageOf,
  isIconNode,
  isLinear,
  isZone,
  listable,
  measureText,
  randomId,
  labelPoint,
  routeBetween,
  arrowShape,
  bindingsFor,
  routingOf,
  zoneOf,
  zoneTitleOf,
  type El,
  type ElMap,
  rerouteAround,
  setEndLabel,
} from "./sceneOps";

type Loose = Record<string, unknown>;

export const NODE_FONT_SIZE = 16;
export const CAPTION_FONT_SIZE = 14;
export const ZONE_FONT_SIZE = 16;
export const EDGE_FONT_SIZE = 14;
const DEFAULT_ICON_SIZE = 64;
/** A legend lists icon types only up to this many (beyond that, only arrow and shape kinds). */
const MAX_LEGEND_ICONS = 10;
/** Gap between a new diagram and existing content. */
const PLACE_GAP = 120;
const ZONE_TITLE_X = 14;
const ZONE_TITLE_Y = 10;
/** Header icon of a zone (zone `icon`): its size and the gap to the title. */
const ZONE_ICON_SIZE = 22;
const ZONE_ICON_GAP = 7;

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const HEX6 = /^#[0-9a-f]{6}$/i;

// ---------- icon nodes ----------

/** Load a stencil icon as an image element (at 0,0) and its file, sized and optionally recolored. */
export async function loadIconImage(
  item: LibraryItem,
  opts: { size?: number; color?: string; fontFamily: number; strokeColor: string; sketch?: IconSketch | null },
): Promise<{ image: ExcalidrawImageElement; files: BinaryFileData[] }> {
  if (item.kind !== "svg" && item.kind !== "png") throw new Error(`"${item.name}" is not an icon`);
  const content = await loadStencil(item, { label: false, fontFamily: opts.fontFamily, strokeColor: opts.strokeColor, sketch: opts.sketch });
  let image = content.elements.find((e) => e.type === "image") as ExcalidrawImageElement | undefined;
  if (!image) throw new Error(`stencil "${item.name}" has no image`);
  const files = new Map<string, BinaryFileData>(content.files.map((f) => [f.id, trueColorFile(f)]));
  image = { ...image, id: randomId(), groupIds: [], x: 0, y: 0 } as ExcalidrawImageElement;
  if (opts.size && opts.size > 0) {
    const k = opts.size / Math.max(image.width, image.height);
    image = { ...image, width: image.width * k, height: image.height * k };
  }
  if (opts.color) {
    const resolved = resolveColor(opts.color);
    if (!resolved || !HEX.test(resolved)) throw new Error("color must be a hex color like #ff9900 or a palette name like blue-600");
    const file = files.get(image.fileId!);
    if (!file || !isRecolorableIcon(image, Object.fromEntries(files) as BinaryFiles)) throw new Error("only SVG icons can be recolored");
    const r = await recoloredIcon(image, file, resolved);
    if (r.file) files.set(r.file.id, r.file);
    image = r.element as ExcalidrawImageElement;
  }
  return { image, files: [...files.values()] };
}

export interface IconNodeOptions {
  id?: string;
  image: El;
  caption: string | null;
  fontSize?: number;
  fontFamily: number;
  strokeColor: string;
  /** Top-left corner of the node. */
  x: number;
  y: number;
  /** Fill behind icon + caption (hides lines under a node that sits on a zone border). */
  mask?: string | null;
  customData?: Loose;
  stencil?: { id: string; name: string };
  /** Make the node at least this wide (equal widths in a row); the icon stays centred. */
  width?: number;
  /** Caption under the icon (default) or centred on it (a drawn shape with its label inside). */
  labelInside?: boolean;
  /** Opacity of icon and caption (muted nodes). */
  opacity?: number;
  /** Draw the node as a rounded card (role tint fill, deeper border) holding icon and caption. */
  card?: IconCard | null;
  /** Caption beside the icon instead of under it (shared/sideCaption.ts). */
  labelSide?: "right" | "left" | null;
}

/** The card an icon node sits on (polished look). */
export interface IconCard {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
}

/** Padding inside an icon card: around the icon, and under the caption (Excalidraw keeps a bottom-aligned label 5 px above the edge; its line height adds the rest). */
const CARD_PAD = { x: 14, top: 14, gap: 8, bottom: 6 };

/** Size of an icon node for an image size and caption (without building it); `card` adds the card's padding. */
export function iconNodeSize(iw: number, ih: number, caption: { width: number; height: number } | null, card = false, side: "right" | "left" | null = null): { width: number; height: number } {
  if (side) {
    const s = sideNodeSize(iw, ih, caption, card);
    return { width: s.width, height: s.height };
  }
  if (card) {
    return {
      width: Math.max(iw + CARD_PAD.x * 2, caption ? caption.width + CARD_PAD.x * 2 : 0, 96),
      height: CARD_PAD.top + ih + (caption ? CARD_PAD.gap + caption.height + CARD_PAD.bottom : CARD_PAD.top),
    };
  }
  return {
    width: Math.max(iw + 8, caption ? caption.width + 14 : 0),
    height: 4 + ih + (caption ? 6 + caption.height + 5 : 4),
  };
}

/**
 * An icon node: borderless container (caption as its bottom-aligned bound text) + the image, as
 * one group. Returns [container, image, caption?]; arrows bind to the container.
 */
export function makeIconNode(o: IconNodeOptions): El[] {
  const fontSize = o.fontSize ?? CAPTION_FONT_SIZE;
  const cap = o.caption ? measureText(o.caption, fontSize, o.fontFamily) : null;
  const card = o.labelInside ? null : (o.card ?? null);
  const side = o.labelInside ? null : (o.labelSide ?? null);
  const natural = o.labelInside ? { width: o.image.width, height: o.image.height } : iconNodeSize(o.image.width, o.image.height, cap, !!card, side);
  const width = Math.max(natural.width, o.width ?? 0);
  const height = natural.height;
  const sideData: CaptionSide | null = side ? { side, inset: sideNodeSize(o.image.width, o.image.height, cap, !!card).inset } : null;
  const id = o.id ?? randomId();
  const made = convertToExcalidrawElements(
    [
      {
        type: "rectangle",
        id,
        x: o.x,
        y: o.y,
        width,
        height,
        strokeColor: card ? card.stroke : "transparent",
        backgroundColor: card ? card.fill : (o.mask ?? "transparent"),
        fillStyle: "solid",
        strokeWidth: card ? card.strokeWidth : 1,
        strokeStyle: card?.strokeStyle ?? "solid",
        roughness: 0,
        roundness: card ? { type: 3 } : null,
        ...(o.caption
          ? {
              label: {
                text: o.caption,
                fontSize,
                fontFamily: o.fontFamily as never,
                strokeColor: o.strokeColor,
                textAlign: side === "right" ? "left" : side === "left" ? "right" : "center",
                verticalAlign: o.labelInside || side ? "middle" : "bottom",
              },
            }
          : {}),
      } as never,
    ],
    { regenerateIds: false },
  );
  const g = randomId();
  const container = {
    ...made[0],
    groupIds: [g],
    customData: {
      ...(o.customData ?? {}),
      mydrawNode: "icon",
      ...(o.stencil ? { mydrawStencil: o.stencil } : {}),
      ...(card ? { mydrawCard: true } : {}),
      ...(sideData ? { [CAPTION_SIDE_KEY]: sideData } : {}),
    },
  } as El;
  const iconAt = side ? sideIconAt(container, o.image.width, o.image.height, side, !!card) : null;
  const image = {
    ...o.image,
    x: iconAt ? iconAt.x : o.x + (container.width - o.image.width) / 2,
    y: iconAt ? iconAt.y : o.labelInside ? o.y : o.y + (card ? CARD_PAD.top : 4),
    groupIds: [g],
    frameId: null,
    ...(o.opacity !== undefined ? { opacity: o.opacity } : {}),
  } as El;
  const out: El[] = [container, image];
  const text = made.find((e) => e.type === "text");
  if (text) {
    const at = side ? sideCaptionAt(container, text) : null;
    out.push({ ...text, ...(at ?? {}), groupIds: [g], ...(o.opacity !== undefined ? { opacity: o.opacity } : {}) } as El);
  }
  return out;
}

// ---------- drawn shapes (database, cloud, person, ...) ----------

async function sha1Text(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A drawn shape, hand-drawn when `sketch` is given (the original stays in customData, like icons). */
export async function sketchedShape(drawn: { image: El; file: BinaryFileData }, sketch: IconSketch | null): Promise<{ image: El; file: BinaryFileData }> {
  if (!sketch) return drawn;
  const r = await restyledIcon(drawn.image as ExcalidrawImageElement, drawn.file, { sketch });
  return r ? { image: r.element as El, file: r.file ?? drawn.file } : drawn;
}

/** A drawn shape (shared/shapeSvgs.ts) as an image element at (0,0) and its file. */
export async function shapeImage(kind: SvgShape, o: ShapeSvgOptions): Promise<{ image: El; file: BinaryFileData }> {
  const svg = shapeSvg(kind, o);
  const fileId = (await sha1Text(svg)) as FileId;
  const now = Date.now();
  const [image] = convertToExcalidrawElements([{ type: "image", fileId, x: 0, y: 0, width: o.width, height: o.height }]);
  return {
    image: { ...image, status: "saved", roughness: 0 } as El,
    file: { id: fileId, dataURL: svgToDataURL(svg) as DataURL, mimeType: TRUE_COLOR_SVG_MIME, created: now, lastRetrieved: now },
  };
}

// ---------- zones ----------

export interface ZoneOptions {
  id?: string;
  label?: string | null;
  box: Box;
  stroke: string;
  fill: string;
  style?: StrokeStyleName;
  strokeWidth?: number;
  roughness: number;
  fontFamily: number;
  fontSize?: number;
  locked?: boolean;
  parent?: string | null;
  customData?: Loose;
  /** What the title sits on when the zone's own fill is transparent (the parent zone's fill). */
  backdrop?: string;
  /** Header icon left of the title (an image element, already sized). */
  icon?: El | null;
}

/** A zone: tinted rectangle + title text (grouped, locked by default). Returns [rect, title?]. */
export function makeZone(o: ZoneOptions): El[] {
  const id = o.id ?? randomId();
  const locked = o.locked !== false;
  const g = randomId();
  const [rect] = convertToExcalidrawElements(
    [
      {
        type: "rectangle",
        id,
        ...o.box,
        strokeColor: o.stroke,
        backgroundColor: o.fill,
        fillStyle: "solid",
        strokeWidth: o.strokeWidth ?? 2,
        // Extra dash styles: the fallback here, the pattern in customData (below).
        strokeStyle: dashPatch(null, isDashId(o.style) ? o.style : null, isDashId(o.style) ? "dashed" : (o.style ?? "solid")).strokeStyle,
        roughness: o.roughness,
        roundness: { type: 3 },
      } as never,
    ],
    { regenerateIds: false },
  );
  const data: Loose = { ...(o.customData ?? {}), mydrawZone: true, ...(isDashId(o.style) ? { [DASH_KEY]: o.style } : {}) };
  if (o.parent) data.mydrawZoneId = o.parent;
  const out: El[] = [{ ...rect, locked, groupIds: [g], customData: data } as El];
  const iconW = o.icon ? o.icon.width + ZONE_ICON_GAP : 0;
  let titleDy = 0;
  if (o.icon) {
    const th = o.label ? measureText(o.label, o.fontSize ?? ZONE_FONT_SIZE, o.fontFamily).height : o.icon.height;
    titleDy = Math.max(0, (o.icon.height - th) / 2);
    out.push({
      ...o.icon,
      x: o.box.x + ZONE_TITLE_X,
      y: o.box.y + ZONE_TITLE_Y + Math.max(0, (th - o.icon.height) / 2),
      locked,
      groupIds: [g],
      frameId: null,
      customData: { ...(o.icon.customData ?? {}), mydrawZoneIcon: id },
    } as El);
  }
  if (o.label) {
    const [title] = convertToExcalidrawElements([
      {
        type: "text",
        id: `${id}.title`,
        x: o.box.x + ZONE_TITLE_X + iconW,
        y: o.box.y + ZONE_TITLE_Y + titleDy,
        text: o.label,
        fontSize: o.fontSize ?? ZONE_FONT_SIZE,
        fontFamily: o.fontFamily as never,
        // The border colour, darkened if it is too light to read on the zone's tint.
        strokeColor: readable(o.stroke, o.fill && o.fill !== "transparent" ? o.fill : o.backdrop),
      } as never,
    ], { regenerateIds: false });
    out.push({ ...title, locked, groupIds: [g], customData: { mydrawZoneTitle: id } } as El);
  }
  return out;
}

export function zoneTitleSize(label: string | undefined, fontFamily: number, fontSize = ZONE_FONT_SIZE, icon = 0): { titleHeight: number; minWidth: number } {
  if (!label && !icon) return { titleHeight: 4, minWidth: 80 };
  const m = label ? measureText(label, fontSize, fontFamily) : { width: 0, height: 0 };
  const iw = icon ? icon + ZONE_ICON_GAP : 0;
  return { titleHeight: Math.max(m.height, icon) + ZONE_TITLE_Y + 4, minWidth: m.width + iw + ZONE_TITLE_X * 2 + 16 };
}

// ---------- diagrams ----------

export interface DiagramBuild {
  added: El[];
  files: BinaryFileData[];
  result: Loose;
}

interface NodePlan {
  node: DiagramNode;
  width: number;
  height: number;
  icon?: { image: El; files: BinaryFileData[]; item: LibraryItem };
  /** A drawn shape (shared/shapeSvgs.ts); `captionBelow` for the person and server. */
  shape?: { kind: SvgShape; captionBelow: boolean };
  /** Size of the subtitle line, when the node has one. */
  sub?: { width: number; height: number } | null;
  /** An entity (node `fields`): height of the name band and the field list's font. */
  entity?: { header: number; fontSize: number };
}

/** Connectors when neither the edge nor the spec says: right angles for flows and trees, curves for rings and maps. */
export function defaultRouting(algorithm: LayoutAlgorithm | undefined): Routing {
  if (algorithm === "radial" || algorithm === "force" || algorithm === "circle" || algorithm === "mindmap") return "curved";
  if (algorithm === "timeline") return "straight";
  return "elbow";
}


/**
 * Lay out a diagram with ELK and turn it into elements: zones (behind), arrows, then nodes.
 * `items` maps each node's `icon` reference to a library item (null: not found -> plain shape).
 */
/** A grid with rows and columns swapped is kept when it scores below this share of the original. */
const GRID_SWAP_GAIN = 0.85;
/** The other flow direction is tried for diagrams of this many nodes (with a symptom below), kept below this share. */
const DIRECTION_MIN_NODES = 6;
const DIRECTION_GAIN = 0.8;
/** A shape-suited layout (graphShape.ts) replaces the layered one only when it measures this much better. */
const SHAPE_GAIN = 0.85;
/** Symptoms the other direction can cure: a long thin diagram, arrows looping back, many crossings. */
const needsOtherDirection = (m: QualityReport["metrics"]) => Math.max(m.aspect, 1 / Math.max(m.aspect, 0.01)) > 2.5 || m.detours > 0 || m.crossings >= 3;
/** How many of ELK's best layouts are routed again by mydraw's router, and the time allowed. */
const LAYOUT_CANDIDATES = 3;
const CANDIDATE_BUDGET_MS = 2500;
const COMPACT_CANDIDATES = 3;
/** A trunk is kept even when it measures this much worse: it reads better than parallel lines. */
const TRUNK_SLACK = 6;
/** How much worse a layout with entry points first and data stores last may measure and still win. */
const ROLE_ORDER_BONUS = 3;
/** How much worse a layout with hubs centred over their fans (shared/balance.ts) may measure and still win. */
const BALANCE_BONUS = 4;
/** How much worse a layout with side systems in a band of their own (shared/aside.ts) may measure and still win. */
const ASIDE_BONUS = 3;

/** Space between a labelled grid's outer zone and the grid. */
const GRID_OUTER_PAD = 20;

/**
 * Lay out the spec's grid (shared/gridLayout.ts) and describe how it joins the ELK layout: a
 * placeholder node of the grid's size, the node and zone ids it holds, and `expand` to put its
 * nodes and zones back at the placeholder's final position.
 */
function planGrid(
  spec: DiagramSpec,
  plans: Map<string, { width: number; height: number }>,
  titleSize: (label: string | undefined) => { titleHeight: number; minWidth: number },
  edges: readonly GridEdgeIn[],
) {
  const g = spec.grid!;
  const zid = gridZoneIds(g);
  const members = new Set(spec.nodes.filter((n) => n.cell).map((n) => n.id));
  const zones = new Set((spec.zones ?? []).filter((z) => z.grid === g.id).map((z) => z.id));
  const lay = layoutGrid(
    g,
    spec.nodes
      .filter((n) => n.cell)
      .map((n) => {
        const [row, col] = n.cell!.split("/");
        const p = plans.get(n.id)!;
        return { id: n.id, width: p.width, height: p.height, row: row === "*" ? null : row, col: col === "*" ? null : col };
      }),
    {
      titleHeight: (l) => (l ? titleSize(l).titleHeight : 4),
      titleWidth: (l) => (l ? titleSize(l).minWidth : 0),
      titleTextEnd: (l) => (l ? titleSize(l).minWidth - ZONE_TITLE_X - 16 : 0),
      edges,
    },
  );
  const outerTitle = zid.outer ? titleSize(g.label).titleHeight : 0;
  const pad = zid.outer ? GRID_OUTER_PAD : 0;
  const box = { width: Math.max(lay.width + pad * 2, zid.outer ? titleSize(g.label).minWidth : 0), height: lay.height + pad * 2 + outerTitle };
  const placeholder = `${g.id}::grid`;
  return {
    placeholder,
    box,
    parent: g.parent,
    members,
    zones,
    inside: (id: string) => members.has(id) || zones.has(id),
    expand(layout: LayoutResult): LayoutResult {
      const at = layout.nodes.get(placeholder);
      if (!at) return layout;
      const ox = at.x + (at.width - lay.width) / 2;
      const oy = at.y + outerTitle + pad;
      const mv = (b: Box): Box => ({ x: b.x + ox, y: b.y + oy, width: b.width, height: b.height });
      const nodes = new Map(layout.nodes);
      const zonesOut = new Map(layout.zones);
      nodes.delete(placeholder);
      for (const [id, b] of lay.nodes) nodes.set(id, mv(b));
      if (zid.outer) zonesOut.set(zid.outer, at);
      for (const c of g.columns) zonesOut.set(zid.column(c.id), mv(lay.columns.get(c.id)!));
      // Cells the spec leaves out (empty cells of a column of spanning nodes: shared/diagram.ts gridZones) are not drawn.
      const kept = new Set((spec.zones ?? []).map((z) => z.id));
      for (const r of g.rows) for (const c of g.columns) if (kept.has(zid.cell(r.id, c.id))) zonesOut.set(zid.cell(r.id, c.id), mv(lay.cells.get(cellKey(r.id, c.id))!));
      return { ...layout, nodes, zones: zonesOut };
    },
  };
}

export async function buildDiagram(
  scene: readonly El[],
  st0: AppState,
  spec: DiagramSpec,
  items: Record<string, LibraryItem | null>,
  opts: { diagramId?: string } = {},
): Promise<DiagramBuild> {
  // The look (polished by default, professional or sketch) sets fonts, sizes, strokes, roughness
  // and, when polished, colours by node role and soft shadows.
  const t0 = performance.now();
  // The diagram's type fills in what the spec leaves open (shared/diagramTypes.ts): layout, routing,
  // colours, shapes, legend. The stored spec stays what the caller wrote (withoutPreset below).
  const preset = applyTypePreset(spec);
  const presetTrace = preset.trace;
  spec = preset.spec;
  // C4 colours, shapes and "[tech]" lines (shared/c4.ts): drawn, but stored as written.
  const authored = spec;
  spec = applyC4(spec);
  if (spec.type === "sequence") return buildSequenceDiagram(scene, st0, spec, (s) => storableSpec(withoutPreset(s, presetTrace)), { ...opts, items });
  const look = withTypography(lookOf(spec.look), spec.typography);
  // A look with its own backdrop (dark) draws as if the canvas were that colour: default ink, text
  // contrast, masks and the design check all go by the backdrop.
  const st: AppState = look.backdrop ? { ...st0, viewBackgroundColor: look.backdrop, currentItemStrokeColor: look.ink ?? st0.currentItemStrokeColor } : st0;
  /** Icons and drawn shapes: the node's iconStyle, else hand-drawn when the look is rough (sketch). */
  const sketchOf = (n: DiagramNode): IconSketch | null => (n.iconStyle !== undefined ? n.iconStyle : look.roughness > 0 ? { ...DEFAULT_ICON_SKETCH } : null);
  const fontFor = (t: TextStyle): number => fontIdByName(t.font) ?? fontIdByName(t.fallback) ?? (st.currentItemFontFamily as number);
  const fonts = {
    title: fontFor(look.title),
    subtitle: fontFor(look.diagramSubtitle),
    zone: fontFor(look.zoneTitle),
    node: fontFor(look.nodeLabel),
    nodeBold: fontFor(look.nodeLabelBold),
    caption: fontFor(look.caption),
    nodeSub: fontFor(look.nodeSubtitle),
    edge: fontFor(look.edgeLabel),
  };
  const font = fonts.caption;
  const ink = st.currentItemStrokeColor;
  const roughness = look.roughness;
  const warnings: string[] = [];
  for (const [role, name] of Object.entries(spec.typography ?? {})) {
    if (role !== "scale" && typeof name === "string" && fontIdByName(name) === undefined) warnings.push(`typography.${role}: no font "${name}" (list_fonts); used the look's fallback`);
  }
  for (const n of spec.nodes) if (n.fontFamily && fontIdByName(n.fontFamily) === undefined) warnings.push(`node ${n.id}: no font "${n.fontFamily}" (list_fonts)`);
  const taken = new Set(scene.map((e) => e.id));
  // Edge ids numbered automatically (e1, e2, ...) by normalizeSpec must not collide with an earlier
  // diagram in this drawing; ids the caller chose still do.
  if (spec.edges?.some((e) => /^e\d+$/.test(e.id ?? "") && taken.has(e.id!))) {
    const used = new Set([...taken, ...(spec.edges ?? []).map((e) => e.id!)]);
    let n = 1;
    const fresh = () => {
      while (used.has(`e${n}`)) n++;
      used.add(`e${n}`);
      return `e${n}`;
    };
    spec = { ...spec, edges: spec.edges.map((e) => (/^e\d+$/.test(e.id ?? "") && taken.has(e.id!) ? { ...e, id: fresh() } : e)) };
  }
  const clash = [
    ...spec.nodes.map((n) => n.id),
    ...(spec.zones ?? []).flatMap((z) => [z.id, `${z.id}.title`]),
    ...(spec.edges ?? []).map((e) => e.id!),
  ].filter((id) => taken.has(id));
  if (clash.length) throw new Error(`ids already used in this drawing: ${clash.join(", ")} (pick other ids)`);

  // Text styles of a node: emphasis makes the label bold; muted nodes are grey.
  // A node's own fontFamily / fontSize win.
  const own = (n: DiagramNode, t: { f: number; size: number }) => ({ f: (n.fontFamily && fontIdByName(n.fontFamily)) || t.f, size: n.fontSize ?? t.size });
  const labelText = (n: DiagramNode) => own(n, n.emphasis === "primary" ? { f: fonts.nodeBold, size: look.nodeLabelBold.size } : { f: fonts.node, size: look.nodeLabel.size });
  const captionText = (n: DiagramNode) => own(n, n.emphasis === "primary" ? { f: fonts.nodeBold, size: look.caption.size + 1 } : { f: fonts.caption, size: look.caption.size });
  /** Polished look: the node's role colours (fill tint + deeper stroke), unless the node names its own. */
  const roleOf = (n: DiagramNode): RoleStyle | null => (look.roleColors ? ROLE_STYLES[inferRole({ ...n, icon: n.icon ? (items[n.icon]?.name ?? n.icon) : undefined })] : null);
  /** Icon nodes keep their own colours: the role colours only shapes. */
  const isIconPlan = (n: DiagramNode) => !!(n.icon && items[n.icon]);
  const strokeOf = (n: DiagramNode) => (n.emphasis === "muted" ? look.muted : (n.color ?? (isIconPlan(n) ? undefined : roleOf(n)?.stroke) ?? ink));
  const fillOf = (n: DiagramNode) => n.fill ?? roleOf(n)?.fill ?? look.nodeFill ?? "#ffffff";
  const defaultShadow = (n: DiagramNode) => resolveShadowInput(n.emphasis === "primary" ? look.primaryShadow : n.emphasis === "muted" ? null : look.nodeShadow) ?? null;
  const opacityOf = (n: DiagramNode) => n.opacity ?? (n.emphasis === "muted" ? look.faded : undefined);
  const strokeWidthOf = (n: DiagramNode) => n.strokeWidth ?? look.nodeStroke[n.emphasis ?? "normal"];
  /** An icon node's caption: its label, and its subtitle as a second line. */
  const captionOf = (n: DiagramNode) => (n.subtitle ? `${n.label ?? n.id}\n${n.subtitle}` : (n.label ?? n.id));
  const subtitleSize = (n: DiagramNode) => (n.subtitle ? measureText(n.subtitle, look.nodeSubtitle.size, fonts.nodeSub) : null);
  /** Polished look: icon nodes sit on a rounded card in their role's colours (a pale fill, a mid-tone border). */
  const cardOf = (n: DiagramNode): IconCard | null => {
    if (!look.iconCards) return null;
    const role = roleOf(n);
    if (n.emphasis === "muted") return { fill: "#f8f9fa", stroke: resolveColor("gray-300") ?? look.muted, strokeWidth: look.nodeStroke.muted };
    return {
      fill: n.fill ?? role?.fill ?? "#ffffff",
      stroke: n.color ?? (role ? (resolveColor(`${role.hue}-300`) ?? role.stroke) : ink),
      strokeWidth: n.strokeWidth ?? (n.emphasis === "primary" ? look.nodeStroke.primary : 1.5),
      ...(n.strokeStyle === "dashed" || n.strokeStyle === "dotted" ? { strokeStyle: n.strokeStyle } : role?.strokeStyle ? { strokeStyle: role.strokeStyle } : {}),
    };
  };

  /** Caption beside the icon (labelPosition right / left), or null = under it. */
  const sideOf = (n: DiagramNode): "right" | "left" | null => (n.labelPosition === "right" || n.labelPosition === "left" ? n.labelPosition : null);

  // Measure nodes; load icons; plan drawn shapes.
  const plans = new Map<string, NodePlan>();
  for (const n of spec.nodes) {
    const label = n.label ?? n.id;
    const sub = subtitleSize(n);
    const item = n.icon ? items[n.icon] : undefined;
    if (n.icon && !item) warnings.push(`no icon found for "${n.icon}" (node ${n.id}); drew a ${n.shape ?? "rectangle"} instead`);
    if (item) {
      try {
        const c = captionText(n);
        const icon = await loadIconImage(item, { size: spec.iconSize ?? DEFAULT_ICON_SIZE, color: n.iconColor, fontFamily: c.f, strokeColor: ink, sketch: sketchOf(n) });
        // The subtitle is the caption's second line, inside the node (an arrow leaving the bottom
        // would otherwise run through a subtitle drawn under it).
        const cap = label ? measureText(captionOf(n), c.size, c.f) : null;
        const size = iconNodeSize(icon.image.width, icon.image.height, cap, !!cardOf(n), sideOf(n));
        plans.set(n.id, { node: n, width: size.width, height: size.height, icon: { ...icon, item } });
        continue;
      } catch (e) {
        warnings.push(`icon "${item.name}" for node ${n.id} failed (${e instanceof Error ? e.message : e}); drew a shape instead`);
      }
    }
    // A state machine's start dot / end ring: small, no label inside.
    if (n.shape === "start" || n.shape === "end") {
      const d = n.width ?? 30;
      plans.set(n.id, { node: n, width: d, height: d });
      continue;
    }
    // An entity: its name in a band, the fields listed under it (left aligned, mono).
    if (n.fields?.length) {
      const t = labelText(n);
      const m = measureText(label, t.size, t.f);
      const fontSize = look.nodeSubtitle.size + 1;
      const fm = measureText(n.fields.join("\n"), fontSize, fonts.nodeSub);
      const header = m.height + 20;
      plans.set(n.id, { node: n, width: n.width ?? Math.max(160, m.width + 40, fm.width + 32), height: n.height ?? header + fm.height + 22, entity: { header, fontSize } });
      continue;
    }
    const shape = n.shape ?? "rectangle";
    if (isSvgShape(shape)) {
      if (CAPTION_SHAPES.has(shape)) {
        const img = CAPTION_SHAPE_SIZE[shape as "actor" | "server"];
        const c = captionText(n);
        const cap = label ? measureText(captionOf(n), c.size, c.f) : null;
        const size = iconNodeSize(img.width, img.height, cap, false, sideOf(n));
        plans.set(n.id, { node: n, width: size.width, height: size.height, shape: { kind: shape, captionBelow: true } });
      } else {
        const t = labelText(n);
        const m = measureText(label, t.size, t.f);
        const pad = SHAPE_PADDING[shape];
        plans.set(n.id, {
          node: n,
          width: n.width ?? Math.max(120, m.width + pad.x, sub ? sub.width + pad.x : 0),
          height: n.height ?? Math.max(shape === "cylinder" ? 90 : 64, m.height + pad.y) + (sub ? sub.height + 6 : 0),
          shape: { kind: shape, captionBelow: false },
          sub,
        });
      }
      continue;
    }
    const native = shape as "rectangle" | "ellipse" | "diamond";
    const t = labelText(n);
    const m = measureText(label, t.size, t.f);
    const k = native === "diamond" ? 1.7 : native === "ellipse" ? 1.35 : 1;
    plans.set(n.id, {
      node: n,
      width: n.width ?? Math.max(120, (m.width + 36) * k, sub ? (sub.width + 36) * k : 0),
      height: (n.height ?? Math.max(native === "diamond" ? 80 : 60, (m.height + 26) * k)) + (sub ? sub.height + 6 : 0),
      sub,
    });
  }

  // Equal sizes: nodes of one type in one zone share the widest width (and, for shapes, height),
  // so rows and columns line up. Sizes the caller gave are kept.
  const groups = new Map<string, NodePlan[]>();
  for (const plan of plans.values()) {
    const n = plan.node;
    const type = plan.icon ? `icon:${sideOf(n) ?? "below"}` : plan.entity ? "entity" : plan.shape ? `shape:${plan.shape.kind}` : `native:${n.shape ?? "rectangle"}`;
    const key = `${n.zone ?? ""}|${type}`;
    groups.set(key, [...(groups.get(key) ?? []), plan]);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const w = Math.max(...list.map((p) => p.width));
    const h = Math.max(...list.map((p) => p.height));
    for (const p of list) {
      if (p.node.width === undefined) p.width = w;
      if (!p.icon && !p.entity && !p.shape?.captionBelow && p.node.height === undefined) p.height = h;
    }
  }

  // Arrows from a node to itself (a state that stays in its state) are drawn as loops after the
  // layout; they take no part in it.
  const selfLoops = (spec.edges ?? []).filter((e) => e.from === e.to);
  for (const e of selfLoops) if (!spec.nodes.some((n) => n.id === e.from)) warnings.push(`edge ${e.id} from zone "${e.from}" to itself was skipped`);
  let edges = (spec.edges ?? []).filter((e) => e.from !== e.to);
  // No weights anywhere: the main path (entry -> data) becomes primary, monitoring arrows secondary.
  const emphasis = { primary: [] as string[], secondary: [] as string[] };
  if (spec.autoEmphasis !== false) {
    const nodeById = new Map(spec.nodes.map((n) => [n.id, n]));
    const weights = inferEdgeWeights(
      edges,
      (id) => {
        const n = nodeById.get(id);
        return n ? inferRole({ ...n, icon: n.icon ? (items[n.icon]?.name ?? n.icon) : undefined }) : null;
      },
      spec.kinds,
    );
    if (weights.size) {
      edges = edges.map((e) => (e.id && weights.has(e.id) ? { ...e, weight: weights.get(e.id) } : e));
      for (const [id, w] of weights) if (w === "primary" || w === "secondary") emphasis[w].push(id);
    }
  }
  /** How loose an arrow is for the layering (shared/softEdges.ts): dotted 3, dashed 2, secondary 1, else 0. */
  const softness = (e: DiagramEdge): number => {
    const w = e.weight ?? (e.kind ? spec.kinds?.[e.kind]?.weight : undefined);
    if (w === "primary") return 0;
    const style = String(e.style ?? (e.kind ? spec.kinds?.[e.kind]?.style : "") ?? "");
    return /dot/.test(style) ? 3 : /dash/.test(style) ? 2 : w === "secondary" ? 1 : 0;
  };
  // How much an arrow matters to the grid's node order and routing: main path first.
  const edgeWeight = (e: DiagramEdge): number => {
    const w = e.weight ?? (e.kind ? spec.kinds?.[e.kind]?.weight : undefined);
    return w === "primary" ? 2 : w === "secondary" ? 0.5 : 1;
  };
  // Label sizes: ELK leaves room for them, the router and the label placement keep them clear.
  const labelSize = new Map(
    edges
      .filter((e) => e.label)
      .map((e) => {
        const m = measureText(e.label!, e.labelSize ?? look.edgeLabel.size, fonts.edge);
        return [e.id!, { width: m.width + 8, height: m.height + 4 }] as const;
      }),
  );
  /** Whether a node (or zone) id lies inside a zone, at any depth. */
  const insideZone = (id: string, zone: string): boolean => {
    const parentOf = new Map((spec.zones ?? []).map((z) => [z.id, z.parent]));
    let z: string | undefined = spec.nodes.find((n) => n.id === id)?.zone ?? parentOf.get(id);
    for (let i = 0; z && i < 32; i++, z = parentOf.get(z)) if (z === zone) return true;
    return false;
  };
  // Grid spanning nodes drawn across the AZ boundary (shared/gridLayout.ts straddlingCells): their cell zone.
  const straddle = new Map<string, string>();
  if (spec.grid) {
    const ids = gridZoneIds(spec.grid);
    const cellsOf = spec.nodes.filter((n) => n.cell).map((n) => {
      const [row, col] = n.cell!.split("/");
      return { id: n.id, row: row === "*" ? null : row, col: col === "*" ? null : col };
    });
    for (const [id, c] of straddlingCells(spec.grid, cellsOf)) straddle.set(id, ids.cell(c.row, c.col));
  }
  const mountedOut = new Set(spec.nodes.filter((n) => n.mount).map((n) => n.id));
  /** Layout edges without mounted nodes; a path through one (a -> gateway -> b) becomes a -> b, so the flow keeps its order. */
  const flowEdges = () => {
    const kept = edges.filter((e) => !mountedOut.has(e.from) && !mountedOut.has(e.to));
    for (const m of mountedOut) {
      const ins = edges.filter((e) => e.to === m && !mountedOut.has(e.from));
      const outs = edges.filter((e) => e.from === m && !mountedOut.has(e.to));
      for (const i of ins) for (const o of outs) if (i.from !== o.to) kept.push({ ...o, from: i.from, label: undefined });
      // Only one side (a link out of the zone, like a private line to on-prem): link the zone itself, so the
      // other end lands on the side of the zone the node sits on rather than anywhere.
      const zone = spec.nodes.find((n) => n.id === m)?.mount?.zone;
      if (!zone) continue;
      const outside = (id: string) => !insideZone(id, zone);
      if (!ins.length) for (const o of outs) if (outside(o.to)) kept.push({ ...o, from: zone, label: undefined });
      if (!outs.length) for (const i of ins) if (outside(i.from)) kept.push({ ...i, to: zone, label: undefined });
    }
    return kept;
  };
  // Zone header icons (zone `icon`), loaded before the layout so the title strip makes room for them.
  const zoneIcons = new Map<string, { image: El; files: BinaryFileData[] }>();
  for (const z of spec.zones ?? []) {
    if (!z.icon) continue;
    const item = items[z.icon];
    if (!item) {
      warnings.push(`no icon found for "${z.icon}" (zone ${z.id})`);
      continue;
    }
    try {
      zoneIcons.set(z.id, await loadIconImage(item, { size: ZONE_ICON_SIZE, fontFamily: fonts.zone, strokeColor: ink, sketch: look.roughness > 0 ? { ...DEFAULT_ICON_SKETCH } : null }));
    } catch (e) {
      warnings.push(`zone icon "${item.name}" for ${z.id} failed (${e instanceof Error ? e.message : e})`);
    }
  }
  const titleSizeOf = (l: string | undefined, zoneId?: string) => zoneTitleSize(l, fonts.zone, look.zoneTitle.size, zoneId && zoneIcons.has(zoneId) ? ZONE_ICON_SIZE : 0);

  /**
   * Lay out one version of the spec and route its arrows: ELK (best of a few option sets), the
   * grid laid out apart and its arrows routed by mydraw's router against ELK's, then the whole
   * diagram routed by mydraw's router alone; whichever routing measures better is kept. The score
   * is measured on the routes as drawn.
   */
  const arrange = async (sp0: DiagramSpec) => {
    // Nodes on a zone's outline (node `mount`) take no part in the layout: placed on the outline after it.
    const sp: DiagramSpec = mountedOut.size ? { ...sp0, nodes: sp0.nodes.filter((n) => !mountedOut.has(n.id)) } : sp0;
    const edges = flowEdges();
    const zs = new Map((sp.zones ?? []).map((z) => [z.id, titleSizeOf(z.label, z.id)]));
    // A grid (tiers x availability zones) is laid out on its own and enters ELK as one fixed node;
    // its nodes and zones are put back after the layout.
    const grid = sp.grid ? planGrid(sp, plans, titleSizeOf, edges.map((e) => ({ from: e.from, to: e.to, weight: edgeWeight(e) }))) : null;
    const elkNodes = sp.nodes.filter((n) => !grid?.members.has(n.id)).map((n) => ({ id: n.id, width: plans.get(n.id)!.width, height: plans.get(n.id)!.height, zone: n.zone }));
    if (grid) elkNodes.push({ id: grid.placeholder, width: grid.box.width, height: grid.box.height, zone: grid.parent });
    const elkEdges: LayoutInput["edges"] = [];
    const seenPairs = new Set<string>();
    for (const e of edges) {
      const from = grid?.inside(e.from) ? grid.placeholder : e.from;
      const to = grid?.inside(e.to) ? grid.placeholder : e.to;
      if (from === to) continue;
      const proxied = from !== e.from || to !== e.to;
      if (proxied && seenPairs.has(`${from}>${to}`)) continue;
      seenPairs.add(`${from}>${to}`);
      elkEdges.push({ id: e.id!, from, to, label: proxied ? undefined : labelSize.get(e.id!) });
    }
    const elkZones = (sp.zones ?? []).filter((z) => !grid?.zones.has(z.id)).map((z) => ({ id: z.id, parent: z.parent, ...zs.get(z.id)! }));
    const best = await layoutBest({ nodes: elkNodes, zones: elkZones, edges: elkEdges, direction: sp.direction, algorithm: sp.algorithm, spacing: sp.spacing });
    // A looser layout: side arrows (dotted / dashed / secondary) left out of the layering, so they
    // don't push their targets down the flow; the router still draws them (shared/softEdges.ts).
    const edgeOf = new Map(edges.map((e) => [e.id!, e]));
    const loose = !grid && (sp.algorithm ?? "layered") === "layered" ? droppableEdges(elkNodes, elkZones, elkEdges.map((e) => ({ id: e.id, from: e.from, to: e.to, soft: softness(edgeOf.get(e.id)!) }))) : new Set<string>();
    const looseEdges = elkEdges.filter((e) => !loose.has(e.id));
    const extra = async (name: string, edgeList: typeof elkEdges, nested: boolean, nodeList = elkNodes) =>
      (await layoutBest({ nodes: nodeList, zones: elkZones, edges: edgeList, direction: sp.direction, algorithm: sp.algorithm, spacing: sp.spacing, nested }, { maxVariants: 2 })).all.slice(0, 2).map((c) => ({ ...c, name: `${c.name}+${name}` }));
    // Roles: entry points (nothing arriving) in the first layer, data stores and storage (nothing
    // leaving) in the last, the way architecture diagrams read: users on the left, data on the right.
    const hasIn = new Set(elkEdges.map((e) => e.to));
    const hasOut = new Set(elkEdges.map((e) => e.from));
    const roleNodes = elkNodes.map((n) => {
      const sn = sp.nodes.find((x) => x.id === n.id);
      if (!sn) return n;
      const role = inferRole({ ...sn, icon: sn.icon ? (items[sn.icon]?.name ?? sn.icon) : undefined });
      const layer = role === "entry" && !hasIn.has(n.id) && hasOut.has(n.id) ? "first" : (role === "data" || role === "storage") && !hasOut.has(n.id) && hasIn.has(n.id) ? "last" : undefined;
      return layer ? { ...n, layer: layer as "first" | "last" } : n;
    });
    const roled = roleNodes.some((n, i) => n !== elkNodes[i]);
    // More layouts for the router to try: without the side arrows, and zone by zone (each zone one
    // block in its parent's flow: shared/layout.ts nested), with and without the side arrows.
    const more = [
      ...(loose.size ? await extra("loose", looseEdges, false) : []),
      ...(!grid && elkZones.length && (sp.algorithm ?? "layered") === "layered" ? await extra("nested", elkEdges, true) : []),
      ...(!grid && elkZones.length && loose.size ? await extra("nested+loose", looseEdges, true) : []),
      ...(!grid && roled && (sp.algorithm ?? "layered") === "layered" ? await extra("roles", loose.size ? looseEdges : elkEdges, false, roleNodes) : []),
    ];
    // Side systems (monitoring, orchestration: tied to the rest only by dotted or secondary arrows)
    // left out of the layout and put in a band along their zone (shared/aside.ts).
    const aside: typeof more = [];
    if ((sp.algorithm ?? "layered") === "layered") {
      const full: LayoutInput = { nodes: elkNodes, zones: elkZones, edges: elkEdges, direction: sp.direction, algorithm: sp.algorithm, spacing: sp.spacing };
      const pinnedIds = new Set([...sp.nodes.filter((n) => n.pinned).map((n) => n.id), ...(sp.zones ?? []).filter((z) => z.pinned).map((z) => z.id)]);
      const isSide = (id: string) => {
        const e = edgeOf.get(id);
        if (!e) return false;
        const w = e.weight ?? (e.kind ? spec.kinds?.[e.kind]?.weight : undefined);
        const style = String(e.style ?? (e.kind ? spec.kinds?.[e.kind]?.style : "") ?? "");
        return w !== "primary" && (w === "secondary" || /dot/.test(style));
      };
      const split = splitSide(full, isSide, pinnedIds);
      if (split) {
        const blocks = new Map<string, LayoutResult>();
        for (const [z, bin] of split.blocks) blocks.set(z, (await layoutBest(bin, { maxVariants: 1 })).layout);
        const mains = (await layoutBest(split.main, { maxVariants: 2 })).all.slice(0, 2);
        for (const c of mains) aside.push({ ...c, name: `${c.name}+aside`, input: full, layout: placeSide(c.layout, full, split, blocks, { gap: sp.spacing ?? 60 }) });
      }
    }
    let layout = grid ? grid.expand(best.layout) : best.layout;
    const nodeZone = new Map(sp.nodes.map((n) => [n.id, n.zone]));
    const zoneParent = new Map((sp.zones ?? []).map((z) => [z.id, z.parent]));
    const zoneKind = new Map((sp.zones ?? []).map((z) => [z.id, z.kind]));
    const sceneOf = (l: LayoutResult) => ({
      nodes: new Map([...l.nodes].map(([id, b]) => [id, { ...b, zone: nodeZone.get(id) }])),
      zones: new Map(
        [...l.zones].map(([id, b]) => {
          const t = zs.get(id);
          return [id, { ...b, parent: zoneParent.get(id), kind: zoneKind.get(id), titleWidth: t ? Math.min(b.width, t.minWidth - ZONE_TITLE_X * 2 - 16) + 14 : 0, titleHeight: t ? t.titleHeight : 0 }] as const;
        }),
      ),
    });
    let qscene = sceneOf(layout);
    const routerEdges = edges.map((e) => ({ id: e.id!, from: e.from, to: e.to, weight: edgeWeight(e), label: labelSize.get(e.id!) }));
    let routes = new Map(best.routes.map((r) => [r.id, r]));
    if (grid) {
      // Arrows to or inside the grid: routed now that everything is placed, against ELK's others.
      const touching = new Set(edges.filter((e) => grid.inside(e.from) || grid.inside(e.to)).map((e) => e.id!));
      for (const id of touching) routes.delete(id);
      const fixed = [...routes.values()];
      for (const r of routeDiagram({ ...qscene, edges: routerEdges.filter((e) => touching.has(e.id)), fixed }, { tidy: false })) routes.set(r.id, r);
      routes = new Map(tidyRoutes({ ...qscene, routes: [...routes.values()] }).map((r) => [r.id, r]));
    }
    let quality = measureQuality({ ...qscene, routes: [...routes.values()] });
    const lookOf = (id: string) => {
      const e = edgeOf.get(id);
      const k = e?.kind ? spec.kinds?.[e.kind] : undefined;
      return `${e?.kind ?? ""}|${e?.weight ?? k?.weight ?? ""}|${e?.style ?? k?.style ?? ""}|${e?.color ?? k?.color ?? ""}`;
    };
    // ELK's own routes may win outright: their fan-outs get trunks too (shared/trunks.ts).
    {
      const tr = bundleFanouts({ nodes: qscene.nodes, walls: [...titleWalls(qscene.zones).values()], routes: [...routes.values()], look: lookOf });
      if (tr.trunks) {
        const qt = measureQuality({ ...qscene, routes: tr.routes });
        if (qt.score <= quality.score + TRUNK_SLACK) {
          routes = new Map(tr.routes.map((r) => [r.id, r]));
          quality = qt;
        }
      }
    }
    let routing = grid ? "elk+mydraw" : "elk";
    let variant = best.variant;
    let alternatives = 1;
    if (layout.orthogonal && edges.length) {
      // ELK's best few layouts, as placed and with nodes slid level with their neighbours, each
      // routed by mydraw's router: keep whichever measures best. ELK's ranking used its own
      // routes, so its runner-up often routes better. Grids keep their cells (no sliding).
      const started = performance.now();
      // `raw`: the layout before the grid is put back (the grid one block), for compaction and balance.
      const tries: { name: string; layout: LayoutResult; input: LayoutInput; raw?: LayoutResult }[] = grid
        ? [...best.all.slice(0, LAYOUT_CANDIDATES), ...aside].map((c) => ({ name: c.name, layout: grid.expand(c.layout), input: c.input, raw: c.layout }))
        : [...best.all.slice(0, LAYOUT_CANDIDATES), ...aside, ...more].flatMap((c) => {
            const out = [{ name: c.name, layout: c.layout, input: c.input }];
            const s = straightenLayout(c.layout, c.input, { weight: (id) => edgeWeight(edges.find((e) => e.id === id)!) });
            if (s.moved) out.push({ name: `${c.name}+straightened`, layout: s.layout, input: c.input });
            return out;
          });
      const scored: { t: (typeof tries)[number]; score: number; q: QualityReport; routes: ReturnType<typeof routeDiagram>; sc: ReturnType<typeof sceneOf> }[] = [];
      let bestEff = quality.score;
      const consider = (t: (typeof tries)[number]) => {
        const sc = sceneOf(t.layout);
        let ours = routeDiagram({ ...sc, edges: routerEdges });
        let q = measureQuality({ ...sc, routes: ours });
        // Fan-outs as one trunk splitting (shared/trunks.ts), when that measures no worse.
        const tr = bundleFanouts({ nodes: sc.nodes, walls: [...titleWalls(sc.zones).values()], routes: ours, look: lookOf });
        if (tr.trunks) {
          const qt = measureQuality({ ...sc, routes: tr.routes });
          if (qt.score <= q.score + TRUNK_SLACK) {
            ours = tr.routes;
            q = qt;
          }
        }
        scored.push({ t, score: q.score, q, routes: ours, sc });
        // Conventional order (entry first, data last) wins a near tie.
        const eff = q.score - (t.name.includes("+roles") ? ROLE_ORDER_BONUS : 0) - (t.name.includes("+balanced") ? BALANCE_BONUS : 0) - (t.name.includes("+aside") ? ASIDE_BONUS : 0);
        if (eff < bestEff - 1e-6) {
          bestEff = eff;
          routes = new Map(ours.map((r) => [r.id, r]));
          quality = q;
          routing = "mydraw";
          layout = t.layout;
          qscene = sc;
          variant = t.name;
        }
      };
      for (const t of tries) {
        if (performance.now() - started > CANDIDATE_BUDGET_MS && t !== tries[0]) break;
        consider(t);
      }
      // The best few with the empty space closed up (shared/compact.ts: zones shrink to what they
      // hold, columns and rows slide together; a grid moves as one block), and with hubs centred over
      // their fans (shared/balance.ts), each alone and both. Kept only when the router agrees.
      {
        const gap = sp.spacing ?? 60;
        const expand = (l: LayoutResult) => (grid ? grid.expand(l) : l);
        for (const { t } of [...scored].sort((a, b) => a.score - b.score).slice(0, COMPACT_CANDIDATES)) {
          if (performance.now() - started > CANDIDATE_BUDGET_MS) break;
          const raw = t.raw ?? t.layout;
          // Compaction slides everything toward the top-left, so what it leaves off-centre (an entry
          // point over a tall zone) is centred again before it is measured.
          const compact = compactLayout(raw, t.input, { gapAlong: Math.round(gap * 1.5), gapAcross: gap });
          const cb = balanceLayout(compact, t.input);
          consider(cb.moved ? { name: `${t.name}+compact+balanced`, layout: expand(cb.layout), input: t.input, raw: cb.layout } : { name: `${t.name}+compact`, layout: expand(compact), input: t.input, raw: compact });
          const b = balanceLayout(raw, t.input);
          if (b.moved) consider({ name: `${t.name}+balanced`, layout: expand(b.layout), input: t.input, raw: b.layout });
        }
      }
      // Other layout (the "Other layout" button, spec.layoutChoice n): the n-th of the distinct
      // layouts, best first, after the chosen one; wraps around.
      const sig = (l: LayoutResult) => [...l.nodes].map(([id, b]) => `${id}:${Math.round(b.x / 20)},${Math.round(b.y / 20)}`).sort().join("|");
      const seen = new Set<string>([sig(layout)]);
      const others = [...scored].sort((a, b) => a.score - b.score).filter((c) => {
        const k = sig(c.t.layout);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      alternatives = others.length + 1;
      const n = (sp.layoutChoice ?? 0) % alternatives;
      if (n > 0) {
        const c = others[n - 1];
        routes = new Map(c.routes.map((r) => [r.id, r]));
        quality = c.q;
        layout = c.t.layout;
        qscene = c.sc;
        variant = c.t.name;
        routing = "mydraw";
      }
    }
    const choice = (sp.layoutChoice ?? 0) % alternatives;
    const { layoutChoice: _c, ...rest } = sp0;
    void _c;
    return { spec: choice ? { ...rest, layoutChoice: choice } : rest, layout, routes, quality, variant, routing, alternatives };
  };

  // The grid as given and with rows and columns swapped: the swap is kept when it is clearly cleaner.
  const tIcons = performance.now();
  let chosen = await arrange(spec);
  let swappedGrid = false;
  let swapped: DiagramSpec | null = null;
  try {
    swapped = transposeGrid(spec);
  } catch {
    swapped = null;
  }
  const candidates = [{ grid: "as given", score: Math.round(chosen.quality.score * 10) / 10, routing: chosen.routing }];
  if (swapped) {
    const alt = await arrange(swapped);
    candidates.push({ grid: "rows and columns swapped", score: Math.round(alt.quality.score * 10) / 10, routing: alt.routing });
    if (alt.quality.score < chosen.quality.score * GRID_SWAP_GAIN) {
      chosen = alt;
      swappedGrid = true;
    }
  }
  // The other flow direction (left-to-right <-> top-down) for a diagram that measures poorly: kept
  // only when clearly cleaner, and reported (`directionSwitched`) so the agent knows.
  let directionSwitched: LayoutDirection | null = null;
  const dir = spec.direction ?? "right";
  if (!spec.grid && (spec.algorithm ?? "layered") === "layered" && spec.nodes.length >= DIRECTION_MIN_NODES && (dir === "right" || dir === "down") && needsOtherDirection(chosen.quality.metrics) && !spec.keepDirection && !spec.layoutChoice) {
    const flipped: LayoutDirection = dir === "right" ? "down" : "right";
    const alt = await arrange({ ...spec, direction: flipped });
    candidates.push({ grid: `direction ${flipped}`, score: Math.round(alt.quality.score * 10) / 10, routing: alt.routing });
    if (alt.quality.score < chosen.quality.score * DIRECTION_GAIN) {
      chosen = alt;
      directionSwitched = flipped;
    }
  }
  // A graph with a clear shape (a hub with spokes, a ring, a branching tree) and nothing in the spec
  // asking for a flow (no type, algorithm, direction, zones or grid): its own layout is tried too and
  // kept when clearly cleaner (`shapeLayout`), so not every diagram comes out as a left-to-right flow.
  let shapeLayout: { shape: string; algorithm: LayoutAlgorithm } | null = null;
  if (!spec.type && !spec.algorithm && !spec.direction && !spec.grid && !spec.zones?.length && !spec.keepDirection && !spec.layoutChoice && !directionSwitched) {
    const shape = classifyGraph({ nodes: spec.nodes, edges });
    const algorithm = algorithmForShape(shape);
    if (algorithm) {
      const alt = await arrange({ ...spec, algorithm });
      candidates.push({ grid: `${shape} as ${algorithm}`, score: Math.round(alt.quality.score * 10) / 10, routing: alt.routing });
      if (alt.quality.score < chosen.quality.score * SHAPE_GAIN) {
        chosen = alt;
        shapeLayout = { shape, algorithm };
      }
    }
  }
  spec = chosen.spec;
  const tLayout = performance.now();
  let layout: LayoutResult = chosen.layout;
  // Nodes on a zone's outline (node `mount`: a gateway on the VPC edge): laid out inside the zone, now
  // centred on its side. Their arrows are routed again when drawn (the layout's routes ended inside).
  const mountedIds = new Set<string>();
  {
    const nodes = new Map(layout.nodes);
    for (const n of spec.nodes) {
      const z = n.mount ? layout.zones.get(n.mount.zone) : undefined;
      const plan = plans.get(n.id);
      const b = nodes.get(n.id) ?? (plan ? { x: 0, y: 0, width: plan.width, height: plan.height } : undefined);
      if (!n.mount || !z || !b) continue;
      const at = n.mount.at ?? 0.5;
      const c =
        n.mount.side === "top" ? { x: z.x + z.width * at, y: z.y }
        : n.mount.side === "bottom" ? { x: z.x + z.width * at, y: z.y + z.height }
        : n.mount.side === "left" ? { x: z.x, y: z.y + z.height * at }
        : { x: z.x + z.width, y: z.y + z.height * at };
      nodes.set(n.id, { ...b, x: c.x - b.width / 2, y: c.y - b.height / 2 });
      mountedIds.add(n.id);
    }
    if (mountedIds.size) {
      const all = [...nodes.values(), ...layout.zones.values()];
      const x1 = Math.min(...all.map((b) => b.x));
      const y1 = Math.min(...all.map((b) => b.y));
      const x2 = Math.max(...all.map((b) => b.x + b.width));
      const y2 = Math.max(...all.map((b) => b.y + b.height));
      layout = { ...layout, nodes, bounds: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } };
    }
  }

  // Where: given, else right of the existing content, top-aligned.
  const live = scene.filter((e) => !e.isDeleted);
  let origin: Point;
  if (spec.x !== undefined || spec.y !== undefined) origin = { x: spec.x ?? 0, y: spec.y ?? 0 };
  else if (live.length) {
    const b = boundsOf(live);
    origin = { x: b.x + b.width + PLACE_GAP, y: b.y };
  } else origin = { x: 0, y: 0 };

  const added: El[] = [];
  const files: BinaryFileData[] = [];
  let titleId: string | null = null;
  // Title block: title, subtitle and (polished) a hairline across the diagram under them.
  const titleColor = spec.titleColor ?? ((look.titleColor && resolveColor(look.titleColor)) || ink);
  const rule = (spec.titleRule ?? look.titleRule) && !!(spec.title || spec.subtitle);
  let blockWidth = layout.bounds.width;
  // Whiteboard: title and subtitle on a tinted card (drawn behind them once their size is known).
  const cardPad = look.titleCard && (spec.title || spec.subtitle) ? { x: 18, y: 12 } : null;
  const cardAt = { ...origin };
  const titleEls: El[] = [];
  if (cardPad) origin = { x: origin.x + cardPad.x, y: origin.y + cardPad.y };
  if (spec.title) {
    const [t] = convertToExcalidrawElements([
      { type: "text", x: origin.x, y: origin.y, text: spec.title, fontSize: look.title.size, fontFamily: fonts.title as never, strokeColor: titleColor },
    ]);
    added.push(t);
    titleEls.push(t);
    titleId = t.id;
    blockWidth = Math.max(blockWidth, t.width);
    origin = { x: origin.x, y: origin.y + t.height + (spec.subtitle ? 6 : rule ? 14 : 24) };
  }
  if (spec.subtitle) {
    const [t] = convertToExcalidrawElements([
      { type: "text", x: origin.x, y: origin.y, text: spec.subtitle, fontSize: look.diagramSubtitle.size, fontFamily: fonts.subtitle as never, strokeColor: readable(look.muted, st.viewBackgroundColor) },
    ]);
    added.push(t);
    titleEls.push(t);
    blockWidth = Math.max(blockWidth, t.width);
    origin = { x: origin.x, y: origin.y + t.height + (rule ? 14 : 24) };
  }
  if (cardPad && titleEls.length) {
    const b = boundsOf(titleEls);
    const [card] = convertToExcalidrawElements([
      {
        type: "rectangle",
        x: cardAt.x,
        y: cardAt.y,
        width: b.x + b.width - cardAt.x + cardPad.x,
        height: b.y + b.height - cardAt.y + cardPad.y,
        strokeColor: "#a5d8ff",
        backgroundColor: "#e7f5ff",
        fillStyle: "solid",
        strokeWidth: 1,
        roughness,
        roundness: { type: 3 },
      } as never,
    ]);
    // Behind the title texts, grouped with them.
    const g = randomId();
    const at = added.indexOf(titleEls[0]);
    added.splice(at, 0, { ...card, customData: { mydrawTitleCard: true } } as El);
    for (let i = at; i < added.length; i++) if (titleEls.includes(added[i])) added[i] = { ...added[i], groupIds: [g] } as El;
    added[at] = { ...added[at], groupIds: [g] } as El;
    origin = { x: cardAt.x, y: cardAt.y + card.height + (rule ? 14 : 28) };
  }
  if (rule) {
    const [line] = convertToExcalidrawElements([
      {
        type: "line",
        x: origin.x,
        y: origin.y,
        points: [
          [0, 0],
          [blockWidth, 0],
        ],
        strokeColor: resolveColor("slate-200") ?? "#dee2e6",
        strokeWidth: 1.5,
        roughness,
      } as never,
    ]);
    added.push({ ...line, customData: { mydrawTitleRule: true } } as El);
    origin = { x: origin.x, y: origin.y + 28 };
  }
  const before = layout.bounds;
  layout = translateLayout(layout, origin);
  const quality = chosen.quality;
  // The routes (arrows moved apart, labels on free stretches) move with the layout.
  const keptRoutes = [...chosen.routes.values()].filter((r) => !edges.some((e) => e.id === r.id && (mountedIds.has(e.from) || mountedIds.has(e.to))));
  const tidied = new Map(translateRoutes(keptRoutes, layout.bounds.x - before.x, layout.bounds.y - before.y).map((r) => [r.id, r]));

  const byId: ElMap = new Map();
  // Zones, outermost first so inner ones draw on top.
  const depths = zoneDepths(spec.zones ?? []);
  const colors = zoneColors(spec.zones ?? [], look.zonePalette);
  // Lanes of a pool (item 24): zebra fills in the spec's order.
  const poolIds = new Set((spec.zones ?? []).filter((z) => z.pool).map((z) => z.id));
  const laneIndex = new Map<string, number>();
  for (const pid of poolIds) (spec.zones ?? []).filter((z) => z.parent === pid && z.kind === "lane").forEach((z, i) => laneIndex.set(z.id, i));
  /** The nearest solid fill behind a zone: its parent's, or the parent's parent's, ..., else the canvas. */
  const zoneBackdrop = (parent: string | undefined): string => {
    for (let p = parent; p; p = (spec.zones ?? []).find((z) => z.id === p)?.parent) {
      const f = colors.get(p)?.fill;
      if (f && f !== "transparent") return f;
    }
    return st.viewBackgroundColor;
  };
  for (const z of [...(spec.zones ?? [])].sort((a, b) => depths.get(a.id)! - depths.get(b.id)!)) {
    const c0 = colors.get(z.id)!;
    const c = laneIndex.has(z.id) && !z.fill && !z.color ? { ...c0, fill: laneIndex.get(z.id)! % 2 ? "#ffffff" : "#f8f9fa" } : c0;
    const els = makeZone({
      id: z.id,
      label: z.label,
      box: layout.zones.get(z.id)!,
      stroke: c.stroke,
      fill: c.fill,
      style: c.style,
      strokeWidth: depths.get(z.id) === 0 ? look.zoneStroke.outer : look.zoneStroke.inner,
      roughness,
      fontFamily: fonts.zone,
      fontSize: look.zoneTitle.size,
      backdrop: zoneBackdrop(z.parent),
      icon: zoneIcons.get(z.id)?.image ?? null,
      locked: z.locked,
      parent: z.parent,
      ...(c.kind || z.grid || z.pool || laneIndex.has(z.id)
        ? {
            customData: {
              ...(c.kind ? { mydrawZoneKind: c.kind } : {}),
              ...(z.grid ? { mydrawGrid: z.grid } : {}),
              // Swimlanes (item 24): the pool carries its orientation, each lane its pool.
              ...(z.pool ? { mydrawPool: { orientation: z.pool } } : {}),
              ...(laneIndex.has(z.id) ? { mydrawLaneOf: z.parent } : {}),
            },
          }
        : {}),
    });
    // Polished: the zone's tint fades to a paler one at the bottom (a zone of no colour stays flat).
    // The zone's own gradient, shadow and fill pattern win.
    if (z.gradient) els[0] = { ...els[0], ...gradientPatch(els[0].customData as Loose | undefined, z.gradient) } as El;
    else if (z.gradient === undefined && !z.fillStyle && look.zoneGradient && !laneIndex.has(z.id) && HEX6.test(c.fill) && c.fill.toLowerCase() !== "#ffffff") {
      els[0] = { ...els[0], ...gradientPatch(els[0].customData as Loose | undefined, { kind: "linear", from: c.fill, to: tint(c.fill, 0.65), angle: 90 }) } as El;
    }
    if (z.fillStyle) els[0] = { ...els[0], fillStyle: z.fillStyle as never } as El;
    if (z.shadow) els[0] = { ...els[0], customData: withShadow(els[0].customData as Loose | undefined, z.shadow) } as El;
    files.push(...(zoneIcons.get(z.id)?.files ?? []));
    added.push(...els);
    byId.set(z.id, els[0]);
  }

  /** The grey second line of a node, centred at `cx` with its top at `y`, in the node's group. */
  const subtitleEl = (n: DiagramNode, cx: number, y: number, groupIds: readonly string[]): El => {
    const [t] = convertToExcalidrawElements([
      { type: "text", x: cx, y, text: n.subtitle!, fontSize: look.nodeSubtitle.size, fontFamily: fonts.nodeSub as never, strokeColor: n.textColor && !plans.get(n.id)?.icon && !plans.get(n.id)?.shape?.captionBelow ? n.textColor : readable(look.muted, plans.get(n.id)?.shape?.captionBelow || plans.get(n.id)?.icon ? zoneBackdrop(n.zone) : fillOf(n)), textAlign: "center" } as never,
    ]);
    return { ...t, x: cx - t.width / 2, groupIds: [...groupIds], customData: { mydrawSubtitleOf: n.id }, ...(opacityOf(n) !== undefined ? { opacity: opacityOf(n) } : {}) } as El;
  };

  // Nodes (created now so arrows can bind to them; added after the arrows so lines go underneath).
  const nodeEls: El[] = [];
  for (const n of spec.nodes) {
    const plan = plans.get(n.id)!;
    const box = layout.nodes.get(n.id)!;
    const data: Loose = { ...(n.data ?? {}) };
    if (n.kind) data.mydrawKind = n.kind;
    if (n.zone) data.mydrawZoneId = n.zone;
    if (n.subtitle) data.mydrawSubtitle = n.subtitle;
    if (n.badges?.length) data.mydrawBadges = n.badges;
    if (look.roleColors) data.mydrawRole = inferRole({ ...n, icon: n.icon ? (items[n.icon]?.name ?? n.icon) : undefined });
    const stroke = strokeOf(n);
    if (plan.icon || plan.shape?.captionBelow) {
      // Icon, or a drawn shape with its label underneath (person, server).
      let image: El;
      if (plan.icon) {
        image = plan.icon.image;
        files.push(...plan.icon.files);
      } else {
        const size = CAPTION_SHAPE_SIZE[plan.shape!.kind as "actor" | "server"];
        const drawn = await sketchedShape(await shapeImage(plan.shape!.kind, { ...size, stroke, fill: fillOf(n), strokeWidth: strokeWidthOf(n) }), sketchOf(n));
        image = drawn.image;
        files.push(drawn.file);
        data.mydrawShape = plan.shape!.kind;
      }
      const c = captionText(n);
      const els = makeIconNode({
        id: n.id,
        image,
        caption: captionOf(n),
        fontFamily: c.f,
        fontSize: c.size,
        strokeColor: plan.icon && cardOf(n) && n.emphasis !== "muted" ? readable(stroke, cardOf(n)!.fill) : stroke,
        x: box.x,
        y: box.y,
        width: box.width,
        customData: data,
        opacity: opacityOf(n),
        labelSide: sideOf(n),
        // On a zone's outline: an opaque backing hides the outline under the icon.
        ...(n.mount ? { mask: zoneBackdrop((spec.zones ?? []).find((z) => z.id === n.mount!.zone)?.parent) } : {}),
        // A load balancer across two AZs sits on both cells' borders: backed in its cell's colour.
        ...(straddle.has(n.id) ? { mask: colors.get(straddle.get(n.id)!)?.fill ?? zoneBackdrop(n.zone) } : {}),
        ...(plan.icon ? { stencil: { id: plan.icon.item.id, name: plan.icon.item.name }, card: cardOf(n) } : {}),
      });
      if (n.link) els[0] = { ...els[0], link: n.link } as El;
      nodeEls.push(...els);
      byId.set(n.id, els[0]);
    } else if (plan.shape) {
      // A drawn shape with its label inside (database, cloud, queue, ...).
      data.mydrawShape = plan.shape.kind;
      const drawn = await sketchedShape(await shapeImage(plan.shape.kind, { width: box.width, height: box.height, stroke, fill: fillOf(n), strokeWidth: strokeWidthOf(n) }), sketchOf(n));
      files.push(drawn.file);
      const t = labelText(n);
      const els = makeIconNode({
        id: n.id,
        image: drawn.image,
        caption: n.label ?? n.id,
        fontFamily: t.f,
        fontSize: t.size,
        strokeColor: n.emphasis === "muted" ? stroke : readable(stroke, fillOf(n)),
        x: box.x,
        y: box.y,
        labelInside: true,
        customData: data,
        opacity: opacityOf(n),
      });
      if (n.link) els[0] = { ...els[0], link: n.link } as El;
      if (n.subtitle) {
        const label = els.find((e) => e.type === "text");
        const below = label ? label.y + label.height + 3 : box.y + box.height / 2;
        els.push(subtitleEl(n, box.x + box.width / 2, below, els[0].groupIds));
      }
      // The shape image goes first: Excalidraw draws a bound label right after its container, so
      // with the container first the (filled) image would cover the label.
      const [container, image, ...rest] = els;
      nodeEls.push(image, container, ...rest);
      byId.set(n.id, container);
    } else if (n.shape === "start" || n.shape === "end") {
      // Start: a filled dot. End: a ring with a dot inside (one group, arrows bind to the ring).
      const col = n.color ?? ink;
      const ring = convertToExcalidrawElements(
        [{ type: "ellipse", id: n.id, ...box, strokeColor: col, backgroundColor: n.shape === "start" ? col : (n.fill ?? "#ffffff"), fillStyle: "solid", strokeWidth: 2, roughness } as never],
        { regenerateIds: false },
      )[0] as El;
      data.mydrawMarker = n.shape;
      const made: El[] = [{ ...ring, customData: data } as El];
      if (n.shape === "end") {
        const g = randomId();
        const r = box.width * 0.28;
        const [dot] = convertToExcalidrawElements([
          { type: "ellipse", x: box.x + box.width / 2 - r, y: box.y + box.height / 2 - r, width: r * 2, height: r * 2, strokeColor: col, backgroundColor: col, fillStyle: "solid", strokeWidth: 1, roughness } as never,
        ]);
        made[0] = { ...made[0], groupIds: [g] } as El;
        made.push({ ...dot, groupIds: [g], locked: false } as El);
      }
      nodeEls.push(...made);
      byId.set(n.id, made[0]);
    } else if (plan.entity) {
      // Entity: the box (its name as the bound label, at the top), a rule under the name, the fields.
      const t = labelText(n);
      const g = randomId();
      const stroke = strokeOf(n);
      const fill = fillOf(n);
      const made: El[] = convertToExcalidrawElements(
        [
          {
            type: "rectangle",
            id: n.id,
            ...box,
            strokeColor: stroke,
            backgroundColor: fill,
            fillStyle: "solid",
            strokeWidth: strokeWidthOf(n),
            roughness,
            roundness: { type: 3 },
            link: n.link ?? null,
            label: { text: n.label ?? n.id, fontSize: t.size, fontFamily: fonts.nodeBold as never, strokeColor: readable(stroke, fill), verticalAlign: "top" },
          } as never,
        ],
        { regenerateIds: false },
      ) as El[];
      made[0] = { ...made[0], customData: { ...data, mydrawEntity: n.fields } } as El;
      const [ruleLine] = convertToExcalidrawElements([
        { type: "line", x: box.x, y: box.y + plan.entity.header, points: [[0, 0], [box.width, 0]], strokeColor: stroke, strokeWidth: 1, roughness } as never,
      ]);
      const [list] = convertToExcalidrawElements([
        { type: "text", x: box.x + 14, y: box.y + plan.entity.header + 10, text: n.fields!.join("\n"), fontSize: plan.entity.fontSize, fontFamily: fonts.nodeSub as never, strokeColor: readable(look.muted === stroke ? ink : stroke, fill), textAlign: "left" } as never,
      ]);
      made.push(ruleLine as El, { ...list, customData: { mydrawEntityFields: n.id } } as El);
      for (let i = 0; i < made.length; i++) made[i] = { ...made[i], groupIds: [g] } as El;
      nodeEls.push(...made);
      byId.set(n.id, made[0]);
    } else {
      const shape = (n.shape ?? "rectangle") as "rectangle" | "ellipse" | "diamond";
      const t = labelText(n);
      const made: El[] = convertToExcalidrawElements(
        [
          {
            type: shape,
            id: n.id,
            ...box,
            strokeColor: stroke,
            backgroundColor: fillOf(n),
            fillStyle: "solid",
            strokeWidth: strokeWidthOf(n),
            roughness,
            roundness: shape === "ellipse" ? null : { type: 3 },
            link: n.link ?? null,
            ...(opacityOf(n) !== undefined ? { opacity: opacityOf(n) } : {}),
            label: { text: n.label ?? n.id, fontSize: t.size, fontFamily: t.f as never, strokeColor: n.textColor ?? (n.emphasis === "muted" ? stroke : readable(stroke, fillOf(n))) },
          } as never,
        ],
        { regenerateIds: false },
      );
      made[0] = { ...made[0], customData: Object.keys(data).length ? data : undefined } as El;
      if (n.subtitle) {
        // Shape, label and subtitle move together.
        const g = randomId();
        for (let i = 0; i < made.length; i++) made[i] = { ...made[i], groupIds: [g] } as El;
        const label = made.find((e) => e.type === "text");
        const below = label ? label.y + label.height + 3 : box.y + box.height / 2;
        made.push(subtitleEl(n, box.x + box.width / 2, below, [g]));
      }
      nodeEls.push(...made);
      byId.set(n.id, made[0]);
    }
  }

  // Fill pattern, gradient and border style of plain shape nodes (icon and drawn-shape nodes are images).
  // (External systems in the polished look get a dashed border unless the node says otherwise.)
  /** Polished: a primary shape node fades from its role tint to the next shade down; the node's own fill or gradient wins. */
  const gradientOfNode = (n: DiagramNode) => {
    if (n.gradient !== undefined) return n.gradient;
    const role = roleOf(n);
    if (!look.primaryGradient || n.emphasis !== "primary" || n.fill || n.fillStyle || !role) return undefined;
    const to = resolveColor(`${role.hue}-100`);
    return to && HEX6.test(role.fill) && HEX6.test(to) ? { kind: "linear" as const, from: role.fill, to, angle: 90 } : undefined;
  };
  for (const n of spec.nodes) {
    const strokeStyle = n.strokeStyle ?? (n.color === undefined ? roleOf(n)?.strokeStyle : undefined);
    const gradient = gradientOfNode(n);
    if (gradient === undefined && n.fillStyle === undefined && n.fillPattern === undefined && strokeStyle === undefined) continue;
    const i = nodeEls.findIndex((e) => e.id === n.id);
    if (i < 0 || nodeEls[i].customData?.mydrawNode) continue;
    let el = nodeEls[i] as El & Loose;
    if (n.fillStyle) el = { ...el, fillStyle: n.fillStyle as never };
    if (strokeStyle) el = { ...el, ...dashPatch(el.customData as Loose | undefined, isDashId(strokeStyle) ? strokeStyle : null, isDashId(strokeStyle) ? "dashed" : (strokeStyle as "solid" | "dashed" | "dotted")) };
    if (gradient !== undefined && canGradient(el.type)) el = { ...el, ...gradientPatch(el.customData as Loose | undefined, gradient) };
    if (n.fillPattern && takesPattern(el.type)) el = { ...el, customData: withPattern(el.customData as Loose | undefined, { ...patternOf(el as never), ...n.fillPattern }) };
    nodeEls[i] = el as El;
    byId.set(n.id, nodeEls[i]);
  }

  // Text outlines (halo) on a node's label.
  for (const n of spec.nodes) {
    if (!n.textOutline) continue;
    const container = byId.get(n.id);
    if (!container) continue;
    for (let i = 0; i < nodeEls.length; i++) {
      const el = nodeEls[i] as El & { containerId?: string | null };
      if (el.type === "text" && el.containerId === container.id) nodeEls[i] = { ...el, customData: withOutline(el.customData as Loose | undefined, n.textOutline) } as El;
    }
  }

  // Shadows: a node's own, else the diagram's, else the look's (polished: soft, lifted for primary
  // nodes). Icon and drawn-shape nodes carry it on their image.
  for (const n of spec.nodes) {
    const sh = n.shadow !== undefined ? n.shadow : spec.shadow !== undefined ? spec.shadow : defaultShadow(n);
    if (!sh) continue;
    const container = byId.get(n.id);
    if (!container) continue;
    const g = container.groupIds[0];
    const onImage = container.customData?.mydrawNode === "icon" && !container.customData?.mydrawCard;
    const i = onImage && g ? nodeEls.findIndex((e) => e.type === "image" && e.groupIds[0] === g) : nodeEls.findIndex((e) => e.id === container.id);
    if (i < 0) continue;
    nodeEls[i] = { ...nodeEls[i], customData: withShadow(nodeEls[i].customData as Loose | undefined, sh) } as El;
    if (nodeEls[i].id === container.id) byId.set(n.id, nodeEls[i]);
  }

  // Arrows: colour, dash, width, opacity and arrowheads from the edge, its kind and the look.
  const kinds = kindStyles(edges.map((e) => e.kind), spec.kinds);
  const arrowEls: El[] = [];
  const boundTo = new Map<string, { id: string; type: "arrow" }[]>();
  for (const e of edges) {
    const a = byId.get(e.from)!;
    const b = byId.get(e.to)!;
    const L = edgeLook(e, look, kinds, ink);
    // Side links (secondary or dotted) as curves in looks that say so (whiteboard), unless the edge or spec names a routing.
    const side = (e.weight ?? (e.kind ? kinds.get(e.kind)?.weight : undefined)) === "secondary" || L.style === "dotted";
    const routing: Routing = e.routing ?? spec.routing ?? (look.secondaryRouting && side ? look.secondaryRouting : defaultRouting(spec.algorithm));
    const given = layout.orthogonal && routing === "elbow" ? tidied.get(e.id!) : undefined;
    const sk: Loose = {
      type: "arrow",
      id: e.id,
      strokeColor: L.color,
      strokeWidth: L.width,
      ...dashPatch(e.kind ? { mydrawKind: e.kind } : null, isDashId(L.style) ? L.style : null, isDashId(L.style) ? "dashed" : (L.style as "solid" | "dashed" | "dotted")),
      opacity: L.opacity,
      roughness,
      startArrowhead: L.startArrowhead,
      endArrowhead: L.endArrowhead,
      // Labels in the arrow's colour, darkened when it is too light to read (orange, lime).
      ...(e.label ? { label: { text: e.label, fontSize: e.labelSize ?? look.edgeLabel.size, fontFamily: fonts.edge, strokeColor: readable(L.color, st.viewBackgroundColor) } } : {}),
    };
    // Look dark: the main path glows unless the edge says otherwise.
    const glow = e.shadow === undefined && look.edgeGlow && e.weight === "primary" ? (resolveShadowInput("glow") ?? undefined) : undefined;
    if (e.shadow || glow) sk.customData = withShadow(sk.customData as Loose | undefined, (e.shadow ?? glow)!);
    // Line jump at crossings: the edge's own, else the diagram's (item 26).
    const jump = e.jump !== undefined ? e.jump : spec.jump;
    // An edge's own null = never jump (also with line jumps at every crossing on).
    if (jump) sk.customData = withJump(sk.customData, jump);
    else if (e.jump === null) sk.customData = withNoJump(sk.customData);
    // Flow animation: the edge's own, else its kind's (item 27); it forces a dash on a solid arrow.
    const flow = e.flow !== undefined ? e.flow : e.kind ? kinds.get(e.kind)?.flow : undefined;
    if (flow) Object.assign(sk, flowPatch({ strokeStyle: sk.strokeStyle as string | undefined, customData: sk.customData }, flow));
    arrowEls.push(...connectorElements(sk, a, b, routing, given?.points, given?.label?.center));
    for (const id of [a.id, b.id]) boundTo.set(id, [...(boundTo.get(id) ?? []), { id: e.id!, type: "arrow" }]);
  }
  const withArrows = (el: El) => {
    const refs = boundTo.get(el.id);
    return refs ? ({ ...el, boundElements: [...(el.boundElements ?? []), ...refs] } as El) : el;
  };
  // Loops: an arrow leaving the node's top edge and coming back on its right side.
  for (const e of selfLoops) {
    const a = byId.get(e.from);
    if (!a) continue;
    const L = edgeLook(e, look, kinds, ink);
    const x1 = a.x + a.width * 0.7;
    const y1 = a.y;
    const x2 = a.x + a.width;
    const y2 = a.y + a.height * 0.3;
    const reach = 34;
    const sk: Loose = {
      type: "arrow",
      id: e.id,
      x: x1,
      y: y1,
      points: [[0, 0], [reach * 0.4, -reach], [x2 - x1 + reach, y2 - y1 - reach * 0.4], [x2 - x1, y2 - y1]],
      strokeColor: L.color,
      strokeWidth: L.width,
      opacity: L.opacity,
      roughness,
      roundness: { type: 2 },
      startArrowhead: L.startArrowhead,
      endArrowhead: L.endArrowhead,
      startBinding: { elementId: a.id, focus: 0, gap: 2 },
      endBinding: { elementId: a.id, focus: 0, gap: 2 },
      customData: { mydrawSelfLoop: true, ...(e.kind ? { mydrawKind: e.kind } : {}) },
      ...(e.label ? { label: { text: e.label, fontSize: e.labelSize ?? look.edgeLabel.size, fontFamily: fonts.edge, strokeColor: readable(L.color, st.viewBackgroundColor) } } : {}),
    };
    const made = convertToExcalidrawElements([sk as never], { regenerateIds: false }) as El[];
    // The converter re-bases the points; keep the loop where it was drawn.
    made[0] = { ...made[0], x: x1, y: y1, points: sk.points, customData: sk.customData, startBinding: sk.startBinding, endBinding: sk.endBinding } as El;
    arrowEls.push(...made);
    boundTo.set(a.id, [...(boundTo.get(a.id) ?? []), { id: e.id!, type: "arrow" }]);
  }
  for (let i = 0; i < added.length; i++) added[i] = withArrows(added[i]);
  // Timeline: the axis (an arrow to the right), a dot where each event sits on it and a stem to its card.
  if (layout.axis) {
    const ax = layout.axis;
    const axisColor = resolveColor("slate-400") ?? look.muted;
    const [line] = convertToExcalidrawElements([
      { type: "arrow", x: ax.x1, y: ax.y, points: [[0, 0], [ax.x2 - ax.x1, 0]], strokeColor: axisColor, strokeWidth: 3, roughness, endArrowhead: "triangle", startArrowhead: null } as never,
    ]);
    added.push({ ...line, customData: { mydrawTimelineAxis: true } } as El);
    for (const t of ax.ticks) {
      const card = layout.nodes.get(t.node);
      const node = spec.nodes.find((n) => n.id === t.node);
      if (!card || !node) continue;
      const col = strokeOf(node);
      const cardEdge = t.above ? card.y + card.height : card.y;
      const [stem] = convertToExcalidrawElements([
        { type: "line", x: t.x, y: ax.y, points: [[0, 0], [0, cardEdge - ax.y]], strokeColor: col, strokeWidth: 1.5, strokeStyle: "dotted", roughness } as never,
      ]);
      const [dot] = convertToExcalidrawElements([
        { type: "ellipse", x: t.x - 7, y: ax.y - 7, width: 14, height: 14, strokeColor: "#ffffff", backgroundColor: col, fillStyle: "solid", strokeWidth: 2, roughness } as never,
      ]);
      added.push({ ...stem, customData: { mydrawTimelineStem: t.node } } as El, { ...dot, customData: { mydrawTimelineTick: t.node } } as El);
    }
  }
  added.push(...arrowEls, ...nodeEls.map(withArrows));

  // Numbered flow: a badge on each stepped arrow, near its start (it covers the line, so it reads
  // as part of the arrow), in the arrow's colour.
  const contentBottom = boundsOf(added);
  for (const e of edges) {
    if (!e.step) continue;
    const arrow = arrowEls.find((a) => a.id === e.id) as (El & { points: readonly (readonly [number, number])[] }) | undefined;
    if (!arrow) continue;
    const pts = arrow.points.map(([px, py]) => ({ x: arrow.x + px, y: arrow.y + py }));
    added.push(...stepBadge(e.step, pointAlong(pts, BADGE_OFFSET), arrow.strokeColor, fonts.edge, { mydrawStepOf: e.id! }));
  }
  // Labels at the arrow ends (item 25): ports, interfaces, cardinality.
  if (edges.some((e) => e.fromLabel || e.toLabel)) {
    const map = new Map(added.map((el) => [el.id, el]));
    for (const e of edges) {
      const arrow = map.get(e.id!);
      if (!arrow) continue;
      for (const [end, text] of [["start", e.fromLabel], ["end", e.toLabel]] as const) {
        if (!text) continue;
        const r = setEndLabel(arrow, end, text, map, st, { fontFamily: fonts.edge, fontSize: Math.max(11, look.edgeLabel.size - 2) });
        for (const el of r.added) {
          added.push(el);
          map.set(el.id, el);
        }
      }
    }
  }

  let legend: El[] = [];
  // Polished: a legend by default once there are two or more roles or arrow kinds to explain
  // (`legend: false` turns it off).
  const autoLegend =
    spec.legend === undefined &&
    look.autoLegend &&
    (new Set(spec.nodes.filter((n) => n.emphasis !== "muted").map((n) => roleOf(n)?.title)).size >= 2 || new Set(edges.map((e) => e.kind).filter(Boolean)).size >= 2);
  if (spec.legend || autoLegend) {
    try {
      legend = buildLegend(added, {
        title: typeof spec.legend === "string" ? spec.legend : "Legend",
        fontFamily: font,
        roughness,
        ink,
        icons: spec.legendIcons,
      });
      const sh = resolveShadowInput(look.legendShadow);
      if (sh && legend[0]) legend[0] = { ...legend[0], customData: withShadow(legend[0].customData as Loose | undefined, sh) } as El;
      added.push(...legend);
    } catch (e) {
      // An empty legend must not throw away the whole diagram (and an automatic one just isn't drawn).
      if (!autoLegend) warnings.push(`no legend drawn: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // What the steps do: badge + text rows under the diagram, left-aligned (the legend is on the right).
  if (spec.steps?.length) {
    const colors = new Map(edges.filter((e) => e.step).map((e) => [e.step!, (arrowEls.find((a) => a.id === e.id) as El | undefined)?.strokeColor ?? ink]));
    const g = randomId();
    let y = contentBottom.y + contentBottom.height + 40;
    const x = contentBottom.x;
    const rows: El[] = [];
    spec.steps.forEach((text, i) => {
      if (!text) return;
      const [t] = convertToExcalidrawElements([{ type: "text", x: x + 36, y, text, fontSize: look.caption.size + 1, fontFamily: fonts.caption as never, strokeColor: ink }]);
      rows.push(...stepBadge(i + 1, { x: x + 12, y: y + t.height / 2 }, colors.get(i + 1) ?? ink, fonts.edge), t);
      y += Math.max(t.height, 24) + 10;
    });
    added.push(...rows.map((el) => ({ ...el, groupIds: [...el.groupIds, g], customData: { ...(el.customData ?? {}), mydrawSteps: true } }) as El));
  }

  // Paper (whiteboard grid, dots): one locked image behind everything, part of the drawing and its exports.
  const paperKind = spec.paper ?? look.paper ?? "none";
  if (paperKind !== "none" && added.length) {
    const box = paperBox(boundsOf(added));
    const svg = paperSvg({ ...box, kind: paperKind, ...(paperKind === "dark" ? { size: 24 } : {}), background: paperKind === "dark" ? (look.backdrop ?? undefined) : st.viewBackgroundColor });
    const fileId = (await sha1Text(svg)) as FileId;
    const now = Date.now();
    const [img] = convertToExcalidrawElements([{ type: "image", fileId, x: box.x, y: box.y, width: box.width, height: box.height }]);
    files.push({ id: fileId, dataURL: svgToDataURL(svg) as DataURL, mimeType: TRUE_COLOR_SVG_MIME, created: now, lastRetrieved: now });
    added.unshift({ ...img, status: "saved", roughness: 0, locked: true, customData: { [PAPER_KEY]: paperKind } } as El);
  }

  // The diagram remembers its spec (on its first element) and every element its diagram id, so
  // get_diagram_spec can return it and build_diagram {replace} can rebuild it cleanly.
  const diagramId = opts.diagramId ?? `dgm-${randomId()}`;
  const stored = storableSpec(withoutPreset(withoutC4(spec, authored), presetTrace));
  for (let i = 0; i < added.length; i++) {
    added[i] = { ...added[i], customData: { ...(added[i].customData ?? {}), mydrawDiagram: diagramId, ...(i === 0 ? { mydrawDiagramSpec: stored } : {}) } } as El;
  }

  const pages = spec.views?.length ? framedViews(added, spec, edges) : null;
  if (pages) {
    added.length = 0;
    // The page frames belong to the diagram too (a rebuild removes them).
    added.push(...pages.elements.map((e) => (e.type === "frame" ? ({ ...e, customData: { ...(e.customData ?? {}), mydrawDiagram: diagramId } } as El) : e)));
  }

  return {
    added,
    files,
    result: {
      nodes: spec.nodes.map((n) => n.id),
      zones: (spec.zones ?? []).map((z) => z.id),
      edges: edges.map((e) => e.id),
      title: titleId,
      legend: legend[0]?.id ?? null,
      diagram: diagramId,
      ...(pages ? { pages: pages.names } : {}),
      bounds: boundsOf(added),
      quality: { ...qualitySummary({ quality, variant: chosen.variant }), routing: chosen.routing, ...(candidates.length > 1 ? { candidates } : {}), ...(swappedGrid ? { gridSwapped: true } : {}), ...(directionSwitched ? { directionSwitched } : {}), ...(shapeLayout ? { shapeLayout } : {}), layouts: chosen.alternatives, layoutChoice: spec.layoutChoice ?? 0 },
      ...(emphasis.primary.length || emphasis.secondary.length ? { emphasis } : {}),
      timings: { icons: Math.round(tIcons - t0), layout: Math.round(tLayout - tIcons), draw: Math.round(performance.now() - tLayout) },
      design: designSummary(designCheck(added as unknown as DesignEl[], { background: st.viewBackgroundColor, familyOf: fontNameById, type: spec.type ?? "architecture" })),
      ...(spec.type ? { type: spec.type, presetApplied: [...presetTrace.top.filter((k) => !k.startsWith("__")), ...(presetTrace.nodes.size ? [`${presetTrace.nodes.size} node styles`] : [])] } : {}),
      warnings: warnings.length ? warnings : undefined,
    },
  };
}

// ---------- stored spec ----------

/**
 * The spec as it is kept in the drawing (and returned by get_diagram_spec): what the caller wrote,
 * without the zones a grid adds (made again from the grid), the zone of grid nodes (their `cell`
 * says it) and the position (a rebuild keeps the diagram where it is).
 */
export function storableSpec(spec: DiagramSpec): DiagramSpec {
  const { x: _x, y: _y, ...rest } = spec;
  void _x;
  void _y;
  return JSON.parse(
    JSON.stringify({
      ...rest,
      zones: spec.zones?.filter((z) => !z.grid),
      nodes: spec.nodes.map((n) => (n.cell ? { ...n, zone: undefined } : n)),
    }),
  ) as DiagramSpec;
}

/** Diagrams built by build_diagram in a scene: id -> {spec, elements}. */
export function diagramsIn(scene: readonly El[]): Map<string, { spec: DiagramSpec | null; elements: El[] }> {
  const out = new Map<string, { spec: DiagramSpec | null; elements: El[] }>();
  for (const el of scene) {
    const id = el.customData?.mydrawDiagram;
    if (el.isDeleted || typeof id !== "string") continue;
    const d = out.get(id) ?? { spec: null, elements: [] };
    d.elements.push(el);
    if (!d.spec && el.customData?.mydrawDiagramSpec) d.spec = el.customData.mydrawDiagramSpec as DiagramSpec;
    out.set(id, d);
  }
  return out;
}

// ---------- views (pages) ----------

const VIEW_FRAME_PAD = 40;
const VIEW_GAP = 120;

/**
 * The built diagram as page frames: the whole diagram first, then one copy per view below it, in
 * which arrows outside the view (and nodes no kept arrow touches) are faded. Copies get new ids;
 * customData references (zone membership, subtitles, step badges) follow them.
 */
function framedViews(built: readonly El[], spec: DiagramSpec, edges: readonly DiagramEdge[]): { elements: El[]; names: string[] } {
  const base = boundsOf(built);
  const pageStep = base.height + VIEW_FRAME_PAD * 2 + VIEW_GAP;
  const frame = (name: string, dy: number, els: readonly El[]): El[] => {
    const frameId = randomId();
    const [f] = convertToExcalidrawElements(
      [{ type: "frame", id: frameId, x: base.x - VIEW_FRAME_PAD, y: base.y + dy - VIEW_FRAME_PAD, width: base.width + VIEW_FRAME_PAD * 2, height: base.height + VIEW_FRAME_PAD * 2, name, children: [] } as never],
      { regenerateIds: false },
    );
    return [...els.map((e) => ({ ...e, frameId }) as El), f as El];
  };

  // Which node or edge each element belongs to.
  const nodeIds = new Set(spec.nodes.map((n) => n.id));
  const edgeIds = new Set(edges.map((e) => e.id!));
  const nodeOfGroup = new Map<string, string>();
  for (const el of built) if (nodeIds.has(el.id) && el.groupIds[0]) nodeOfGroup.set(el.groupIds[0], el.id);
  const ownerOf = (el: El): string | undefined => {
    if (nodeIds.has(el.id) || edgeIds.has(el.id)) return el.id;
    const container = (el as El & { containerId?: string | null }).containerId;
    if (container && (nodeIds.has(container) || edgeIds.has(container))) return container;
    const stepOf = el.customData?.mydrawStepOf;
    if (typeof stepOf === "string") return stepOf;
    const endOf = endLabelRef(el);
    if (endOf) return endOf.arrow;
    if (el.customData?.mydrawSteps || el.customData?.mydrawLegend) return undefined;
    for (const g of el.groupIds) if (nodeOfGroup.has(g)) return nodeOfGroup.get(g);
    return undefined;
  };

  const elements = frame(spec.title ?? "Overview", 0, built);
  const names = [spec.title ?? "Overview"];
  spec.views!.forEach((v, i) => {
    const filtered = !!(v.kinds?.length || v.weights?.length || v.steps);
    const keptEdges = new Set(
      edges
        .filter((e) => !filtered || (e.kind && v.kinds?.includes(e.kind)) || v.weights?.includes(e.weight ?? "normal") || (v.steps && e.step))
        .map((e) => e.id!),
    );
    const keptNodes = new Set(v.nodes ?? []);
    for (const e of edges) if (keptEdges.has(e.id!)) keptNodes.add(e.from).add(e.to);
    const dy = pageStep * (i + 1);
    const copy = cloneForInsert(built as never) as unknown as El[];
    const idMap = new Map(built.map((el, k) => [el.id, copy[k].id]));
    const moved = copy.map((el, k) => {
      const orig = built[k];
      const owner = ownerOf(orig);
      const faded = owner !== undefined && !(edgeIds.has(owner) ? keptEdges.has(owner) : keptNodes.has(owner));
      const remap = (val: unknown) => (typeof val === "string" && idMap.has(val) ? idMap.get(val) : val);
      const data = el.customData
        ? Object.fromEntries(
            Object.entries(el.customData).map(([key, val]) => [key, key === END_LABEL_KEY && val && typeof val === "object" ? { ...(val as Loose), arrow: remap((val as Loose).arrow) } : remap(val)]),
          )
        : el.customData;
      return { ...el, y: el.y + dy, customData: data, ...(faded ? { opacity: Math.min(el.opacity, 18) } : {}) } as El;
    });
    elements.push(...frame(v.name, dy, moved));
    names.push(v.name);
  });
  return { elements, names };
}

// ---------- numbered steps ----------

/** A round badge with a step number, centred at `c`, grouped (customData.mydrawStep = n). */
export function stepBadge(n: number, c: Point, color: string, fontFamily: number, data: Loose = {}): El[] {
  const d = 22;
  const [circle, text] = convertToExcalidrawElements([
    { type: "ellipse", x: c.x - d / 2, y: c.y - d / 2, width: d, height: d, strokeColor: color, backgroundColor: color, fillStyle: "solid", strokeWidth: 1, roughness: 0 } as never,
    { type: "text", x: c.x, y: c.y, text: String(n), fontSize: 13, fontFamily: fontFamily as never, strokeColor: "#ffffff", textAlign: "center" } as never,
  ]);
  const g = randomId();
  const custom = { ...data, mydrawStep: n };
  return [
    { ...circle, groupIds: [g], customData: custom } as El,
    { ...text, x: c.x - text.width / 2, y: c.y - text.height / 2, groupIds: [g], customData: custom } as El,
  ];
}

// ---------- legend ----------

interface LegendEntry {
  label: string;
  sample: (x: number, y: number) => El[];
}

/** Which icons get a legend row: auto = only icons with a kind or without a caption (a captioned icon explains itself). */
export type LegendIcons = "auto" | "all" | "none";
export const LEGEND_ICONS: readonly LegendIcons[] = ["auto", "all", "none"];
/** More rows than this go in two columns. */
export const LEGEND_ROWS_PER_COLUMN = 8;

/**
 * A legend for `elements`: one row per arrow kind, shape kind and node role, and per icon (by kind
 * or stencil name) as `icons` says. Placed in an empty corner, else beside or under the elements (whichever keeps the page nearer 16:10), as one group
 * (customData.mydrawLegend). Long legends use two columns.
 */
export function buildLegend(
  elements: readonly El[],
  o: { title: string; fontFamily: number; roughness: number; ink: string; x?: number; y?: number; icons?: LegendIcons },
): El[] {
  const live = elements.filter((e) => !e.isDeleted && !e.customData?.mydrawLegend);
  const map: ElMap = new Map(live.map((e) => [e.id, e]));
  const entries = new Map<string, LegendEntry>();
  /** Icon rows left out by `icons: auto`, used when nothing else would be in the legend. */
  const skippedIcons = new Map<string, LegendEntry>();
  const iconMode = o.icons ?? "auto";
  const ROW = 40;
  for (const el of live) {
    const kind = el.customData?.mydrawKind as string | undefined;
    if (isIconNode(el)) {
      if (iconMode === "none") continue;
      const img = iconImageOf(el, map);
      const name = kind ?? (el.customData?.mydrawStencil as { name?: string } | undefined)?.name;
      if (!img || !name || entries.has(`i:${name}`)) continue;
      // Drawn shapes (cylinder, cloud, ...) are not icons: their role colours go in the role rows.
      if (el.customData?.mydrawShape && !kind) continue;
      const captioned = !!(boundTextOf(el, map) as (El & { text?: string }) | undefined)?.text?.trim();
      const target = iconMode === "auto" && captioned && !kind ? skippedIcons : entries;
      if (target.has(`i:${name}`)) continue;
      target.set(`i:${name}`, {
        label: name,
        sample: (x, y) => {
          const k = 30 / Math.max(img.width, img.height);
          const w = img.width * k;
          const h = img.height * k;
          return [{ ...img, id: randomId(), x: x + (48 - w) / 2, y: y + (ROW - h) / 2, width: w, height: h, groupIds: [], locked: false } as El];
        },
      });
      continue;
    }
    if (kind && isLinear(el)) {
      if (entries.has(`a:${kind}`)) continue;
      const a = el as El & Loose;
      entries.set(`a:${kind}`, {
        label: kind,
        sample: (x, y) =>
          convertToExcalidrawElements([
            {
              type: el.type as "arrow",
              x,
              y: y + ROW / 2,
              points: [
                [0, 0],
                [48, 0],
              ],
              strokeColor: el.strokeColor,
              strokeWidth: el.strokeWidth,
              strokeStyle: el.strokeStyle,
              roughness: o.roughness,
              ...(el.type === "arrow" ? { startArrowhead: a.startArrowhead ?? null, endArrowhead: a.endArrowhead ?? null } : {}),
            } as never,
          ]),
      });
    } else if (kind && (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") && !isZone(el)) {
      if (entries.has(`s:${kind}`)) continue;
      entries.set(`s:${kind}`, {
        label: kind,
        sample: (x, y) =>
          convertToExcalidrawElements([
            {
              type: el.type as "rectangle",
              x: x + 6,
              y: y + 8,
              width: 36,
              height: ROW - 16,
              strokeColor: el.strokeColor,
              backgroundColor: el.backgroundColor,
              fillStyle: el.fillStyle,
              strokeWidth: el.strokeWidth,
              roughness: o.roughness,
              roundness: el.roundness,
            } as never,
          ]),
      });
    }
  }
  // Polished diagrams: one row per node role (colour swatch), when there are two or more roles and
  // the shapes carry no kinds of their own.
  const roles = new Map<string, El>();
  for (const el of live) {
    const role = el.customData?.mydrawRole;
    // Icon nodes (cards included) say what they are with their icon and caption: the card's tint
    // is decoration, so only shape nodes need a colour key.
    const icon = el.customData?.mydrawNode === "icon" && !el.customData?.mydrawShape;
    if (isNodeRole(role) && !icon && !el.customData?.mydrawKind && (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") && !isZone(el) && !roles.has(role)) roles.set(role, el);
  }
  if (roles.size >= 2) {
    // Roles that look alike (fill and border hard to tell apart) share a row: "Users / entry / Services".
    const rows: { titles: string[]; role: string; el: El }[] = [];
    const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const near = (a: string, b: string, limit: number) => /^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b) ? Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i])) < limit : a === b;
    for (const [role, el] of roles) {
      const st = ROLE_STYLES[role as keyof typeof ROLE_STYLES];
      const row = rows.find((r) => {
        const o = ROLE_STYLES[r.role as keyof typeof ROLE_STYLES];
        return (o.strokeStyle ?? "") === (st.strokeStyle ?? "") && near(o.fill, st.fill, 14) && near(o.stroke, st.stroke, 55);
      });
      if (row) row.titles.push(st.title);
      else rows.push({ titles: [st.title], role, el });
    }
    for (const { titles, role, el } of rows) {
      const st = ROLE_STYLES[role as keyof typeof ROLE_STYLES];
      entries.set(`r:${role}`, {
        label: titles.join(" / "),
        sample: (x, y) =>
          convertToExcalidrawElements([
            { type: "rectangle", x: x + 6, y: y + 8, width: 36, height: ROW - 16, strokeColor: st.stroke, backgroundColor: st.fill, fillStyle: "solid", strokeWidth: el.strokeWidth, strokeStyle: st.strokeStyle ?? "solid", roughness: o.roughness, roundness: { type: 3 } } as never,
          ]),
      });
    }
  }
  // Many icon types make a legend as long as the diagram, and every icon has its caption anyway:
  // then the legend lists only the kinds (arrows and shapes).
  const iconKeys = [...entries.keys()].filter((k) => k.startsWith("i:"));
  if (iconKeys.length > MAX_LEGEND_ICONS && entries.size > iconKeys.length) for (const k of iconKeys) entries.delete(k);
  // Only captioned icons: list them after all rather than refusing.
  if (!entries.size) for (const [k, v] of [...skippedIcons].slice(0, MAX_LEGEND_ICONS)) entries.set(k, v);
  if (!entries.size) {
    throw new Error("nothing for a legend: no icons, and no shapes or arrows with a kind (set kind on nodes/edges, or data.mydrawKind)");
  }

  const pad = 16;
  const SAMPLE = 48 + 12;
  const COL_GAP = 24;
  const title = measureText(o.title, ZONE_FONT_SIZE, o.fontFamily);
  const list = [...entries.values()];
  const labels = list.map((e) => measureText(e.label, CAPTION_FONT_SIZE, o.fontFamily));
  /** The legend's size with `columns` columns. */
  const shape = (columns: number) => {
    const perColumn = Math.ceil(list.length / columns);
    const colWidths = Array.from({ length: columns }, (_, c) => Math.max(0, ...labels.slice(c * perColumn, (c + 1) * perColumn).map((l) => SAMPLE + l.width)));
    const width = Math.max(title.width, colWidths.reduce((s, w) => s + w, 0) + COL_GAP * (columns - 1)) + pad * 2;
    const height = pad + title.height + 8 + perColumn * ROW + pad / 2;
    return { columns, perColumn, colWidths, width, height };
  };
  let dims = shape(list.length > LEGEND_ROWS_PER_COLUMN ? 2 : 1);
  let x = o.x;
  let y = o.y;
  if (x === undefined || y === undefined) {
    const b = live.length ? boundsOf(live) : { x: 0, y: 0, width: 0, height: 0 };
    const tall = dims;
    // Below the diagram it reads as a key strip: as many columns as fit its width (at most 4).
    let wide = tall;
    for (let c = Math.min(4, list.length); c > tall.columns; c--) {
      const d = shape(c);
      if (d.width <= Math.max(b.width, tall.width)) {
        wide = d;
        break;
      }
    }
    // An empty corner inside the diagram when there is one (shared/freeSpot.ts).
    const spotFor = (d: typeof dims) =>
      o.x === undefined && o.y === undefined && live.length
        ? freeSpot({
            bounds: b,
            boxes: live.filter((e) => !isLinear(e)).map((e) => ({ x: e.x, y: e.y, width: e.width, height: e.height })),
            segments: live.filter(isLinear).flatMap((e) => {
              const pts = ((e as El & { points?: readonly (readonly [number, number])[] }).points ?? []).map(([px, py]) => ({ x: e.x + px, y: e.y + py }));
              return pts.slice(1).map((q, i) => [pts[i], q] as const);
            }),
            width: d.width,
            height: d.height,
            margin: 32,
            reach: 120,
          })
        : null;
    let spot = spotFor(tall);
    if (!spot && wide !== tall) {
      spot = spotFor(wide);
      if (spot) dims = wide;
    }
    if (spot) {
      x ??= spot.x;
      y ??= spot.y;
    } else {
      // Else beside the diagram (a column, level with its bottom) or under it (a strip, left-aligned):
      // whichever keeps the whole closer to a 16:10 page.
      const GAP = 32;
      const fit = (w: number, h: number) => Math.abs(Math.log(Math.max(w, 1) / Math.max(h, 1) / 1.6));
      const right = fit(b.width + GAP + tall.width, Math.max(b.height, tall.height));
      const below = fit(Math.max(b.width, wide.width), b.height + GAP + wide.height);
      if (right < below) {
        dims = tall;
        x ??= b.x + b.width + GAP;
        y ??= b.y + Math.max(0, b.height - tall.height);
      } else {
        dims = wide;
        x ??= b.x;
        y ??= b.y + b.height + GAP;
      }
    }
  }
  const { perColumn, colWidths, width, height } = dims;
  const out: El[] = [];
  out.push(
    ...convertToExcalidrawElements([
      {
        type: "rectangle",
        x,
        y,
        width,
        height,
        strokeColor: "#868e96",
        backgroundColor: "#ffffff",
        fillStyle: "solid",
        strokeWidth: 1,
        roughness: o.roughness,
        roundness: { type: 3 },
      } as never,
      { type: "text", x: x + pad, y: y + pad, text: o.title, fontSize: ZONE_FONT_SIZE, fontFamily: o.fontFamily as never, strokeColor: o.ink },
    ]),
  );
  const top = y + pad + title.height + 8;
  list.forEach((e, i) => {
    const col = Math.floor(i / perColumn);
    const colX = x! + pad + colWidths.slice(0, col).reduce((s, w) => s + w + COL_GAP, 0);
    const rowY = top + (i % perColumn) * ROW;
    out.push(...e.sample(colX, rowY));
    out.push(
      ...convertToExcalidrawElements([
        {
          type: "text",
          x: colX + SAMPLE,
          y: rowY + (ROW - labels[i].height) / 2,
          text: e.label,
          fontSize: CAPTION_FONT_SIZE,
          fontFamily: o.fontFamily as never,
          strokeColor: o.ink,
        },
      ]),
    );
  });
  const g = randomId();
  return out.map((el) => ({ ...el, groupIds: [g], customData: { ...(el.customData ?? {}), mydrawLegend: true } }) as El);
}

// ---------- auto layout of existing elements ----------

interface Unit {
  id: string;
  /** Element arrows bind to when its box is the unit's box (shape, icon node, zone). */
  main: El | null;
  members: El[];
  box: Box;
  zone?: string;
  /** Pinned (shared/pin.ts): automation keeps it where it is. */
  pinned: boolean;
}

/**
 * Re-layout existing elements with ELK: nodes (shapes, icon nodes, groups) and zones, using the
 * arrows between them as edges. The result keeps the current top-left corner. Returns the changed
 * elements (one commit) and a summary.
 */
/** What a layout or tidy works on: units (nodes and groups), zones, the arrows between units, and
 *  free text (notes) that stays with the unit it sits next to. */
interface Collected {
  live: El[];
  map: ElMap;
  units: Unit[];
  zones: El[];
  zoneIds: Set<string>;
  owner: Map<string, string>;
  edges: { id: string; from: string; to: string; arrow: El }[];
}

function collectUnits(scene: readonly El[], ids: string[] | undefined): Collected {
  const live = scene.filter((e) => !e.isDeleted);
  const map: ElMap = new Map(live.map((e) => [e.id, e]));
  let scope = live;
  if (ids?.length) {
    const want = new Set<string>();
    for (const id of ids) {
      const el = map.get(id);
      if (!el) throw new Error(`no element with id "${id}"`);
      want.add(id);
      if (isZone(el)) for (const m of live) if (zoneOf(m) && isInside(m, id, map)) want.add(m.id);
    }
    const groups = new Set(live.filter((e) => want.has(e.id)).map((e) => e.groupIds.at(-1)).filter(Boolean));
    scope = live.filter((e) => want.has(e.id) || e.groupIds.some((g) => groups.has(g)));
  }

  // Zones.
  const zones = scope.filter(isZone);
  const zoneIds = new Set(zones.map((z) => z.id));
  const owner = new Map<string, string>(); // element id -> unit id
  const units: Unit[] = [];
  const handled = new Set<string>();
  for (const z of zones) {
    handled.add(z.id);
    owner.set(z.id, z.id);
    const title = zoneTitleOf(z, map);
    if (title) handled.add(title.id);
  }
  // Nodes: outermost group (incl. icon nodes) or single element.
  const skip = (el: El) =>
    handled.has(el.id) ||
    isLinear(el) ||
    el.type === "frame" ||
    el.type === "magicframe" ||
    !!el.frameId ||
    !!el.customData?.mydrawLegend ||
    (el.type === "text" && !!(el as El & Loose).containerId);
  const byGroup = new Map<string, El[]>();
  const loose: El[] = [];
  for (const el of scope) {
    if (skip(el)) continue;
    const g = el.groupIds.at(-1);
    if (g) byGroup.set(g, [...(byGroup.get(g) ?? []), el]);
    else if (el.type === "text") loose.push(el);
    else {
      units.push({ id: el.id, main: el, members: [el], box: boxOf(el), zone: zoneIn(el, zoneIds), pinned: heldInScene([el], map) });
      owner.set(el.id, el.id);
    }
  }
  for (const [g, members] of byGroup) {
    if (members.some((m) => isZone(m))) continue;
    const node = members.find(isIconNode);
    const all = live.filter((e) => e.groupIds.includes(g) && !isLinear(e));
    const box = boundsOf(all);
    const main = node && all.length <= 3 ? node : all.length === 1 ? all[0] : null;
    const id = main?.id ?? `group:${g}`;
    const zone = all.map((m) => zoneIn(m, zoneIds)).find(Boolean);
    units.push({ id, main, members: all, box, zone, pinned: heldInScene(all, map) });
    for (const m of all) owner.set(m.id, id);
  }
  // Free text: a note close to a unit travels with it (members only, the unit's box is unchanged);
  // text far from everything is a unit of its own.
  for (const t of loose) {
    const tb = boxOf(t);
    let best: Unit | undefined;
    let bestD = Infinity;
    for (const u of units) {
      const gx = Math.max(0, u.box.x - (tb.x + tb.width), tb.x - (u.box.x + u.box.width));
      const gy = Math.max(0, u.box.y - (tb.y + tb.height), tb.y - (u.box.y + u.box.height));
      const d = Math.hypot(gx, gy);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    if (best && bestD <= NOTE_DISTANCE && best.zone === zoneIn(t, zoneIds)) {
      best.members.push(t);
      owner.set(t.id, best.id);
    } else {
      units.push({ id: t.id, main: t, members: [t], box: tb, zone: zoneIn(t, zoneIds), pinned: heldInScene([t], map) });
      owner.set(t.id, t.id);
    }
  }

  // Edges: arrows between different units.
  const arrows = live.filter((e) => e.type === "arrow" || e.type === "line");
  const edges: Collected["edges"] = [];
  for (const a of arrows) {
    const e = a as El & { startBinding: { elementId: string } | null; endBinding: { elementId: string } | null };
    const from = e.startBinding && owner.get(e.startBinding.elementId);
    const to = e.endBinding && owner.get(e.endBinding.elementId);
    if (!from || !to || from === to) continue;
    edges.push({ id: a.id, from, to, arrow: a });
  }
  return { live, map, units, zones, zoneIds, owner, edges };
}

/** A free text this close to a unit (px) is its note and moves with it. */
const NOTE_DISTANCE = 30;

/** Score of the drawing as it is now, on the same scale as a layout's (plus overlapping nodes). */
function currentScore(c: Collected): number {
  const all = [...c.units.flatMap((u) => u.members), ...c.zones];
  const ids = new Set(all.map((e) => e.id));
  for (const e of c.edges) {
    ids.add(e.id);
    const label = boundTextOf(e.arrow, c.map);
    if (label) ids.add(label.id);
  }
  const input = qualityInputOf(c.live.filter((e) => ids.has(e.id) || (e.type === "text" && !!e.customData?.mydrawZoneTitle)) as never);
  return measureQuality(input).score + nodeOverlaps(c.units.map((u) => u.box)) * OVERLAP_WEIGHT;
}

/** Push units that are not part of a change out of the way of boxes that grew there (one pass). */
function makeRoom(c: Collected, scene: readonly El[], scopeIds: Set<string>, before: Box, after: Box): Loose[] {
  if (after.width <= before.width + 1 && after.height <= before.height + 1) return [];
  const others = collectUnits(scene, undefined).units.filter((u) => !u.members.some((m) => scopeIds.has(m.id)) && !u.zone && !u.pinned);
  const updates: Loose[] = [];
  const growX = after.x + after.width - (before.x + before.width);
  const growY = after.y + after.height - (before.y + before.height);
  for (const u of others) {
    if (!overlapArea(u.box, after, PLACE_GAP / 3)) continue;
    // Right of the old area: shift right; below it: shift down; else whichever the growth allows.
    const right = u.box.x >= before.x + before.width - 1;
    const below = u.box.y >= before.y + before.height - 1;
    const dx = right && growX > 0 ? growX : 0;
    const dy = !dx && (below || growY > 0) ? Math.max(growY, after.y + after.height + PLACE_GAP / 3 - u.box.y) : 0;
    if (!dx && !dy) continue;
    for (const m of u.members) if (!(m.type === "text" && (m as El & Loose).containerId)) updates.push({ id: m.id, dx, dy });
  }
  void c;
  return updates;
}

/** ELK's best layout with its arrows routed again by mydraw's router (shared/router.ts), when that measures better. */
function rerouted(best: LayoutBestResult, input: LayoutInput): LayoutBestResult & { routing: string } {
  if (!best.layout.orthogonal || !(input.edges ?? []).length) return { ...best, routing: "elk" };
  const scene = qualityScene(best.layout, input);
  const routes = routeDiagram({ ...scene, edges: (input.edges ?? []).map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label })) });
  const quality = measureQuality({ ...scene, routes });
  return quality.score < best.quality.score - 1e-6 ? { ...best, routes, quality, routing: "mydraw" } : { ...best, routing: "elk" };
}

/** Excalidraw's own selection ids, widened to whole units by collectUnits. */
export async function autoLayout(
  scene: readonly El[],
  st: AppState,
  p: { ids?: string[]; direction?: LayoutDirection; algorithm?: LayoutAlgorithm; spacing?: number; routing?: Routing; onlyIfBetter?: boolean; makeRoom?: boolean; chainIsolated?: boolean },
): Promise<{ changed: El[]; added: El[]; result: Loose }> {
  const c = collectUnits(scene, p.ids);
  const { live, map, zoneIds, owner, edges } = c;
  if (c.units.length < 2 && !c.zones.length) throw new Error("nothing to lay out: need at least two shapes, icons or groups");
  const zoneParent = (z: El) => {
    const pz = zoneOf(z);
    return pz && zoneIds.has(pz) ? pz : undefined;
  };
  // Pinned units and zones (shared/pin.ts) keep their boxes, and so does everything in a zone that
  // holds something pinned; the rest is laid out and then kept clear of them.
  const parents = new Map(c.zones.map((z) => [z.id, zoneParent(z)]));
  const held = heldBy(
    c.units.map((u) => ({ id: u.id, zone: u.zone, pinned: u.pinned })),
    c.zones.map((z) => ({ id: z.id, parent: zoneParent(z), pinned: anyPinned([z]) })),
  );
  const fixedUnit = (u: Unit) => held.items.has(u.id) || insideAny(u.zone, held.zones, parents);
  const zones = c.zones.filter((z) => !held.zones.has(z.id) && !insideAny(zoneParent(z), held.zones, parents));
  const freeIds = new Set(c.units.filter((u) => !fixedUnit(u)).map((u) => u.id));
  const kept = [...c.units.filter(fixedUnit).map((u) => u.id), ...c.zones.filter((z) => !zones.includes(z)).map((z) => z.id)];
  if (kept.length && freeIds.size < 2 && !zones.length) {
    return { changed: [], added: [], result: { nodes: c.units.length, zones: c.zones.length, edges: edges.length, unchanged: true, kept, note: "everything that could be laid out is pinned (or sits in a zone that holds something pinned)" } };
  }
  const layoutEdges = edges.filter((e) => freeIds.has(e.from) && freeIds.has(e.to));
  // The drawing's own direction and order: ELK keeps the input order, so the result looks like it.
  const unitBoxes = new Map(c.units.map((u) => [u.id, u.box]));
  const inferred = p.direction ?? inferDirection(unitBoxes, edges);
  const ordered = byReadingOrder(
    c.units.filter((u) => freeIds.has(u.id)),
    inferred ?? "right",
  );
  // Chained unconnected units (Layout commands) follow the order you'd read them in: rows top to
  // bottom, left to right within a row, whatever the flow direction.
  const linked = new Set(layoutEdges.flatMap((e) => [e.from, e.to]));
  const units = p.chainIsolated ? [...ordered.filter((u) => linked.has(u.id)), ...byReadingOrder(ordered.filter((u) => !linked.has(u.id)), "down")] : ordered;
  const font = st.currentItemFontFamily as number;
  const startBox = boundsOf([...units.flatMap((u) => u.members), ...zones]);
  const layoutIn: LayoutInput = {
      nodes: units.map((u) => ({ id: u.id, width: u.box.width, height: u.box.height, zone: u.zone })),
      zones: zones.map((z) => {
        const title = zoneTitleOf(z, map) as (El & { text: string }) | undefined;
        // The title as drawn (its own font and size), not re-measured in the drawing's font.
        const size = title ? { titleHeight: title.height + ZONE_TITLE_Y + 4, minWidth: title.width + ZONE_TITLE_X * 2 + 16 } : zoneTitleSize(undefined, font);
        return { id: z.id, parent: zoneParent(z), ...size };
      }),
      edges: layoutEdges.map((e) => {
        const label = boundTextOf(e.arrow, map);
        return { id: e.id, from: e.from, to: e.to, label: label ? { width: label.width + 8, height: label.height + 4 } : undefined };
      }),
      // Only a direction the drawing clearly has; otherwise layoutBest also tries the other one.
      direction: inferred,
      algorithm: p.algorithm,
      spacing: p.spacing,
      chainIsolated: p.chainIsolated,
    };
  // A re-layout of existing work is worth a bit more search than a fresh build: all variants.
  const elkBest = await layoutBest(layoutIn, { maxVariants: VARIANTS.length });
  // mydraw's router on ELK's positions, kept when its routes measure better.
  const best = rerouted(elkBest, layoutIn);
  // Never replace a drawing with a layout that measures worse (the user asked for tidier, not different).
  const better = (before: number, score: number) => score < before - Math.max(5, before * 0.05);
  const before = p.onlyIfBetter ? currentScore(c) : undefined;
  // With pins the drawn result differs from ELK's, so it is measured once it is built (below).
  if (before !== undefined && !kept.length && !better(before, best.quality.score)) {
    return { changed: [], added: [], result: { nodes: units.length, zones: zones.length, edges: edges.length, unchanged: true, scoreBefore: before, scoreLayout: best.quality.score, quality: qualitySummary(best) } };
  }
  const layout = translateLayout(best.layout, { x: startBox.x, y: startBox.y });
  const tidied = new Map(translateRoutes(best.routes, layout.bounds.x - best.layout.bounds.x, layout.bounds.y - best.layout.bounds.y).map((r) => [r.id, r]));

  // Keep the new layout clear of pinned boxes (in scope, and elsewhere in the drawing for a
  // selection): blocks are top-level nodes and top-level zones with all they hold.
  const blockOf = (zone: string | undefined, id: string): string => {
    let top = id;
    const seen = new Set<string>();
    for (let z = zone; z && !seen.has(z) && zones.some((x) => x.id === z); z = parents.get(z)) {
      seen.add(z);
      top = z;
    }
    return top;
  };
  const unitBlock = new Map(units.map((u) => [u.id, blockOf(u.zone, u.id)]));
  const zoneBlock = new Map(zones.map((z) => [z.id, blockOf(zoneParent(z), z.id)]));
  const offsets = new Map<string, { dx: number; dy: number }>();
  const pinnedBoxes: Box[] = [...c.units.filter(fixedUnit).map((u) => u.box), ...c.zones.filter((z) => !zones.includes(z)).map(boxOf)];
  if (p.ids?.length) {
    const inScope = new Set(c.units.flatMap((u) => u.members.map((m) => m.id)).concat(c.zones.map((z) => z.id)));
    const whole = collectUnits(live, undefined);
    pinnedBoxes.push(...whole.units.filter((u) => u.pinned && !u.members.some((m) => inScope.has(m.id))).map((u) => u.box));
    pinnedBoxes.push(...whole.zones.filter((z) => anyPinned([z]) && !inScope.has(z.id)).map(boxOf));
  }
  if (pinnedBoxes.length) {
    const blocks = [
      ...units.filter((u) => unitBlock.get(u.id) === u.id).map((u) => ({ id: u.id, box: layout.nodes.get(u.id)! })),
      ...zones.filter((z) => zoneBlock.get(z.id) === z.id).map((z) => ({ id: z.id, box: layout.zones.get(z.id)! })),
    ];
    for (const [id, o] of clearOfPinned(blocks, pinnedBoxes)) offsets.set(id, o);
  }
  const offsetOf = (block: string | undefined) => (block && offsets.get(block)) || { dx: 0, dy: 0 };
  const shifted = (b: Box, block: string | undefined): Box => {
    const o = offsetOf(block);
    return { ...b, x: b.x + o.dx, y: b.y + o.dy };
  };

  // Move units and zones.
  const updates: Loose[] = [];
  for (const u of units) {
    const nb = shifted(layout.nodes.get(u.id)!, unitBlock.get(u.id));
    const dx = nb.x - u.box.x;
    const dy = nb.y - u.box.y;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
    for (const m of u.members) if (!(m.type === "text" && (m as El & Loose).containerId)) updates.push({ id: m.id, dx, dy });
  }
  for (const z of zones) {
    const nb = shifted(layout.zones.get(z.id)!, zoneBlock.get(z.id));
    updates.push({ id: z.id, x: nb.x, y: nb.y, width: nb.width, height: nb.height });
    const title = zoneTitleOf(z, map);
    if (title) updates.push({ id: title.id, x: nb.x + ZONE_TITLE_X, y: nb.y + ZONE_TITLE_Y });
  }
  // A re-laid-out selection that grew pushes the shapes around it away instead of covering them.
  if (p.ids?.length && p.makeRoom !== false) {
    const scopeIds = new Set([...units.flatMap((u) => u.members.map((m) => m.id)), ...zones.map((z) => z.id)]);
    updates.push(...makeRoom(c, live, scopeIds, startBox, layout.bounds));
  }
  const r = applyUpdates(updates, live, st);

  // Arrows: change routing if asked; elbow arrows between a unit's main elements follow ELK's route.
  const after: ElMap = new Map(live.map((e) => [e.id, e]));
  for (const c of [...r.changed, ...r.added]) after.set(c.id, c);
  const changed = new Map(r.changed.map((c) => [c.id, c]));
  for (const e of edges) {
    let arrow = after.get(e.id)!;
    // Arrows that go around shapes keep doing so on the new layout (unless a routing is asked for).
    if (arrow.customData?.mydrawAvoid && p.routing === undefined) {
      for (const x of rerouteAround(arrow, after)) {
        after.set(x.id, x);
        changed.set(x.id, x);
      }
      continue;
    }
    const want = p.routing ?? routingOf(arrow);
    const a = after.get((arrow as El & { startBinding: { elementId: string } }).startBinding.elementId)!;
    const b = after.get((arrow as El & { endBinding: { elementId: string } }).endBinding.elementId)!;
    // ELK's route still fits when both ends moved together (same block offset); otherwise route afresh.
    const oa = offsetOf(unitBlock.get(e.from));
    const ob = offsetOf(unitBlock.get(e.to));
    const together = unitBlock.has(e.from) && unitBlock.has(e.to) && oa.dx === ob.dx && oa.dy === ob.dy;
    const elk = layout.orthogonal && want === "elbow" && together && a.id === unitMain(units, e.from) && b.id === unitMain(units, e.to) ? tidied.get(e.id) : undefined;
    const given = elk && (oa.dx || oa.dy) ? translateRoutes([elk], oa.dx, oa.dy)[0] : elk;
    const route = routeBetween(a, b, want, given?.points);
    const elbowed = want === "elbow" && arrow.type === "arrow";
    const data = { ...(arrow.customData ?? {}) };
    delete data.mydrawAvoid;
    if (want === "curved" || (want === "elbow" && !elbowed)) data.mydrawRouting = want;
    else delete data.mydrawRouting;
    arrow = newElementWith(arrow, {
      ...arrowShape(route),
      ...bindingsFor(route, a, b, elbowed),
      // A fresh route: Excalidraw's fixed segments of the old one would no longer match it.
      ...(elbowed ? { fixedSegments: null, startIsSpecial: null, endIsSpecial: null } : {}),
      elbowed,
      roundness: want === "curved" ? { type: 2 } : want === "elbow" ? null : arrow.roundness,
      customData: Object.keys(data).length ? data : undefined,
    } as never);
    after.set(arrow.id, arrow);
    changed.set(arrow.id, arrow);
    // Re-centre the label on the route just applied (reroute() would compute a different one).
    const label = boundTextOf(arrow, after);
    if (label) {
      const at = given?.label?.center;
      const placed = !!at && distToPolyline(at, route) <= labelOffsetLimit(label.width);
      const mid = placed ? at! : labelPoint(route);
      changed.set(label.id, newElementWith(label, { x: mid.x - label.width / 2, y: mid.y - label.height / 2, customData: withLabelAt(label.customData, placed ? labelAtOf(route, mid) : null) }));
    }
  }
  const bounds = boundsOf(listable([...after.values()]).filter((e) => owner.has(e.id) || zoneIds.has(e.id)));

  // An existing legend follows the diagram: bottom-right corner, below it (where add_legend puts one).
  let legends = 0;
  if (!p.ids?.length) {
    const byLegend = new Map<string, El[]>();
    for (const el of after.values()) {
      if (el.isDeleted || !el.customData?.mydrawLegend) continue;
      const g = el.groupIds.at(-1) ?? el.id;
      byLegend.set(g, [...(byLegend.get(g) ?? []), el]);
    }
    for (const members of byLegend.values()) {
      if (anyPinned(members)) continue;
      const box = boundsOf(members);
      const dx = bounds.x + bounds.width - box.width - box.x;
      const dy = bounds.y + bounds.height + 40 - box.y;
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
      for (const m of members) changed.set(m.id, newElementWith(changed.get(m.id) ?? m, { x: m.x + dx, y: m.y + dy }));
      legends++;
    }
  }
  // With pins: keep the result only when the drawing as built measures clearly cleaner.
  if (before !== undefined && kept.length) {
    const afterScene = [...live.map((e) => changed.get(e.id) ?? e), ...r.added];
    const score = currentScore(collectUnits(afterScene, p.ids));
    if (!better(before, score)) {
      return { changed: [], added: [], result: { nodes: units.length, zones: zones.length, edges: edges.length, unchanged: true, kept, scoreBefore: before, scoreLayout: score, quality: qualitySummary(best) } };
    }
  }
  return {
    changed: [...changed.values()],
    added: r.added,
    result: {
      nodes: units.length,
      zones: zones.length,
      edges: edges.length,
      bounds,
      direction: inferred ?? (best.variant === "other-direction" ? "down" : "right"),
      legendsMoved: legends || undefined,
      ...(kept.length ? { kept } : {}),
      ...(before !== undefined ? { scoreBefore: before } : {}),
      quality: qualitySummary(best),
    },
  };
}

/**
 * Tidy without re-laying out (the "Tidy" command, MCP `tidy`): the arrangement stays; rows and
 * columns that nearly line up are lined up, nearly even gaps evened, overlapping nodes pushed apart,
 * zones grown to fit, then arrows re-routed between their (possibly moved) ends. Applied only when
 * it measures at least as clean as before (fixing overlaps always counts). One commit.
 */
export function tidyDrawing(scene: readonly El[], st: AppState, p: { ids?: string[] } = {}): { changed: El[]; added: El[]; result: Loose } {
  const c = collectUnits(scene, p.ids);
  const { live, map, units, zones, zoneIds } = c;
  if (units.length < 2 && !zones.length) throw new Error("nothing to tidy: need at least two shapes, icons or groups");
  const zoneParent = (z: El) => {
    const pz = zoneOf(z);
    return pz && zoneIds.has(pz) ? pz : undefined;
  };
  const t = tidyLayout(
    units.map((u) => ({ id: u.id, box: u.box, zone: u.zone, pinned: u.pinned })),
    zones.map((z) => {
      const title = zoneTitleOf(z, map);
      return { id: z.id, box: boxOf(z), parent: zoneParent(z), titleRoom: title ? title.height + ZONE_TITLE_Y + 12 : 40, pinned: anyPinned([z]) };
    }),
  );
  const kept = t.kept.length ? { kept: t.kept } : {};
  const before = currentScore(c);
  const updates: Loose[] = [];
  for (const u of units) {
    const m = t.moves.get(u.id);
    if (!m) continue;
    for (const el of u.members) if (!(el.type === "text" && (el as El & Loose).containerId)) updates.push({ id: el.id, dx: m.dx, dy: m.dy });
  }
  for (const z of zones) {
    const nb = t.zones.get(z.id);
    if (!nb) continue;
    // Zones are moved by box (applyUpdates would carry their contents along with a dx/dy).
    updates.push({ id: z.id, x: nb.x, y: nb.y, width: nb.width, height: nb.height });
    const title = zoneTitleOf(z, map);
    if (title) updates.push({ id: title.id, x: nb.x + ZONE_TITLE_X, y: nb.y + ZONE_TITLE_Y });
  }
  const stats = t.stats;
  const summary = { nodes: units.length, zones: zones.length, ...stats, ...kept };
  if (!updates.length) return { changed: [], added: [], result: { ...summary, unchanged: true, scoreBefore: before } };
  const r = applyUpdates(updates, live, st);
  const after = collectUnits(
    live.map((e) => r.changed.find((x) => x.id === e.id) ?? e),
    p.ids,
  );
  const score = currentScore(after);
  if (score > before + 1 && !stats.overlaps) {
    return { changed: [], added: [], result: { ...summary, unchanged: true, scoreBefore: before, scoreTidied: score } };
  }
  return { changed: r.changed, added: r.added, result: { ...summary, scoreBefore: before, score } };
}

function unitMain(units: Unit[], id: string): string | null {
  const u = units.find((x) => x.id === id);
  return u?.main?.id ?? null;
}

function zoneIn(el: El, zoneIds: Set<string>): string | undefined {
  const z = zoneOf(el);
  return z && zoneIds.has(z) ? z : undefined;
}

function isInside(el: El, zoneId: string, map: ElMap): boolean {
  const seen = new Set<string>();
  for (let z = zoneOf(el); z && !seen.has(z); z = map.get(z) ? zoneOf(map.get(z)!) : null) {
    if (z === zoneId) return true;
    seen.add(z);
  }
  return false;
}

/** The design check as build_diagram reports it: the score and each issue's message and fix. */
function designSummary(d: DesignResult): { score: number; issues: { rule: string; message: string; fix: string }[] } {
  return { score: d.score, issues: d.issues.map((i) => ({ rule: i.rule, message: i.message, fix: i.fix })) };
}
