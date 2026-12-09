// Design critic (pure; tests/designCheck.test.ts): how a diagram LOOKS, next to lint's geometry
// rules. A diagram can have no overlaps and still read badly: no title, a rainbow of colours with no
// key, every arrow the same weight, five fonts, grey text on a grey fill, labels cut off. These
// checks find that, so build_diagram can report it (`design`), lint_diagram can list it
// (design-* rules) and Ask Claude can send it back for one more round of fixes.
import { hexToRgb } from "./colorMath";
import { PALETTES, resolveColor } from "./palettes";
import { isDiagramType, isInfraType } from "./diagramTypes";

export const DESIGN_RULES = ["design-title", "design-legend", "design-hierarchy", "design-fonts", "design-contrast", "design-tiny-text", "design-text-overflow", "design-plain"] as const;
export type DesignRule = (typeof DESIGN_RULES)[number];

/** Problems a reader sees at once (contrast, cut-off or tiny text) vs. ones that make it plainer. */
export const DESIGN_SEVERITY: Record<DesignRule, "warning" | "info"> = {
  "design-title": "info",
  "design-legend": "info",
  "design-hierarchy": "info",
  "design-fonts": "info",
  "design-contrast": "warning",
  "design-tiny-text": "warning",
  "design-text-overflow": "warning",
  "design-plain": "info",
};

export interface DesignEl {
  id: string;
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  isDeleted?: boolean;
  text?: string;
  containerId?: string | null;
  boundElements?: readonly { id: string; type: string }[] | null;
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  fontSize?: number;
  fontFamily?: number;
  opacity?: number;
  customData?: Record<string, unknown> | null;
}

export interface DesignIssue {
  rule: DesignRule;
  severity: "warning" | "info";
  /** Elements concerned (the first is the one to look at). */
  ids: string[];
  message: string;
  /** What to do about it, in tool terms. */
  fix: string;
}

export interface DesignResult {
  /** 0-100, higher is better. */
  score: number;
  issues: DesignIssue[];
}

/** A diagram needs this many nodes before the whole-diagram rules (title, legend, ...) apply. */
export const MIN_NODES = 4;
/** Smallest readable text in scene px at 100%. */
export const MIN_FONT_SIZE = 11;
/** Most font families in one diagram. */
export const MAX_FONTS = 3;
/** WCAG AA contrast for normal text; large text (18 px+) needs 3. */
const MIN_CONTRAST = 4.5;
const MIN_CONTRAST_LARGE = 3;

const WEIGHT: Record<DesignRule, number> = {
  "design-title": 8,
  "design-legend": 10,
  "design-hierarchy": 8,
  "design-fonts": 8,
  "design-contrast": 6,
  "design-tiny-text": 4,
  "design-text-overflow": 8,
  "design-plain": 15,
};

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours (null when either is not a solid colour). */
export function contrastRatio(a: string | undefined, b: string | undefined): number | null {
  const ha = a ? resolveColor(a) : null;
  const hb = b ? resolveColor(b) : null;
  if (!ha || !hb || !/^#[0-9a-f]{6}$/i.test(ha) || !/^#[0-9a-f]{6}$/i.test(hb)) return null;
  const [l1, l2] = [luminance(ha), luminance(hb)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Every palette colour once, for `readable`. */
let paletteHexes: string[] | null = null;
const allPaletteHexes = () => (paletteHexes ??= [...new Set(PALETTES.flatMap((p) => Object.values(p.colors)).map((c) => c.toLowerCase()).filter((c) => /^#[0-9a-f]{6}$/.test(c)))]);

/**
 * `fg` if it reaches `min` contrast on `bg`, else the palette colour nearest to it that does (a
 * darker shade of the same hue on a light background), so lint's palette snap keeps it readable.
 * Non-colours pass through.
 */
export function readable(fg: string, bg: string | undefined, min = 4.5): string {
  const f = resolveColor(fg);
  const b = bg && bg !== "transparent" ? resolveColor(bg) : "#ffffff";
  if (!f || !b || !/^#[0-9a-f]{6}$/i.test(f) || !/^#[0-9a-f]{6}$/i.test(b)) return fg;
  if ((contrastRatio(f, b) ?? 21) >= min) return f;
  const [r, g, bl] = hexToRgb(f);
  let best: string | null = null;
  let bestD = Infinity;
  for (const c of allPaletteHexes()) {
    if ((contrastRatio(c, b) ?? 0) < min) continue;
    const [cr, cg, cb] = hexToRgb(c);
    const d = (cr - r) ** 2 + (cg - g) ** 2 + (cb - bl) ** 2;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best ?? (luminance(b) < 0.4 ? "#ffffff" : "#000000");
}

const short = (s: string) => (s.length > 30 ? `${s.slice(0, 29)}…` : s);

/** Check how a diagram looks. `background` is the canvas colour (default white). */
/** The type of the build_diagram diagram(s) among the elements, when they agree on one. */
export function diagramTypeIn(elements: readonly DesignEl[]): string | undefined {
  const types = new Set<string>();
  for (const e of elements) {
    const spec = e.customData?.mydrawDiagramSpec as { type?: unknown } | undefined;
    if (spec && typeof spec === "object") types.add(typeof spec.type === "string" ? spec.type : "architecture");
  }
  return types.size === 1 ? [...types][0] : undefined;
}

export function designCheck(elements: readonly DesignEl[], opts: { background?: string; familyOf?: (fontFamily: number) => string | undefined; type?: string } = {}): DesignResult {
  const live = elements.filter((e) => !e.isDeleted);
  // The diagram's type (build_diagram `type`, else the stored spec's): a mind map, org chart or
  // timeline is not judged by the architecture rules (role colours, legend, arrow hierarchy).
  const type = opts.type ?? diagramTypeIn(live);
  const infra = isInfraType(isDiagramType(type) ? type : undefined);
  const map = new Map(live.map((e) => [e.id, e]));
  const issues: DesignIssue[] = [];
  const push = (rule: DesignRule, ids: string[], message: string, fix: string) => issues.push({ rule, severity: DESIGN_SEVERITY[rule], ids, message, fix });
  const bg = opts.background && opts.background !== "transparent" ? opts.background : "#ffffff";
  const isLegend = (e: DesignEl) => !!e.customData?.mydrawLegend;
  const isZone = (e: DesignEl) => !!e.customData?.mydrawZone;
  const isDecor = (e: DesignEl) => isLegend(e) || !!e.customData?.mydrawStep || !!e.customData?.mydrawStepOf || !!e.customData?.mydrawSteps || !!e.customData?.mydrawBadgeOf || !!e.customData?.mydrawBadge;

  const nodes = live.filter((e) => !isZone(e) && !isDecor(e) && (e.customData?.mydrawNode === "icon" || ((e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond") && (e.boundElements ?? []).some((b) => b.type === "text"))));
  const arrows = live.filter((e) => e.type === "arrow" && !isDecor(e));
  const texts = live.filter((e) => e.type === "text" && (e.text ?? "").trim() && !isDecor(e));
  const big = nodes.length >= MIN_NODES;

  // Title: a free text clearly larger than the labels, above the diagram.
  if (big && type !== "mindmap") {
    const labelSize = Math.max(0, ...texts.filter((t) => t.containerId).map((t) => t.fontSize ?? 0));
    const hasTitle = texts.some((t) => !t.containerId && !t.customData?.mydrawZoneTitle && (t.fontSize ?? 0) >= Math.max(24, labelSize + 6));
    if (!hasTitle) push("design-title", [nodes[0].id], "No title: a reader can't tell what the diagram is about at a glance", "give build_diagram a `title` (and `subtitle`), or add_elements a text of 28-34 px above the diagram");
  }

  // Legend: two or more roles or arrow kinds with no key.
  // Icon nodes explain themselves (icon + caption): only shape nodes' role colours need a key.
  const roles = new Set(nodes.filter((n) => n.customData?.mydrawNode !== "icon").map((n) => n.customData?.mydrawRole).filter((r) => typeof r === "string"));
  const kinds = new Set(arrows.map((a) => a.customData?.mydrawKind).filter((k) => typeof k === "string"));
  if (infra && big && (roles.size >= 3 || kinds.size >= 2) && !live.some(isLegend)) {
    push("design-legend", [nodes[0].id], `${kinds.size >= 2 ? `${kinds.size} arrow kinds` : `${roles.size} node roles`} but no legend`, "add_legend (or build_diagram legend: true)");
  }

  // Hierarchy: many arrows, all the same weight, no kinds: nothing says which path matters.
  if (infra && arrows.length > 6) {
    const widths = new Set(arrows.map((a) => a.strokeWidth ?? 2));
    const colours = new Set(arrows.map((a) => (a.strokeColor ?? "").toLowerCase()));
    if (widths.size === 1 && colours.size === 1) {
      push("design-hierarchy", [arrows[0].id], `All ${arrows.length} arrows look the same: the main path doesn't stand out`, "mark the main path's edges weight primary and management/async ones secondary, and give relationships a kind");
    }
  }

  // Fonts: more than three families reads as noise (weights of one typeface are one family).
  const familyName = (id: number) => (opts.familyOf?.(id) ?? String(id)).replace(/\s+(thin|extralight|light|regular|medium|semibold|bold|extrabold|black|italic)\b/gi, "").trim();
  const families = new Map<string, string>();
  for (const t of texts) if (t.fontFamily !== undefined && !families.has(familyName(t.fontFamily))) families.set(familyName(t.fontFamily), t.id);
  if (families.size > MAX_FONTS) {
    push("design-fonts", [...families.values()], `${families.size} font families: keep to 2-3 (a title font, a body font, a mono for IPs)`, "update_elements fontFamily on the odd ones out, or build_diagram typography");
  }

  const filled = (e: DesignEl) => (e.backgroundColor && e.backgroundColor !== "transparent" ? e.backgroundColor : undefined);
  const shapesBehind = live.filter((e) => (e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond") && filled(e));
  /** The fill under a free text's centre: the last filled shape there (zones, cards), else the canvas. */
  const backdrop = (t: DesignEl): string => {
    const cx = (t.x ?? 0) + (t.width ?? 0) / 2;
    const cy = (t.y ?? 0) + (t.height ?? 0) / 2;
    let fill = bg;
    for (const e of shapesBehind) if (cx >= (e.x ?? 0) && cx <= (e.x ?? 0) + (e.width ?? 0) && cy >= (e.y ?? 0) && cy <= (e.y ?? 0) + (e.height ?? 0)) fill = filled(e)!;
    return fill;
  };

  // Contrast and size of every text against what is behind it.
  for (const t of texts) {
    const size = t.fontSize ?? 16;
    if (size < MIN_FONT_SIZE) push("design-tiny-text", [t.id], `${short((t.text ?? "").trim())} is ${size} px: too small to read`, `update_elements fontSize ${MIN_FONT_SIZE + 1} or more`);
    const container = t.containerId ? map.get(t.containerId) : undefined;
    const behind = container && container.type !== "arrow" ? filled(container) ?? backdrop(t) : container ? bg : backdrop(t);
    // Text on a drawn shape (database, hexagon, ...): its fill is inside the shape's SVG, unknown here.
    const owner = container ?? (typeof t.customData?.mydrawSubtitleOf === "string" ? map.get(t.customData.mydrawSubtitleOf) : undefined);
    const ratio = owner?.customData?.mydrawShape ? null : contrastRatio(t.strokeColor, behind);
    // Faded (muted) text is meant to recede.
    if (ratio !== null && (t.opacity ?? 100) >= 90 && ratio < (size >= 18 ? MIN_CONTRAST_LARGE : MIN_CONTRAST)) {
      push("design-contrast", [t.id, ...(container ? [container.id] : [])], `${short((t.text ?? "").trim())}: text ${t.strokeColor} on ${behind} has contrast ${ratio.toFixed(1)}:1`, "darken the text (a 700-900 shade) or lighten the fill (a 50-100 tint)");
    }
    // Text that doesn't fit its shape (shapes don't grow when a label is set later).
    if (container && container.type !== "arrow" && container.customData?.mydrawNode !== "icon" && (t.height ?? 0) > (container.height ?? 0) + 2) {
      push("design-text-overflow", [t.id, container.id], `${short((t.text ?? "").trim())} is taller than its shape`, "make the shape taller (update_elements height) or shorten the label");
    }
    // Zone titles wider than their zone are cut off by neighbours.
    const zoneId = t.customData?.mydrawZoneTitle;
    const zone = typeof zoneId === "string" ? map.get(zoneId) : undefined;
    if (zone && (t.width ?? 0) > (zone.width ?? 0) - 12) {
      push("design-text-overflow", [t.id, zone.id], `Zone title ${short((t.text ?? "").trim())} is wider than its zone`, "widen the zone or shorten its title");
    }
  }

  // Plain: shapes all white (or all one fill) and no icons: a colourless block diagram.
  const shapes = nodes.filter((n) => n.customData?.mydrawNode !== "icon");
  if (infra && big && shapes.length === nodes.length) {
    const fills = new Set(shapes.map((s) => (s.backgroundColor ?? "transparent").toLowerCase()));
    if (fills.size === 1) {
      push("design-plain", [shapes[0].id], "Every node has the same fill and there are no icons: nothing tells the parts apart", "colour nodes by role (build_diagram look polished, or the polish_diagram recipe) and use icons for known products (search_stencils)");
    }
  }

  const penalty = issues.reduce((s, i) => s + WEIGHT[i.rule], 0);
  return { score: Math.max(0, 100 - penalty), issues };
}
