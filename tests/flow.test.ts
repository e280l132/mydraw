import { describe, expect, it } from "vitest";
import { dashOffsetAt, describeFlow, flowCss, flowDuration, flowOf, flowPatch, flowPeriod, flowStyleFor, flowable, normalizeFlow, resolveFlowInput, sameFlow, withFlow, FLOW_PX_PER_SECOND } from "../shared/flow";

describe("flow input", () => {
  it("resolves the accepted forms", () => {
    expect(resolveFlowInput(true)).toEqual({ speed: "normal" });
    expect(resolveFlowInput(true, { speed: "fast" })).toEqual({ speed: "fast" });
    expect(resolveFlowInput("slow")).toEqual({ speed: "slow" });
    expect(resolveFlowInput({ speed: "fast" })).toEqual({ speed: "fast" });
    expect(resolveFlowInput({}, { speed: "slow" })).toEqual({ speed: "slow" });
    for (const off of [false, null, "none", "off", { speed: "none" }]) expect(resolveFlowInput(off, { speed: "slow" })).toBeNull();
  });
  it("rejects anything else", () => {
    expect(() => resolveFlowInput("turbo")).toThrow(/flow must be/);
    expect(() => resolveFlowInput({ speed: "turbo" })).toThrow(/flow speed/);
    expect(() => resolveFlowInput(3)).toThrow(/flow must be/);
  });
  it("validates stored data", () => {
    expect(normalizeFlow({ speed: "fast" })).toEqual({ speed: "fast" });
    expect(normalizeFlow({ speed: "warp" })).toEqual({ speed: "normal" });
    expect(normalizeFlow(null)).toBeNull();
    expect(normalizeFlow("fast")).toBeNull();
  });
});

describe("flow storage", () => {
  it("sets and clears the key without touching others", () => {
    const d = withFlow({ a: 1 }, { speed: "slow" });
    expect(d).toEqual({ a: 1, mydrawFlow: { speed: "slow" } });
    expect(flowOf({ customData: d })).toEqual({ speed: "slow" });
    expect(withFlow(d, null)).toEqual({ a: 1 });
    expect(withFlow(undefined, null)).toEqual({});
  });
  it("forces a dash only on a solid arrow", () => {
    expect(flowPatch({ strokeStyle: "solid" }, { speed: "normal" }).strokeStyle).toBe("dashed");
    expect(flowPatch({}, { speed: "normal" }).strokeStyle).toBe("dashed");
    expect(flowPatch({ strokeStyle: "dotted" }, { speed: "normal" }).strokeStyle).toBeUndefined();
    expect(flowPatch({ strokeStyle: "solid" }, null).strokeStyle).toBeUndefined();
  });
  it("describes and compares", () => {
    expect(describeFlow({ speed: "fast" })).toBe("fast");
    expect(describeFlow(null)).toBeUndefined();
    expect(sameFlow(null, null)).toBe(true);
    expect(sameFlow({ speed: "slow" }, { speed: "fast" })).toBe(false);
    expect(flowable({ type: "arrow" })).toBe(true);
    expect(flowable({ type: "line" })).toBe(false);
  });
});

describe("flow motion", () => {
  const dashed = { strokeStyle: "dashed", strokeWidth: 2 };
  it("takes the period from the dash pattern", () => {
    expect(flowPeriod(dashed)).toBe(8 + 10);
    expect(flowPeriod({ strokeStyle: "dashed", strokeWidth: 2, customData: { mydrawDash: "long-dash" } })).toBe(16 + 10);
  });
  it("moves the pattern toward the end: negative offsets that wrap", () => {
    expect(dashOffsetAt("normal", 0, 18)).toBe(0);
    const a = dashOffsetAt("normal", 100, 18);
    expect(a).toBeLessThan(0);
    expect(a).toBeCloseTo(-(0.1 * FLOW_PX_PER_SECOND.normal));
    expect(dashOffsetAt("normal", 1e9, 18)).toBeGreaterThan(-18);
    expect(dashOffsetAt("fast", 100, 18)).toBeLessThan(a);
    expect(dashOffsetAt("slow", 100, 18)).toBeGreaterThan(a);
    expect(dashOffsetAt("normal", NaN, 18)).toBe(0);
  });
  it("derives the CSS animation from speed and period", () => {
    expect(flowDuration("normal", 38)).toBe(1);
    expect(flowDuration("fast", 96)).toBe(1);
    expect(flowStyleFor(dashed, { speed: "normal" })).toBe(`--md-flow-d:-18;--md-flow-t:${flowDuration("normal", 18)}s`);
  });
  it("has the keyframes, the class and a reduced-motion rule", () => {
    const css = flowCss();
    expect(css).toContain("@keyframes md-flow");
    expect(css).toContain("path.md-flow{animation:md-flow");
    expect(css).toContain("prefers-reduced-motion");
  });
});
