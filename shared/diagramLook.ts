// How generated diagrams look (pure, tests/diagramLook.test.ts): "polished" (the default:
// professional type plus colour by node role (shared/nodeRoles.ts), firmer strokes and soft
// shadows), "blueprint" (formal cloud / architecture documentation: crisp outlines, bare icons,
// coloured container borders, dark main arrows, no shadows or cards), "whiteboard" (an engineer's
// working diagram: grid paper, pastel groups, monospace text, thin blue arrows, curved dotted side
// links, a title card), "professional" (plain: crisp lines, white nodes, a type hierarchy in Inter / Montserrat /
// IBM Plex Mono) and "sketch" (hand-drawn: rough lines, Kalam / Caveat / Permanent Marker). A look fixes fonts, sizes, stroke
// widths and roughness; arrow semantics (weight, arrowheads, kinds) map onto it here too.
// Fonts are named; the renderer resolves names to Excalidraw font ids (web/src/fontRegistry.tsx)
// and falls back to Excalidraw's own font when mydraw's extra fonts are off.
import type { Flow } from "./flow";
import type { LineStyle } from "./diagram";

export const LOOKS_LIST = ["polished", "professional", "sketch", "blueprint", "whiteboard", "c4", "dark"] as const;
export type LookName = (typeof LOOKS_LIST)[number];

export const EDGE_WEIGHTS = ["primary", "normal", "secondary"] as const;
export type EdgeWeight = (typeof EDGE_WEIGHTS)[number];

export const NODE_EMPHASES = ["primary", "muted"] as const;
export type NodeEmphasis = (typeof NODE_EMPHASES)[number];

/** Excalidraw 0.18's arrowheads, plus "none". */
export const ARROWHEADS = [
  "arrow",
  "triangle",
  "triangle_outline",
  "dot",
  "circle",
  "circle_outline",
  "diamond",
  "diamond_outline",
  "bar",
  "crowfoot_one",
  "crowfoot_many",
  "crowfoot_one_or_many",
  "none",
] as const;
export type Arrowhead = (typeof ARROWHEADS)[number];

export interface TextStyle {
  /** mydraw font name (see list_fonts). */
  font: string;
  /** Excalidraw's own font used when the extra fonts are off. */
  fallback: string;
  size: number;
}

export interface DiagramLook {
  name: LookName;
  roughness: number;
  title: TextStyle;
  /** Line under the title. */
  diagramSubtitle: TextStyle;
  zoneTitle: TextStyle;
  nodeLabel: TextStyle;
  /** Label of an emphasised (primary) node. */
  nodeLabelBold: TextStyle;
  /** Caption under an icon. */
  caption: TextStyle;
  /** Second line of a node (IP, role, ...). */
  nodeSubtitle: TextStyle;
  edgeLabel: TextStyle;
  zoneStroke: { outer: number; inner: number };
  nodeStroke: { normal: number; primary: number; muted: number };
  edgeWidth: Record<EdgeWeight, number>;
  /** Opacity of secondary arrows and muted nodes (0-100). */
  faded: number;
  /** Grey for muted nodes and subtitles. */
  muted: string;
  /** Fill and stroke nodes by role (shared/nodeRoles.ts) unless the node names its own colours. */
  roleColors: boolean;
  /** Shadow preset for every node (null = none) and for primary nodes, unless the spec or node sets one. */
  nodeShadow: string | null;
  primaryShadow: string | null;
  /** Icon nodes sit on a rounded card in their role colours (polished), else bare icon + caption. */
  iconCards: boolean;
  /** Title block: "rule" = a hairline under title and subtitle across the diagram; "none". */
  titleRule: boolean;
  /** Title colour, a palette name or hex (null = the drawing's ink). */
  titleColor: string | null;
  /** Zones fade from their fill at the top to a paler tint at the bottom. */
  zoneGradient: boolean;
  /** Primary shape nodes get a soft gradient in their role hue. */
  primaryGradient: boolean;
  /** Dash of secondary arrows when neither edge nor kind names one. */
  secondaryStyle: LineStyle;
  /** Legend added automatically when there are two or more roles or arrow kinds (spec `legend: false` turns it off). */
  autoLegend: boolean;
  /** Legend card shadow preset (null = none). */
  legendShadow: string | null;
  /** Arrow colour when neither edge nor kind names one (null = the drawing's ink). */
  edgeColor: string | null;
  /** Connector of secondary arrows when neither edge nor spec names a routing (null = the diagram's). */
  secondaryRouting: "curved" | null;
  /** Zone colours: by kind (cloud / vpc / subnet ...), or "pastel" = each zone without a kind or colour its own pale hue. */
  zonePalette: "kind" | "pastel" | "dark";
  /** Paper drawn behind the diagram (exports with it): grid lines, dots, or none. */
  paper: "grid" | "dots" | "dark" | null;
  /** Title and subtitle sit on a tinted card (whiteboard), instead of free text. */
  titleCard: boolean;
  /** A dark panel behind the diagram (look dark): its colour; text, contrast checks and masks use it as the background. */
  backdrop: string | null;
  /** Default stroke / text colour instead of the canvas's (light on a dark backdrop). */
  ink: string | null;
  /** Fill of plain nodes without a role colour. */
  nodeFill: string | null;
  /** Primary edges glow (shadow preset "glow"). */
  edgeGlow: boolean;
}

const PRO = (font: string, size: number): TextStyle => ({ font, fallback: "Nunito", size });
const HAND = (font: string, size: number): TextStyle => ({ font, fallback: "Excalifont", size });
const MONO = (font: string, size: number): TextStyle => ({ font, fallback: "Cascadia", size });

export const LOOKS: Record<LookName, DiagramLook> = {
  professional: {
    name: "professional",
    roughness: 0,
    title: { font: "Montserrat Bold", fallback: "Lilita One", size: 30 },
    diagramSubtitle: PRO("Inter", 16),
    zoneTitle: PRO("Inter SemiBold", 15),
    nodeLabel: PRO("Inter SemiBold", 15),
    nodeLabelBold: PRO("Inter Bold", 16),
    caption: PRO("Inter", 13),
    nodeSubtitle: { font: "IBM Plex Mono", fallback: "Cascadia", size: 12 },
    edgeLabel: PRO("Inter", 12),
    zoneStroke: { outer: 1.5, inner: 1 },
    nodeStroke: { normal: 1.5, primary: 3, muted: 1 },
    edgeWidth: { primary: 3, normal: 2, secondary: 1.25 },
    faded: 70,
    muted: "#868e96",
    roleColors: false,
    nodeShadow: null,
    primaryShadow: null,
    iconCards: false,
    titleRule: false,
    titleColor: null,
    zoneGradient: false,
    primaryGradient: false,
    secondaryStyle: "solid",
    autoLegend: false,
    legendShadow: null,
    edgeColor: null,
    secondaryRouting: null,
    zonePalette: "kind",
    paper: null,
    titleCard: false,
    backdrop: null,
    ink: null,
    nodeFill: null,
    edgeGlow: false,
  },
  sketch: {
    name: "sketch",
    roughness: 1,
    title: HAND("Permanent Marker", 32),
    diagramSubtitle: HAND("Caveat", 22),
    zoneTitle: HAND("Kalam Bold", 16),
    nodeLabel: HAND("Kalam", 16),
    nodeLabelBold: HAND("Kalam Bold", 17),
    caption: HAND("Kalam", 14),
    nodeSubtitle: HAND("Caveat", 16),
    edgeLabel: HAND("Caveat", 17),
    zoneStroke: { outer: 2, inner: 1.5 },
    nodeStroke: { normal: 2, primary: 3.5, muted: 1.5 },
    edgeWidth: { primary: 3.5, normal: 2.5, secondary: 1.5 },
    faded: 70,
    muted: "#868e96",
    roleColors: false,
    nodeShadow: null,
    primaryShadow: null,
    iconCards: false,
    titleRule: false,
    titleColor: null,
    zoneGradient: false,
    primaryGradient: false,
    secondaryStyle: "solid",
    autoLegend: false,
    legendShadow: null,
    edgeColor: null,
    secondaryRouting: null,
    zonePalette: "kind",
    paper: null,
    titleCard: false,
    backdrop: null,
    ink: null,
    nodeFill: null,
    edgeGlow: false,
  },
  polished: {
    name: "polished",
    roughness: 0,
    title: { font: "Montserrat Bold", fallback: "Lilita One", size: 34 },
    diagramSubtitle: PRO("Inter", 17),
    zoneTitle: PRO("Inter Bold", 15),
    nodeLabel: PRO("Inter SemiBold", 15),
    nodeLabelBold: PRO("Inter Bold", 16),
    // Captions and arrow labels a size up: wide diagrams are read zoomed out (judged too small at 13 / 12).
    caption: PRO("Inter", 14),
    nodeSubtitle: { font: "IBM Plex Mono", fallback: "Cascadia", size: 12 },
    edgeLabel: PRO("Inter", 13),
    zoneStroke: { outer: 1.5, inner: 1 },
    nodeStroke: { normal: 2, primary: 3, muted: 1.25 },
    edgeWidth: { primary: 3.5, normal: 2, secondary: 1.5 },
    faded: 70,
    muted: "#868e96",
    roleColors: true,
    nodeShadow: "soft",
    primaryShadow: "elevated",
    iconCards: true,
    titleRule: true,
    titleColor: "slate-900",
    zoneGradient: true,
    primaryGradient: true,
    secondaryStyle: "dashed",
    autoLegend: true,
    legendShadow: "soft",
    edgeColor: null,
    secondaryRouting: null,
    zonePalette: "kind",
    paper: null,
    titleCard: false,
    backdrop: null,
    ink: null,
    nodeFill: null,
    edgeGlow: false,
  },
  blueprint: {
    name: "blueprint",
    roughness: 0,
    title: { font: "Montserrat Bold", fallback: "Lilita One", size: 28 },
    diagramSubtitle: PRO("Inter", 15),
    zoneTitle: PRO("Inter SemiBold", 14),
    nodeLabel: PRO("Inter SemiBold", 14),
    nodeLabelBold: PRO("Inter Bold", 15),
    caption: PRO("Inter SemiBold", 13),
    nodeSubtitle: PRO("Inter", 12),
    edgeLabel: PRO("Inter", 12),
    zoneStroke: { outer: 2, inner: 1.5 },
    nodeStroke: { normal: 1.5, primary: 2.5, muted: 1 },
    edgeWidth: { primary: 3.5, normal: 2, secondary: 1.5 },
    faded: 80,
    muted: "#495057",
    roleColors: false,
    nodeShadow: null,
    primaryShadow: null,
    iconCards: false,
    titleRule: false,
    titleColor: "slate-900",
    zoneGradient: false,
    primaryGradient: false,
    secondaryStyle: "dashed",
    autoLegend: true,
    legendShadow: null,
    edgeColor: "#212529",
    secondaryRouting: null,
    zonePalette: "kind",
    paper: null,
    titleCard: false,
    backdrop: null,
    ink: null,
    nodeFill: null,
    edgeGlow: false,
  },
  whiteboard: {
    name: "whiteboard",
    roughness: 0,
    title: MONO("JetBrains Mono Bold", 24),
    diagramSubtitle: MONO("JetBrains Mono", 14),
    zoneTitle: MONO("JetBrains Mono Bold", 14),
    nodeLabel: MONO("JetBrains Mono", 14),
    nodeLabelBold: MONO("JetBrains Mono Bold", 14),
    caption: MONO("JetBrains Mono Bold", 13),
    nodeSubtitle: MONO("JetBrains Mono", 12),
    edgeLabel: MONO("JetBrains Mono", 12),
    zoneStroke: { outer: 1, inner: 1 },
    nodeStroke: { normal: 1.25, primary: 2, muted: 1 },
    edgeWidth: { primary: 2.5, normal: 1.5, secondary: 1.25 },
    faded: 85,
    muted: "#495057",
    roleColors: false,
    nodeShadow: null,
    primaryShadow: null,
    iconCards: false,
    titleRule: false,
    titleColor: "slate-900",
    zoneGradient: false,
    primaryGradient: false,
    secondaryStyle: "dotted",
    autoLegend: false,
    legendShadow: null,
    edgeColor: "#4c6ef5",
    secondaryRouting: "curved",
    zonePalette: "pastel",
    paper: "grid",
    titleCard: true,
    backdrop: null,
    ink: null,
    nodeFill: null,
    edgeGlow: false,
  },
  // C4 model (shared/c4.ts): plain square-ish boxes in the C4 blues, thin grey labelled arrows, dashed boundaries.
  c4: {
    name: "c4",
    roughness: 0,
    title: PRO("Inter Bold", 24),
    diagramSubtitle: PRO("Inter", 14),
    zoneTitle: PRO("Inter SemiBold", 13),
    nodeLabel: PRO("Inter SemiBold", 14),
    nodeLabelBold: PRO("Inter Bold", 15),
    caption: PRO("Inter SemiBold", 13),
    nodeSubtitle: PRO("Inter", 11),
    edgeLabel: PRO("Inter", 11),
    zoneStroke: { outer: 1.5, inner: 1.25 },
    nodeStroke: { normal: 1, primary: 2, muted: 1 },
    edgeWidth: { primary: 2, normal: 1.25, secondary: 1 },
    faded: 80,
    muted: "#495057",
    roleColors: false,
    nodeShadow: null,
    primaryShadow: null,
    iconCards: false,
    titleRule: false,
    titleColor: "slate-900",
    zoneGradient: false,
    primaryGradient: false,
    secondaryStyle: "dashed",
    autoLegend: true,
    legendShadow: null,
    edgeColor: "#707070",
    secondaryRouting: null,
    zonePalette: "kind",
    paper: null,
    titleCard: false,
    backdrop: null,
    ink: null,
    nodeFill: null,
    edgeGlow: false,
  },
  // Dark panel with neon links: dark docs, slides, dashboards. The panel exports with the diagram.
  dark: {
    name: "dark",
    roughness: 0,
    title: { font: "Montserrat Bold", fallback: "Lilita One", size: 28 },
    diagramSubtitle: PRO("Inter", 15),
    zoneTitle: PRO("Inter SemiBold", 14),
    nodeLabel: PRO("Inter SemiBold", 14),
    nodeLabelBold: PRO("Inter Bold", 15),
    caption: PRO("Inter SemiBold", 13),
    nodeSubtitle: PRO("Inter", 12),
    edgeLabel: PRO("Inter", 12),
    zoneStroke: { outer: 1.5, inner: 1.25 },
    nodeStroke: { normal: 1.5, primary: 2.5, muted: 1 },
    edgeWidth: { primary: 3, normal: 2, secondary: 1.5 },
    faded: 70,
    muted: "#94a3b8",
    roleColors: false,
    nodeShadow: null,
    primaryShadow: "glow",
    iconCards: false,
    titleRule: false,
    titleColor: "#e6edf3",
    zoneGradient: false,
    primaryGradient: false,
    secondaryStyle: "dashed",
    autoLegend: true,
    legendShadow: null,
    edgeColor: "#22d3ee",
    secondaryRouting: null,
    zonePalette: "dark",
    paper: "dark",
    titleCard: false,
    backdrop: "#0b1220",
    ink: "#e6edf3",
    nodeFill: "#16223b",
    edgeGlow: true,
  },
};

/** A look by name; anything else (or nothing) is the default, "polished". */
export function lookOf(name?: string | null): DiagramLook {
  return name && (LOOKS_LIST as readonly string[]).includes(name) ? LOOKS[name as LookName] : LOOKS.polished;
}

// ---------- typography ----------

/** Text roles a spec's `typography` can set a font for. */
export const TYPE_ROLES = ["title", "subtitle", "heading", "body", "caption", "mono", "edge"] as const;
export type TypeRole = (typeof TYPE_ROLES)[number];

/** A spec's own fonts per text role (mydraw font names, see list_fonts) and a size scale. */
export interface Typography extends Partial<Record<TypeRole, string>> {
  /** Multiplies every text size of the look (0.75-1.5). */
  scale?: number;
}

/** The look with the spec's fonts and size scale; a role without a font keeps the look's. */
export function withTypography(look: DiagramLook, t: Typography | undefined): DiagramLook {
  if (!t) return look;
  const k = t.scale && Number.isFinite(t.scale) ? Math.min(1.5, Math.max(0.75, t.scale)) : 1;
  const set = (s: TextStyle, font: string | undefined): TextStyle => ({ ...s, ...(font ? { font } : {}), size: Math.round(s.size * k) });
  return {
    ...look,
    title: set(look.title, t.title),
    diagramSubtitle: set(look.diagramSubtitle, t.subtitle),
    zoneTitle: set(look.zoneTitle, t.heading),
    nodeLabel: set(look.nodeLabel, t.body),
    nodeLabelBold: set(look.nodeLabelBold, t.body),
    caption: set(look.caption, t.caption ?? t.body),
    nodeSubtitle: set(look.nodeSubtitle, t.mono),
    edgeLabel: set(look.edgeLabel, t.edge ?? t.caption ?? t.body),
  };
}

/** Every font name (and fallback) the looks use, so they can be loaded before text is measured. */
export function lookFontNames(): string[] {
  const out = new Set<string>();
  for (const look of Object.values(LOOKS)) {
    for (const t of [look.title, look.diagramSubtitle, look.zoneTitle, look.nodeLabel, look.nodeLabelBold, look.caption, look.nodeSubtitle, look.edgeLabel]) {
      out.add(t.font);
      out.add(t.fallback);
    }
  }
  return [...out];
}

// ---------- arrow kinds ----------

/** How every arrow of one kind ("Traffic", "Replication", ...) is drawn. */
export interface KindStyle {
  color?: string;
  style?: LineStyle;
  weight?: EdgeWeight;
  head?: Arrowhead;
  tail?: Arrowhead;
  /** Flow animation for every arrow of the kind (item 27); an edge's own `flow` wins. */
  flow?: Flow | null;
}

/** Distinct colours for kinds that don't name one, in this order. */
export const KIND_PALETTE = ["#1971c2", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5f3dc4", "#66a80f", "#495057"] as const;

/**
 * The style of each kind used by `edgeKinds` (in order of first use): the declared style, with a
 * colour from KIND_PALETTE when none is given (skipping colours other kinds already declare).
 */
export function kindStyles(edgeKinds: readonly (string | undefined)[], declared: Readonly<Record<string, KindStyle>> = {}): Map<string, KindStyle> {
  const out = new Map<string, KindStyle>();
  const order: string[] = [];
  for (const k of [...Object.keys(declared), ...edgeKinds]) if (k && !order.includes(k)) order.push(k);
  const used = new Set(Object.values(declared).map((s) => s.color?.toLowerCase()).filter(Boolean) as string[]);
  const free = KIND_PALETTE.filter((c) => !used.has(c));
  let next = 0;
  for (const k of order) {
    const d = declared[k] ?? {};
    const color = d.color ?? (free.length ? free[next++ % free.length] : KIND_PALETTE[next++ % KIND_PALETTE.length]);
    out.set(k, { ...d, color });
  }
  return out;
}

export interface EdgeLook {
  color: string;
  style: LineStyle;
  width: number;
  opacity: number;
  startArrowhead: Exclude<Arrowhead, "none"> | null;
  endArrowhead: Exclude<Arrowhead, "none"> | null;
}

/** Edge fields this reads (a subset of DiagramEdge). */
export interface EdgeLookInput {
  color?: string;
  style?: LineStyle;
  width?: number;
  weight?: EdgeWeight;
  arrow?: "end" | "both" | "none";
  head?: Arrowhead;
  tail?: Arrowhead;
  kind?: string;
}

const head = (h: Arrowhead | undefined): Exclude<Arrowhead, "none"> | null | undefined => (h === undefined ? undefined : h === "none" ? null : h);

/** Colour, dash, width, opacity and arrowheads of an edge: its own fields, then its kind's, then the look's. */
export function edgeLook(e: EdgeLookInput, look: DiagramLook, kinds: ReadonlyMap<string, KindStyle>, ink: string): EdgeLook {
  const k = (e.kind ? kinds.get(e.kind) : undefined) ?? {};
  const weight = e.weight ?? k.weight ?? "normal";
  // `arrow` is the old shortcut: both / none / end.
  const fromArrow = e.arrow === "both" ? { start: "arrow" as const, end: "arrow" as const } : e.arrow === "none" ? { start: null, end: null } : e.arrow === "end" ? { start: null, end: "arrow" as const } : undefined;
  // First defined value wins (null = no arrowhead is a value, so `??` won't do).
  const pick = <T>(...xs: (T | undefined)[]): T | undefined => xs.find((x) => x !== undefined);
  const endPick = pick(head(e.head), fromArrow?.end, head(k.head));
  const startPick = pick(head(e.tail), fromArrow?.start, head(k.tail));
  const end = endPick === undefined ? "arrow" : endPick;
  const start = startPick === undefined ? null : startPick;
  return {
    color: e.color ?? k.color ?? look.edgeColor ?? ink,
    style: e.style ?? k.style ?? (weight === "secondary" ? look.secondaryStyle : "solid"),
    width: e.width ?? look.edgeWidth[weight],
    opacity: weight === "secondary" ? look.faded : 100,
    startArrowhead: start,
    endArrowhead: end,
  };
}
