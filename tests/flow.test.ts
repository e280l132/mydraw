import { describe, expect, it } from "vitest";
import {
  FLOW_PX_PER_SECOND, FLOW_STYLES, breatheAlpha, cometLength, dashOffsetAt, describeFlow, drawProgress, flattenPath, flowCss, flowDuration, flowOf, flowPatch, flowPeriod,
  flowStyleFor, flowable, measure, normalizeFlow, offsetPath, packetsAt, pathD, pointAt, resolveFlowInput, runSeconds, sameFlow, slicePath, slicesAt, usesDashes, withFlow, type Flow,
} from "../shared/flow";

const normal: Flow = { speed: "normal", style: "dashes" };

describe("flow input", () => {
  it("resolves the accepted forms", () => {
    expect(resolveFlowInput(true)).toEqual(normal);
    expect(resolveFlowInput(true, { speed: "fast", style: "comet" })).toEqual({ speed: "fast", style: "comet" });
    expect(resolveFlowInput("slow")).toEqual({ speed: "slow", style: "dashes" });
    expect(resolveFlowInput("packets", { speed: "fast", style: "dashes" })).toEqual({ speed: "fast", style: "packets" });
    expect(resolveFlowInput({ speed: "fast" })).toEqual({ speed: "fast", style: "dashes" });
    expect(resolveFlowInput({ style: "pulse" }, { speed: "slow", style: "dashes" })).toEqual({ speed: "slow", style: "pulse" });
    expect(resolveFlowInput({}, { speed: "slow", style: "draw" })).toEqual({ speed: "slow", style: "draw" });
    for (const off of [false, null, "none", "off", { speed: "none" }, { style: "off" }]) expect(resolveFlowInput(off, normal)).toBeNull();
  });
  it("accepts every style", () => {
    for (const style of FLOW_STYLES) expect(resolveFlowInput({ style })?.style).toBe(style);
  });
  it("rejects anything else", () => {
    expect(() => resolveFlowInput("turbo")).toThrow(/flow must be/);
    expect(() => resolveFlowInput({ speed: "turbo" })).toThrow(/flow speed/);
    expect(() => resolveFlowInput({ style: "sparkle" })).toThrow(/flow style/);
    expect(() => resolveFlowInput(3)).toThrow(/flow must be/);
  });
  it("validates stored data", () => {
    expect(normalizeFlow({ speed: "fast" })).toEqual({ speed: "fast", style: "dashes" });
    expect(normalizeFlow({ speed: "warp", style: "nope" })).toEqual(normal);
    expect(normalizeFlow({ speed: "slow", style: "comet" })).toEqual({ speed: "slow", style: "comet" });
    expect(normalizeFlow(null)).toBeNull();
    expect(normalizeFlow("fast")).toBeNull();
  });
});

describe("flow storage", () => {
  it("sets and clears the key without touching others; dashes store no style", () => {
    expect(withFlow({ a: 1 }, { speed: "slow", style: "dashes" })).toEqual({ a: 1, mydrawFlow: { speed: "slow" } });
    const d = withFlow({ a: 1 }, { speed: "slow", style: "packets" });
    expect(d).toEqual({ a: 1, mydrawFlow: { speed: "slow", style: "packets" } });
    expect(flowOf({ customData: d })).toEqual({ speed: "slow", style: "packets" });
    expect(withFlow(d, null)).toEqual({ a: 1 });
    expect(withFlow(undefined, null)).toEqual({});
  });
  it("forces a dash only for dash styles on a solid arrow", () => {
    expect(flowPatch({ strokeStyle: "solid" }, normal).strokeStyle).toBe("dashed");
    expect(flowPatch({}, { speed: "normal", style: "both" }).strokeStyle).toBe("dashed");
    expect(flowPatch({ strokeStyle: "solid" }, { speed: "normal", style: "reverse" }).strokeStyle).toBe("dashed");
    expect(flowPatch({ strokeStyle: "solid" }, { speed: "normal", style: "comet" }).strokeStyle).toBeUndefined();
    expect(flowPatch({ strokeStyle: "dotted" }, normal).strokeStyle).toBeUndefined();
    expect(flowPatch({ strokeStyle: "solid" }, null).strokeStyle).toBeUndefined();
    expect(usesDashes("packets")).toBe(false);
  });
  it("describes and compares", () => {
    expect(describeFlow(normal)).toBe("normal");
    expect(describeFlow({ speed: "fast", style: "pulse" })).toEqual({ style: "pulse", speed: "fast" });
    expect(describeFlow(null)).toBeUndefined();
    expect(sameFlow(null, null)).toBe(true);
    expect(sameFlow(normal, { speed: "normal", style: "pulse" })).toBe(false);
    expect(flowable({ type: "arrow" })).toBe(true);
    expect(flowable({ type: "line" })).toBe(false);
  });
});

describe("flow dashes", () => {
  const dashed = { strokeStyle: "dashed", strokeWidth: 2 };
  it("takes the period from the dash pattern", () => {
    expect(flowPeriod(dashed)).toBe(8 + 10);
    expect(flowPeriod({ strokeStyle: "dashed", strokeWidth: 2, customData: { mydrawDash: "long-dash" } })).toBe(16 + 10);
  });
  it("moves the pattern toward the end: negative offsets that wrap", () => {
    expect(dashOffsetAt("normal", 0, 18)).toBe(0);
    const a = dashOffsetAt("normal", 100, 18);
    expect(a).toBeCloseTo(-(0.1 * FLOW_PX_PER_SECOND.normal));
    expect(dashOffsetAt("normal", 1e9, 18)).toBeGreaterThan(-18);
    expect(dashOffsetAt("fast", 100, 18)).toBeLessThan(a);
    expect(dashOffsetAt("slow", 100, 18)).toBeGreaterThan(a);
    expect(dashOffsetAt("normal", NaN, 18)).toBe(0);
  });
  it("derives the CSS animation from speed and period; reverse flips the sign", () => {
    expect(flowDuration("normal", 38)).toBe(1);
    expect(flowStyleFor(dashed, normal)).toBe(`--md-flow-d:-18;--md-flow-t:${flowDuration("normal", 18)}s`);
    expect(flowStyleFor(dashed, { speed: "normal", style: "reverse" })).toContain("--md-flow-d:18;");
  });
  it("has the keyframes, the classes and a reduced-motion rule", () => {
    const css = flowCss();
    for (const s of ["@keyframes md-flow{", "@keyframes md-flow-breathe", "@keyframes md-flow-draw", "path.md-flow,", "g.md-flow-breathe", "prefers-reduced-motion"]) expect(css).toContain(s);
  });
});

describe("flow paths", () => {
  const m = measure([[0, 0], [100, 0], [100, 100]]);
  it("measures and places points", () => {
    expect(m.length).toBe(200);
    expect(pointAt(m, 50)).toEqual([50, 0]);
    expect(pointAt(m, 150)).toEqual([100, 50]);
    expect(pointAt(m, -5)).toEqual([0, 0]);
    expect(pointAt(m, 999)).toEqual([100, 100]);
  });
  it("slices a part, keeping the bend", () => {
    expect(slicePath(m, 50, 150)).toEqual([[50, 0], [100, 0], [100, 50]]);
    expect(slicePath(m, 150, 50)).toEqual([[50, 0], [100, 0], [100, 50]]);
    expect(slicePath(m, 10, 10)).toEqual([]);
    expect(slicePath(m, -50, 20)).toEqual([[0, 0], [20, 0]]);
  });
  it("offsets sideways (right of the direction of travel) and writes path data", () => {
    const o = offsetPath([[0, 0], [100, 0]], 4);
    expect(o[0][1]).toBeCloseTo(4);
    expect(o[1][1]).toBeCloseTo(4);
    expect(pathD([[0, 0], [10.126, 5]])).toBe("M0 0 L10.13 5");
  });
  it("samples curves through the points", () => {
    const flat = flattenPath([[0, 0], [50, 40], [100, 0]], true);
    expect(flat.length).toBeGreaterThan(10);
    expect(flat[0]).toEqual([0, 0]);
    expect(flat[flat.length - 1][0]).toBeCloseTo(100);
    expect(flattenPath([[0, 0], [50, 40], [100, 0]], false)).toHaveLength(3);
  });
});

describe("flow travellers", () => {
  it("spaces packets evenly and moves them toward the end", () => {
    const a = packetsAt("normal", 0, 280);
    expect(a).toHaveLength(4);
    expect(a[1] - a[0]).toBeCloseTo(70);
    const b = packetsAt("normal", 500, 280);
    expect(b[0]).toBeGreaterThan(a[0]);
    expect(packetsAt("normal", 0, 10)).toHaveLength(1);
    expect(packetsAt("normal", 0, 0)).toEqual([]);
  });
  it("runs a pulse and a comet from start past the end", () => {
    expect(slicesAt("dashes", "normal", 0, 200)).toEqual([]);
    const pulse = slicesAt("pulse", "normal", 1000, 200);
    expect(pulse).toHaveLength(2);
    expect(pulse[1].alpha).toBe(1);
    const comet = slicesAt("comet", "normal", 2000, 400);
    expect(comet.length).toBeGreaterThan(3);
    expect(comet[0].alpha).toBe(1);
    expect(comet[comet.length - 1].alpha).toBeLessThan(comet[0].alpha);
    expect(comet[0].to).toBeGreaterThan(comet[1].to);
    expect(comet[0].to - comet[comet.length - 1].from).toBeLessThanOrEqual(cometLength(400) + 0.001);
    expect(runSeconds("normal", 200, 40)).toBeCloseTo(240 / (38 * 1.6), 2);
  });
  it("breathes between 0.3 and 1 and draws on then rests", () => {
    expect(breatheAlpha("normal", 0)).toBeCloseTo(1);
    expect(breatheAlpha("normal", 1200)).toBeCloseTo(0.3);
    expect(drawProgress("normal", 0, 190)).toBe(0);
    expect(drawProgress("normal", 2500, 190)).toBe(0.5);
    expect(drawProgress("normal", 5100, 190)).toBe(1);
  });
});
