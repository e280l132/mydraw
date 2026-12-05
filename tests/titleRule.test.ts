import { describe, expect, it } from "vitest";
import { titleRuleWidths } from "../shared/titleRule";

describe("titleRuleWidths", () => {
  const d = { mydrawDiagram: "d1" };
  it("refits a rule to its diagram's right edge", () => {
    const els = [
      { id: "r", type: "line", x: 0, width: 500, customData: { ...d, mydrawTitleRule: true } },
      { id: "n1", type: "rectangle", x: 100, width: 100, customData: d },
      { id: "n2", type: "rectangle", x: 600, width: 100, customData: d },
      { id: "other", type: "rectangle", x: 2000, width: 100, customData: { mydrawDiagram: "d2" } },
    ];
    expect(titleRuleWidths(els).get("r")).toBe(700);
    expect(titleRuleWidths([els[0], { ...els[1], x: 400 }]).size).toBe(0);
  });
});
