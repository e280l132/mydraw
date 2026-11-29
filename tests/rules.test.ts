import { describe, expect, it } from "vitest";
import { conditionHolds, describeRule, evaluate, normalizeRules, ruleUpdate } from "../shared/rules";
import { badgeLayout, normalizeBadges, showBadges } from "../shared/badges";

describe("conditionHolds", () => {
  const p = { status: "Down", cpu: "85", address: "10.0.0.1", tags: "edge,prod" };
  it("compares text case-insensitively and numbers numerically", () => {
    expect(conditionHolds({ key: "status", op: "=", value: "down" }, p)).toBe(true);
    expect(conditionHolds({ key: "status", op: "!=", value: "down" }, p)).toBe(false);
    expect(conditionHolds({ key: "cpu", op: ">", value: "80" }, p)).toBe(true);
    expect(conditionHolds({ key: "cpu", op: "<=", value: "80" }, p)).toBe(false);
    expect(conditionHolds({ key: "cpu", op: "=", value: "85.0" }, p)).toBe(true);
    expect(conditionHolds({ key: "tags", op: "contains", value: "PROD" }, p)).toBe(true);
  });
  it("uses property aliases; missing values", () => {
    expect(conditionHolds({ key: "ip", op: "notEmpty" }, p)).toBe(true);
    expect(conditionHolds({ key: "vlan", op: "empty" }, p)).toBe(true);
    expect(conditionHolds({ key: "vlan", op: "!=", value: "10" }, p)).toBe(true);
    expect(conditionHolds({ key: "vlan", op: ">", value: "1" }, p)).toBe(false);
    expect(conditionHolds({ key: "status", op: ">", value: "1" }, p)).toBe(false);
  });
});

describe("evaluate", () => {
  const rules = normalizeRules([
    { id: "down", when: { key: "status", op: "=", value: "down" }, style: { fill: "red" } },
    { id: "hot", when: [{ key: "cpu", op: ">", value: 80 }], style: { stroke: "orange", strokeWidth: 4 } },
    { id: "off", enabled: false, when: { key: "status", op: "notEmpty" }, style: { fill: "blue" } },
    { id: "db", when: { key: "role", op: "=", value: "db" }, badges: [{ kind: "text", value: "DB" }] },
  ]);
  it("merges matching rules in order; disabled ones don't count", () => {
    const r = evaluate({ status: "down", cpu: 90 }, rules);
    expect(r.matched).toEqual(["down", "hot"]);
    expect(r.style).toMatchObject({ backgroundColor: expect.stringMatching(/^#/), fillStyle: "solid", strokeWidth: 4 });
    expect(r.style.strokeColor).toMatch(/^#/);
    expect(evaluate({ role: "db" }, rules).badges).toEqual([{ kind: "text", value: "DB", rule: "db" }]);
    expect(evaluate({}, rules).matched).toEqual([]);
  });
  it("match any", () => {
    const [r] = normalizeRules([{ when: [{ key: "a", op: "=", value: "1" }, { key: "b", op: "=", value: "1" }], match: "any", style: { fill: "red" } }]);
    expect(evaluate({ b: "1" }, [r]).matched).toHaveLength(1);
  });
});

describe("normalizeRules", () => {
  it("drops invalid rules, names them, keeps ids unique", () => {
    const r = normalizeRules([{ when: [] }, { id: "x", when: { key: "s", op: "bogus" } }, { id: "a", when: { key: "s", op: "=", value: 1 } }, { id: "a", when: { key: "t", op: "empty" } }, "nope"]);
    expect(r.map((x) => x.id)).toEqual(["a", "a-2"]);
    expect(r[0].name).toBe("s = 1");
    expect(r[1].when[0]).toEqual({ key: "t", op: "empty" });
    expect(normalizeRules(null)).toEqual([]);
    expect(describeRule([{ key: "a", op: ">", value: "1" }, { key: "b", op: "notEmpty" }], "any")).toBe("a > 1 or b is set");
  });
});

describe("ruleUpdate", () => {
  it("first apply keeps the base; steady state does nothing", () => {
    const u = ruleUpdate({ backgroundColor: "#fff", strokeColor: "#000" }, null, null, { backgroundColor: "#f00" })!;
    expect(u).toEqual({ set: { backgroundColor: "#f00" }, base: { backgroundColor: "#fff" }, applied: { backgroundColor: "#f00" } });
    expect(ruleUpdate({ backgroundColor: "#f00" }, u.base, u.applied, { backgroundColor: "#f00" })).toBeNull();
  });
  it("stopping restores the base and forgets it", () => {
    expect(ruleUpdate({ backgroundColor: "#f00" }, { backgroundColor: "#fff" }, { backgroundColor: "#f00" }, {})).toEqual({ set: { backgroundColor: "#fff" }, base: null, applied: null });
    expect(ruleUpdate({ backgroundColor: "#fff" }, null, null, {})).toBeNull();
  });
  it("a hand edit under a rule becomes the base", () => {
    const u = ruleUpdate({ backgroundColor: "#00f" }, { backgroundColor: "#fff" }, { backgroundColor: "#f00" }, { backgroundColor: "#f00" })!;
    expect(u.base).toEqual({ backgroundColor: "#00f" });
    expect(u.set).toEqual({ backgroundColor: "#f00" });
    expect(ruleUpdate({ backgroundColor: "#f00" }, u.base, u.applied, {})!.set).toEqual({ backgroundColor: "#00f" });
  });
  it("switching fields restores the old one", () => {
    const u = ruleUpdate({ backgroundColor: "#f00", strokeColor: "#000" }, { backgroundColor: "#fff" }, { backgroundColor: "#f00" }, { strokeColor: "#fa0" })!;
    expect(u.set).toEqual({ backgroundColor: "#fff", strokeColor: "#fa0" });
    expect(u.base).toEqual({ strokeColor: "#000" });
  });
});

describe("badges", () => {
  it("normalizes, with a status-dot shorthand", () => {
    expect(normalizeBadges("status")).toEqual([{ kind: "dot", key: "status" }]);
    expect(normalizeBadges([{ kind: "text", key: "vlan", position: "top" }, { kind: "bogus" }, { kind: "icon", icon: "⚠️x" }])).toEqual([
      { kind: "text", key: "vlan", position: "top" },
      { kind: "icon", icon: "⚠️" },
    ]);
  });
  it("stencil icon badges", () => {
    const b = normalizeBadges([{ kind: "icon", stencil: "Dashboard Icons:grafana" }, { kind: "icon", stencil: "x", icon: "⚠" }]);
    expect(b).toEqual([{ kind: "icon", stencil: "Dashboard Icons:grafana" }, { kind: "icon", stencil: "x", icon: "⚠" }]);
    const s = showBadges(b, {});
    expect(s.map((x) => [x.stencil, x.text, x.width])).toEqual([["Dashboard Icons:grafana", "", 18], ["x", "⚠", 18]]);
  });
  it("shows values with colours; missing values hide the badge", () => {
    const s = showBadges(normalizeBadges([{ kind: "dot", key: "status" }, { kind: "text", key: "vlan" }, { kind: "progress", key: "cpu" }, { kind: "dot", key: "x", colorMap: { a: "blue" } }]), { status: "down", cpu: "95", x: "A" });
    expect(s.map((b) => [b.kind, b.text, b.color])).toEqual([
      ["dot", "down", "#e03131"],
      ["progress", "95", "#e03131"],
      ["dot", "A", expect.stringMatching(/^#/)],
    ]);
    expect(s[1].fraction).toBeCloseTo(0.95);
    expect(showBadges([{ kind: "dot", key: "status" }], { status: "weird" })[0].color).toBe("#adb5bd");
  });
  it("lays badges out on the box", () => {
    const box = { x: 0, y: 0, width: 100, height: 50 };
    const [a, b, bar] = badgeLayout(box, showBadges([{ kind: "dot", value: "up" }, { kind: "dot", value: "down" }, { kind: "progress", value: "50" }], {}));
    expect([a.x, a.y]).toEqual([94, -6]);
    expect(b.x).toBeLessThan(a.x);
    expect(bar).toMatchObject({ x: 8, width: 84, y: 40 });
  });
});
