// Conditional formatting (plan-upgrades item 10). Pure. Ordered rules on a node's properties change its
// look live: `status = down -> fill red`, `cpu > 80 -> outline orange`. Rules belong to the drawing
// (the file's "mydrawData" key, shared/drawingMeta.ts). Later rules win where they set the same field.
// A rule may also add badges (item 11, shared/badges.ts).
// The base look is kept in `customData.mydrawBaseStyle` the first time a rule changes an element, so
// switching a rule off (or the data no longer matching) restores it; `ruleUpdate` works that out.
import { valueOf } from "./placeholders";
import { resolveColor } from "./palettes";
import { normalizeBadges, type Badge } from "./badges";

export const RULE_OPS = ["=", "!=", ">", "<", ">=", "<=", "contains", "empty", "notEmpty"] as const;
export type RuleOp = (typeof RULE_OPS)[number];

export interface Condition {
  key: string;
  op: RuleOp;
  value?: string;
}

/** The look a rule sets (element fields). Colors are hex. */
export interface RuleStyle {
  backgroundColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  fillStyle?: "solid" | "hachure" | "cross-hatch";
  opacity?: number;
}
export const RULE_STYLE_FIELDS = ["backgroundColor", "strokeColor", "strokeWidth", "strokeStyle", "fillStyle", "opacity"] as const;
export type RuleStyleField = (typeof RULE_STYLE_FIELDS)[number];

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  /** A set name ("status view"): sets are switched on/off together in the dialog. */
  set?: string;
  when: Condition[];
  match: "all" | "any";
  style?: RuleStyle;
  badges?: Badge[];
}

export const BASE_KEY = "mydrawBaseStyle";
export const RULED_KEY = "mydrawRuleStyle";

const num = (s: string | null | undefined): number | null => {
  if (s === null || s === undefined || s.trim() === "") return null;
  const n = Number(s.trim().replace(/%$/, ""));
  return Number.isFinite(n) ? n : null;
};

export function conditionHolds(c: Condition, props: Record<string, unknown> | null | undefined): boolean {
  const v = valueOf(props, c.key);
  if (c.op === "empty") return v === null;
  if (c.op === "notEmpty") return v !== null;
  if (v === null) return c.op === "!=";
  const want = c.value ?? "";
  const a = num(v);
  const b = num(want);
  switch (c.op) {
    case "=":
      return a !== null && b !== null ? a === b : v.toLowerCase() === want.toLowerCase();
    case "!=":
      return a !== null && b !== null ? a !== b : v.toLowerCase() !== want.toLowerCase();
    case "contains":
      return v.toLowerCase().includes(want.toLowerCase());
    default:
      if (a === null || b === null) return false;
      return c.op === ">" ? a > b : c.op === "<" ? a < b : c.op === ">=" ? a >= b : a <= b;
  }
}

export function ruleMatches(r: Rule, props: Record<string, unknown> | null | undefined): boolean {
  if (!r.enabled || !r.when.length) return false;
  return r.match === "any" ? r.when.some((c) => conditionHolds(c, props)) : r.when.every((c) => conditionHolds(c, props));
}

/** The combined style and badges of every matching rule (in order, later wins). */
export function evaluate(props: Record<string, unknown> | null | undefined, rules: readonly Rule[]): { style: RuleStyle; badges: Badge[]; matched: string[] } {
  const style: RuleStyle = {};
  const badges: Badge[] = [];
  const matched: string[] = [];
  for (const r of rules) {
    if (!ruleMatches(r, props)) continue;
    matched.push(r.id);
    Object.assign(style, r.style ?? {});
    for (const b of r.badges ?? []) badges.push({ ...b, rule: r.id });
  }
  return { style, badges, matched };
}

type Fields = Partial<Record<RuleStyleField, unknown>>;

/**
 * The element fields to set for `style` on an element whose current fields are `current`, whose stored
 * base is `base` and last applied rule style is `applied` (both from customData). Returns null when
 * nothing changes. `base: null` in the result = forget the base (no rule applies any more).
 */
export function ruleUpdate(current: Fields, base: Fields | null | undefined, applied: Fields | null | undefined, style: RuleStyle): { set: Fields; base: Fields | null; applied: Fields | null } | null {
  const want = style as Fields;
  const has = Object.keys(want).length > 0;
  if (!has && !base) return null;
  const nextBase: Fields = { ...(base ?? {}) };
  // Hand edits of a field the rule controls go into the base (they show once the rule stops).
  for (const k of RULE_STYLE_FIELDS) {
    if (applied && k in applied && current[k] !== applied[k] && k in nextBase) nextBase[k] = current[k];
  }
  // Fields the new style touches for the first time: remember what the user had.
  for (const k of Object.keys(want) as RuleStyleField[]) if (!(k in nextBase)) nextBase[k] = current[k];
  const set: Fields = {};
  for (const k of RULE_STYLE_FIELDS) {
    if (k in want) {
      if (current[k] !== want[k]) set[k] = want[k];
    } else if (k in nextBase && current[k] !== nextBase[k] && applied && k in applied) {
      set[k] = nextBase[k]; // the rule let go of this field
    }
  }
  // Fields no rule touches any more drop out of the base.
  for (const k of Object.keys(nextBase) as RuleStyleField[]) if (!(k in want)) delete nextBase[k];
  const outBase = Object.keys(nextBase).length ? nextBase : null;
  const outApplied = has ? { ...want } : null;
  const same = !Object.keys(set).length && JSON.stringify(outBase) === JSON.stringify(base ?? null) && JSON.stringify(outApplied) === JSON.stringify(applied ?? null);
  return same ? null : { set, base: outBase, applied: outApplied };
}

// ---------- validation (rules come from files and agents) ----------

const STROKE_STYLES = ["solid", "dashed", "dotted"] as const;
const FILL_STYLES = ["solid", "hachure", "cross-hatch"] as const;

export function normalizeRuleStyle(raw: unknown): RuleStyle {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: RuleStyle = {};
  const color = (v: unknown) => (typeof v === "string" ? resolveColor(v) : null);
  const fill = color(r.backgroundColor ?? r.fill);
  if (fill) out.backgroundColor = fill;
  const stroke = color(r.strokeColor ?? r.stroke ?? r.outline);
  if (stroke) out.strokeColor = stroke;
  const w = Number(r.strokeWidth);
  if (r.strokeWidth !== undefined && Number.isFinite(w) && w > 0) out.strokeWidth = Math.min(32, w);
  if (STROKE_STYLES.includes(r.strokeStyle as never)) out.strokeStyle = r.strokeStyle as RuleStyle["strokeStyle"];
  if (FILL_STYLES.includes(r.fillStyle as never)) out.fillStyle = r.fillStyle as RuleStyle["fillStyle"];
  else if (out.backgroundColor) out.fillStyle = "solid"; // a fill colour you can see
  const o = Number(r.opacity);
  if (r.opacity !== undefined && Number.isFinite(o)) out.opacity = Math.max(0, Math.min(100, o));
  return out;
}

function normalizeCondition(raw: unknown): Condition | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const key = typeof r.key === "string" ? r.key.trim() : "";
  const op = (r.op ?? "=") as RuleOp;
  if (!key || !RULE_OPS.includes(op)) return null;
  const c: Condition = { key, op };
  if (op !== "empty" && op !== "notEmpty") c.value = r.value === undefined || r.value === null ? "" : String(r.value);
  return c;
}

/** Untrusted rules (file, agent) -> rules; invalid entries dropped, ids made unique. */
export function normalizeRules(raw: unknown): Rule[] {
  if (!Array.isArray(raw)) return [];
  const out: Rule[] = [];
  const ids = new Set<string>();
  for (const [i, x] of raw.entries()) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const when = (Array.isArray(r.when) ? r.when : r.when ? [r.when] : []).map(normalizeCondition).filter((c): c is Condition => !!c);
    if (!when.length) continue;
    let id = typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 64) : `rule-${i + 1}`;
    while (ids.has(id)) id = `${id}-2`;
    ids.add(id);
    const style = normalizeRuleStyle(r.style ?? r.then);
    const badges = normalizeBadges(r.badges);
    out.push({
      id,
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 80) : describeRule(when),
      enabled: r.enabled !== false,
      ...(typeof r.set === "string" && r.set.trim() ? { set: r.set.trim().slice(0, 40) } : {}),
      when,
      match: r.match === "any" ? "any" : "all",
      ...(Object.keys(style).length ? { style } : {}),
      ...(badges.length ? { badges } : {}),
    });
  }
  return out;
}

export const describeCondition = (c: Condition): string => (c.op === "empty" ? `${c.key} is empty` : c.op === "notEmpty" ? `${c.key} is set` : `${c.key} ${c.op} ${c.value ?? ""}`.trim());
export const describeRule = (when: readonly Condition[], match: "all" | "any" = "all"): string => when.map(describeCondition).join(match === "any" ? " or " : " and ");
