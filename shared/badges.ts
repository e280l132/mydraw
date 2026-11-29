// Data badges (plan-upgrades item 11). Pure. Small indicators drawn on a shape from its data: a status
// dot, a text pill ("VLAN 10"), a progress bar (0-100) or a glyph. Stored on the shape / icon node as
// `customData.mydrawBadges`, or added by a matching rule (shared/rules.ts). They are not elements:
// the element pipeline's `after` stage draws them (web/src/badgeRender.ts), so they move, resize and
// hide with their shape and show in every export.
import { valueOf } from "./placeholders";
import { resolveColor } from "./palettes";

export const BADGE_KINDS = ["dot", "text", "progress", "icon"] as const;
export type BadgeKind = (typeof BADGE_KINDS)[number];
export const BADGE_POSITIONS = ["top-right", "top-left", "bottom-right", "bottom-left", "top", "bottom"] as const;
export type BadgePosition = (typeof BADGE_POSITIONS)[number];

export interface Badge {
  kind: BadgeKind;
  /** Property shown (its value); else `value`. */
  key?: string;
  value?: string;
  /** Value -> colour (dot, text background), e.g. {up: "green", down: "red"}. */
  colorMap?: Record<string, string>;
  color?: string;
  position?: BadgePosition;
  /** The glyph of an icon badge ("⚠", "★", "🔒"); also the fallback while a stencil loads. */
  icon?: string;
  /** An icon badge drawn from a stencil: its id or a "Collection:query" search ("Dashboard Icons:proxmox"). */
  stencil?: string;
  /** Set when a rule added it (not stored). */
  rule?: string;
}

export const BADGES_KEY = "mydrawBadges";

/** Status words -> colours, for dots without a colour map. */
export const STATUS_COLORS: Record<string, string> = {
  up: "#2f9e44",
  ok: "#2f9e44",
  running: "#2f9e44",
  healthy: "#2f9e44",
  online: "#2f9e44",
  active: "#2f9e44",
  true: "#2f9e44",
  yes: "#2f9e44",
  warn: "#f08c00",
  warning: "#f08c00",
  degraded: "#f08c00",
  pending: "#f08c00",
  starting: "#f08c00",
  down: "#e03131",
  error: "#e03131",
  failed: "#e03131",
  stopped: "#e03131",
  offline: "#e03131",
  exited: "#e03131",
  dead: "#e03131",
  false: "#e03131",
  no: "#e03131",
};
export const UNKNOWN_COLOR = "#adb5bd";

/** What to draw for one badge. */
export interface ShownBadge {
  kind: BadgeKind;
  position: BadgePosition;
  text: string;
  color: string;
  /** Progress 0..1. */
  fraction: number;
  /** Icon badges: the stencil to draw (the glyph in `text` is the fallback). */
  stencil?: string;
  width: number;
  height: number;
}

const colorFor = (b: Badge, value: string): string => {
  if (b.colorMap) {
    for (const [k, c] of Object.entries(b.colorMap)) if (k.toLowerCase() === value.toLowerCase()) return resolveColor(c) ?? UNKNOWN_COLOR;
  }
  if (b.color) return resolveColor(b.color) ?? UNKNOWN_COLOR;
  return STATUS_COLORS[value.trim().toLowerCase()] ?? UNKNOWN_COLOR;
};

/** Rough width of a badge text at 11 px (no DOM in pure code; the renderer measures for real). */
export const textWidth = (s: string): number => Math.ceil(s.length * 6.4);

/** The badges to draw for `props` (a badge whose property is missing is not drawn, except fixed values). */
export function showBadges(badges: readonly Badge[], props: Record<string, unknown> | null | undefined, measure: (s: string) => number = textWidth): ShownBadge[] {
  const out: ShownBadge[] = [];
  for (const b of badges) {
    const value = b.key ? valueOf(props, b.key) : (b.value ?? null);
    const position = b.position ?? (b.kind === "dot" ? "top-right" : b.kind === "progress" ? "bottom" : b.kind === "icon" ? "top-left" : "top");
    if (b.kind === "icon") {
      const glyph = b.icon ?? (b.stencil ? "" : (b.value ?? ""));
      if ((!glyph && !b.stencil) || (b.key && value === null)) continue;
      out.push({ kind: "icon", position, text: glyph, color: b.color ? colorFor(b, "") : "#000000", fraction: 0, width: b.stencil ? 18 : 16, height: b.stencil ? 18 : 16, ...(b.stencil ? { stencil: b.stencil } : {}) });
      continue;
    }
    if (value === null) continue;
    if (b.kind === "dot") out.push({ kind: "dot", position, text: value, color: colorFor(b, value), fraction: 0, width: 12, height: 12 });
    else if (b.kind === "text") out.push({ kind: "text", position, text: value, color: b.colorMap || b.color ? colorFor(b, value) : "#495057", fraction: 0, width: measure(value) + 10, height: 16 });
    else {
      const n = Number(value.replace(/%$/, ""));
      if (!Number.isFinite(n)) continue;
      const fraction = Math.max(0, Math.min(1, n / 100));
      const color = b.colorMap || b.color ? colorFor(b, value) : fraction >= 0.9 ? "#e03131" : fraction >= 0.7 ? "#f08c00" : "#2f9e44";
      out.push({ kind: "progress", position, text: value, color, fraction, width: 0, height: 6 });
    }
  }
  return out;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where each badge goes on `box` (scene units). Corner badges sit on the corner (half outside), several
 * in one corner line up inwards; top/bottom pills are centred on the edge; progress bars run along the
 * bottom inside the shape.
 */
export function badgeLayout(box: Box, shown: readonly ShownBadge[]): (ShownBadge & Box)[] {
  const used: Record<string, number> = {};
  const gap = 3;
  return shown.map((b) => {
    if (b.kind === "progress") {
      const w = Math.max(20, box.width - 16);
      const n = used.progress ?? 0;
      used.progress = n + 1;
      return { ...b, x: box.x + (box.width - w) / 2, y: box.y + box.height - 10 - n * (b.height + gap), width: w, height: b.height };
    }
    const n = used[b.position] ?? 0;
    used[b.position] = n + b.width + gap;
    const right = b.position.endsWith("right");
    const bottom = b.position.startsWith("bottom");
    // Corner badges are centred on the corner and stack inwards; top/bottom ones stack to the right.
    const x = b.position === "top" || b.position === "bottom" ? box.x + box.width / 2 - b.width / 2 + n : right ? box.x + box.width - b.width / 2 - n : box.x - b.width / 2 + n;
    const y = bottom ? box.y + box.height - b.height / 2 : box.y - b.height / 2;
    return { ...b, x, y, width: b.width, height: b.height };
  });
}

/** Untrusted badges (file, agent) -> badges; invalid ones dropped. */
export function normalizeBadges(raw: unknown): Badge[] {
  if (raw === undefined || raw === null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out: Badge[] = [];
  for (const x of list) {
    if (typeof x === "string") {
      // Shorthand: "status" = a status dot from the `status` property.
      if (x.trim()) out.push({ kind: "dot", key: x.trim() });
      continue;
    }
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const kind = (BADGE_KINDS.includes(r.kind as never) ? r.kind : "dot") as BadgeKind;
    const b: Badge = { kind };
    if (typeof r.key === "string" && r.key.trim()) b.key = r.key.trim();
    if (r.value !== undefined && r.value !== null && String(r.value).trim()) b.value = String(r.value).slice(0, 60);
    if (!b.key && b.value === undefined && !(kind === "icon" && (typeof r.icon === "string" || typeof r.stencil === "string"))) continue;
    if (BADGE_POSITIONS.includes(r.position as never)) b.position = r.position as BadgePosition;
    if (typeof r.color === "string" && resolveColor(r.color)) b.color = resolveColor(r.color)!;
    if (r.colorMap && typeof r.colorMap === "object") {
      const m: Record<string, string> = {};
      for (const [k, v] of Object.entries(r.colorMap as Record<string, unknown>)) if (typeof v === "string" && resolveColor(v)) m[k] = resolveColor(v)!;
      if (Object.keys(m).length) b.colorMap = m;
    }
    if (typeof r.icon === "string" && r.icon.trim()) b.icon = [...r.icon.trim()].slice(0, 2).join("");
    if (kind === "icon" && typeof r.stencil === "string" && r.stencil.trim()) b.stencil = r.stencil.trim().slice(0, 200);
    out.push(b);
  }
  return out;
}

/** Badges stored on an element. */
export const badgesOf = (customData: Record<string, unknown> | null | undefined): Badge[] => normalizeBadges(customData?.[BADGES_KEY]);
