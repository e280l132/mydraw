// Contextual tips: one short line about a feature that fits what is selected, shown once each
// (Settings → Help → Show tips; seen ids live in settings.help.seenTips). Pure: App picks, shows
// it as a toast and records it. Ordered most specific first.
import type { SelectionInfo } from "./commands";

export interface Tip {
  id: string;
  text: string;
  when(sel: SelectionInfo): boolean;
}

export const TIPS: readonly Tip[] = [
  { id: "picture", when: (s) => s.picture, text: "Tip: right-click a picture of a diagram → Rebuild as diagram, and Claude redraws it as shapes you can edit." },
  { id: "strokes", when: (s) => s.strokes, text: "Tip: right-click pen strokes → Clean up sketch turns rough boxes and arrows into real ones." },
  { id: "table", when: (s) => s.table, text: "Tip: right-click a table cell to add rows or columns, or copy the table as CSV or Markdown." },
  { id: "lane", when: (s) => s.lane, text: "Tip: right-click a lane to add, move or rename lanes; shapes in a lane move with it." },
  { id: "zone", when: (s) => s.zone, text: "Tip: right-click a zone to fold it, fit it to its contents or change its kind. Shapes dragged in join it." },
  { id: "instance", when: (s) => s.instance, text: "Tip: double-click a component copy to edit the component; every copy follows." },
  { id: "pair", when: (s) => s.nodes === 2, text: "Tip: with two shapes selected, right-click → Trace path between highlights every route from one to the other." },
  { id: "many", when: (s) => s.count >= 3, text: "Tip: right-click a selection → Layout to align, distribute, make the same size or tidy it." },
];

/** The first tip that fits the selection and has not been shown. */
export function pickTip(sel: SelectionInfo, seen: readonly string[]): Tip | null {
  return TIPS.find((t) => !seen.includes(t.id) && t.when(sel)) ?? null;
}
