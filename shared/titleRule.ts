// Keeps a built diagram's title hairline as wide as the diagram (tests/titleRule.test.ts).
//
// build_diagram draws the rule under the title across the diagram as laid out. A node moved past
// the right edge afterwards (agent move, rebuild with pins) left the rule stopping short; the
// executor's commit() refits it.

export interface RuleEl {
  id: string;
  type: string;
  x: number;
  width: number;
  isDeleted?: boolean;
  containerId?: string | null;
  customData?: Record<string, unknown> | null;
}

/** Title rules whose width no longer reaches their diagram's right edge (or overshoots it): id -> width. */
export function titleRuleWidths(elements: readonly RuleEl[]): Map<string, number> {
  const out = new Map<string, number>();
  const live = elements.filter((e) => !e.isDeleted);
  for (const rule of live) {
    if (rule.type !== "line" || !rule.customData?.mydrawTitleRule) continue;
    const d = rule.customData.mydrawDiagram;
    if (typeof d !== "string") continue;
    let right = -Infinity;
    for (const e of live) {
      if (e === rule || e.customData?.mydrawDiagram !== d || e.containerId) continue;
      right = Math.max(right, e.x + e.width);
    }
    if (!Number.isFinite(right)) continue;
    const want = Math.round((right - rule.x) * 10) / 10;
    if (want > 20 && Math.abs(want - rule.width) > 1) out.set(rule.id, want);
  }
  return out;
}
