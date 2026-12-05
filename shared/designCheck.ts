// Design critic (pure; tests/designCheck.test.ts): how a diagram LOOKS, next to lint's geometry
// rules. A diagram can have no overlaps and still read badly: no title, a rainbow of colours with no
// key, every arrow the same weight, five fonts, grey text on a grey fill, labels cut off. These
// checks find that, so build_diagram can report it (`design`), lint_diagram can list it
// (design-* rules) and Ask Claude can send it back for one more round of fixes.
import { hexToRgb } from "./colorMath";
import { resolveColor } from "./palettes";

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

const short = (s: string) => (s.length > 30 ? `${s.slice(0, 29)}…` : s);

/** Check how a diagram looks. `background` is the canvas colour (default white). */
export function designCheck(elements: readonly DesignEl[], opts: { background?: string } = {}): DesignResult {
  const live = elements.filter((e) => !e.isDeleted);
  const map = new Map(live.map((e) => [e.id, e]));
  const issues: DesignIssue[] = [];
  const push = (rule: DesignRule, ids: string[], message: string, fix: string) => issues.push({ rule, severity: DESIGN_SEVERITY[rule], ids, message, fix });
  const bg = opts.background && opts.background !== "transparent" ? opts.background : "#ffffff";
  const isLegend = (e: DesignEl) => !!e.customData?.mydrawLegend;
  const isZone = (e: DesignEl) => !!e.customData?.mydrawZone;
  const isDecor = (e: DesignEl) => isLegend(e) || !!e.customData?.mydrawStep || !!e.customData?.mydrawSteps || !!e.customData?.mydrawBadgeOf;

  const nodes = live.filter((e) => !isZone(e) && !isDecor(e) && (e.customData?.mydrawNode === "icon" || ((e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond") && (e.boundElements ?? []).some((b) => b.type === "text"))));
  const arrows = live.filter((e) => e.type === "arrow" && !isDecor(e));
  const texts = live.filter((e) => e.type === "text" && (e.text ?? "").trim() && !e.customData?.mydrawLegend);
  const big = nodes.length >= MIN_NODES;

  // Title: a free text clearly larger than the labels, above the diagram.
  if (big) {
    const labelSize = Math.max(0, ...texts.filter((t) => t.containerId).map((t) => t.fontSize ?? 0));
    const hasTitle = texts.some((t) => !t.containerId && !t.customData?.mydrawZoneTitle && (t.fontSize ?? 0) >= Math.max(24, labelSize + 6));
    if (!hasTitle) push("design-title", [nodes[0].id], "No title: a reader can't tell what the diagram is about at a glance", "give build_diagram a `title` (and `subtitle`), or add_elements a text of 28-34 px above the diagram");
  }

  // Legend: two or more roles or arrow kinds with no key.
  const roles = new Set(nodes.map((n) => n.customData?.mydrawRole).filter((r) => typeof r === "string"));
  const kinds = new Set(arrows.map((a) => a.customData?.mydrawKind).filter((k) => typeof k === "string"));
  if (big && (roles.size >= 3 || kinds.size >= 2) && !live.some(isLegend)) {
    push("design-legend", [nodes[0].id], `${kinds.size >= 2 ? `${kinds.size} arrow kinds` : `${roles.size} node roles`} but no legend`, "add_legend (or build_diagram legend: true)");
  }

  // Hierarchy: many arrows, all the same weight, no kinds: nothing says which path matters.
  if (arrows.length > 6) {
    const widths = new Set(arrows.map((a) => a.strokeWidth ?? 2));
    const colours = new Set(arrows.map((a) => (a.strokeColor ?? "").toLowerCase()));
    if (widths.size === 1 && colours.size === 1) {
      push("design-hierarchy", [arrows[0].id], `All ${arrows.length} arrows look the same: the main path doesn't stand out`, "mark the main path's edges weight primary and management/async ones secondary, and give relationships a kind");
    }
  }

  // Fonts: more than three families reads as noise.
  const families = new Map<number, string>();
  for (const t of texts) if (t.fontFamily !== undefined && !families.has(t.fontFamily)) families.set(t.fontFamily, t.id);
  if (families.size > MAX_FONTS) {
    push("design-fonts", [...families.values()], `${families.size} font families: keep to 2-3 (a title font, a body font, a mono for IPs)`, "update_elements fontFamily on the odd ones out, or build_diagram typography");
  }

  // Contrast and size of every text against what is behind it.
  for (const t of texts) {
    const size = t.fontSize ?? 16;
    if (size < MIN_FONT_SIZE) push("design-tiny-text", [t.id], `${short((t.text ?? "").trim())} is ${size} px: too small to read`, `update_elements fontSize ${MIN_FONT_SIZE + 1} or more`);
    const container = t.containerId ? map.get(t.containerId) : undefined;
    const behind = container && container.type !== "arrow" && container.backgroundColor && container.backgroundColor !== "transparent" ? container.backgroundColor : bg;
    const ratio = contrastRatio(t.strokeColor, behind);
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
  if (big && shapes.length === nodes.length) {
    const fills = new Set(shapes.map((s) => (s.backgroundColor ?? "transparent").toLowerCase()));
    if (fills.size === 1) {
      push("design-plain", [shapes[0].id], "Every node has the same fill and there are no icons: nothing tells the parts apart", "colour nodes by role (build_diagram look polished, or the polish_diagram recipe) and use icons for known products (search_stencils)");
    }
  }

  const penalty = issues.reduce((s, i) => s + WEIGHT[i.rule], 0);
  return { score: Math.max(0, 100 - penalty), issues };
}
