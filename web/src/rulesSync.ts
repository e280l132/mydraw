// Conditional formatting (plan-upgrades item 10; rules in shared/rules.ts), applied from App's onChange
// and whenever the drawing's rules change. Shapes get the matching rules' look on top of their base
// (kept in customData.mydrawBaseStyle, `ruleUpdate`), and every node (shapes and icon nodes) the
// rules' badges in customData.mydrawRuleBadges, which the badge stage draws (web/src/badgeRender.ts).
// Changes merge into the step that caused them (EVENTUALLY); customData is not in Excalidraw's undo.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { BASE_KEY, evaluate, RULE_STYLE_FIELDS, RULED_KEY, ruleUpdate, type Rule } from "../../shared/rules";
import { getRules } from "./drawingMeta";

type El = ExcalidrawElement;
type Loose = Record<string, unknown>;
export const RULE_BADGES_KEY = "mydrawRuleBadges";

const STYLED = new Set(["rectangle", "ellipse", "diamond"]);

/** A node rules apply to: a shape (not a zone, legend, label) or an icon node container. */
export const isRuleTarget = (e: El) =>
  !e.isDeleted && STYLED.has(e.type) && !e.customData?.mydrawZone && !e.customData?.mydrawLegend && !e.customData?.mydrawStep;

const isIconNode = (e: El) => e.customData?.mydrawNode === "icon";

/** The elements to change so every node shows `rules`. */
export function ruleChanges(elements: readonly El[], rules: readonly Rule[]): El[] {
  const out: El[] = [];
  for (const e of elements) {
    if (!isRuleTarget(e)) continue;
    const data = (e.customData ?? {}) as Loose;
    const hasState = BASE_KEY in data || RULED_KEY in data || RULE_BADGES_KEY in data;
    if (!rules.length && !hasState) continue;
    const r = evaluate(data, rules);
    const next: Loose = { ...data };
    const fields: Loose = {};
    let changed = false;
    if (!isIconNode(e)) {
      const current = Object.fromEntries(RULE_STYLE_FIELDS.map((k) => [k, (e as unknown as Loose)[k]]));
      const u = ruleUpdate(current, data[BASE_KEY] as Loose | undefined, data[RULED_KEY] as Loose | undefined, r.style);
      if (u) {
        Object.assign(fields, u.set);
        if (u.base) next[BASE_KEY] = u.base;
        else delete next[BASE_KEY];
        if (u.applied) next[RULED_KEY] = u.applied;
        else delete next[RULED_KEY];
        changed = true;
      }
    }
    const badges = r.badges.length ? r.badges : null;
    if (JSON.stringify(badges) !== JSON.stringify(data[RULE_BADGES_KEY] ?? null)) {
      if (badges) next[RULE_BADGES_KEY] = badges;
      else delete next[RULE_BADGES_KEY];
      changed = true;
    }
    if (changed) out.push(newElementWith(e, { ...fields, customData: next } as never));
  }
  return out;
}

/** Called from App's onChange (and after the rules change). Returns true when it changed something. */
export function syncRules(api: ExcalidrawImperativeAPI, elements: readonly El[], pointerDown = false): boolean {
  if (pointerDown) return false;
  const changes = ruleChanges(elements, getRules(api));
  if (!changes.length) return false;
  queueMicrotask(() => {
    const byId = new Map(changes.map((c) => [c.id, c]));
    api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e), captureUpdate: CaptureUpdateAction.EVENTUALLY });
  });
  return true;
}

/** How many nodes a rule matches now (rules dialog). */
export function matchCount(elements: readonly El[], rule: Rule): number {
  return elements.filter((e) => isRuleTarget(e) && evaluate((e.customData ?? {}) as Loose, [{ ...rule, enabled: true }]).matched.length > 0).length;
}

/** Property keys used in the drawing (for the rule editor's suggestions). */
export function propertyKeysIn(elements: readonly El[]): string[] {
  const keys = new Set<string>();
  for (const e of elements) if (isRuleTarget(e)) for (const k of Object.keys(e.customData ?? {})) if (!k.startsWith("mydraw")) keys.add(k);
  return [...keys].sort();
}
