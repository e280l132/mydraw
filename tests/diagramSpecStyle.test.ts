import { describe, expect, it } from "vitest";
import { normalizeSpec } from "../shared/diagram";

describe("build_diagram style fields", () => {
  it("keeps typography, title, node, zone and edge styling", () => {
    const s = normalizeSpec({
      typography: { title: "Bangers", body: "Inter", scale: 1.1 },
      titleColor: "blue-700",
      titleRule: false,
      legend: false,
      nodes: [{ id: "a", fontFamily: "Lato", fontSize: 18, textOutline: { color: "white", width: 3 }, strokeWidth: 4, opacity: 80, zone: "z" }, { id: "b" }],
      zones: [{ id: "z", shadow: "soft", gradient: "mint", fillStyle: "hachure" }],
      edges: [{ from: "a", to: "b", shadow: "glow", labelSize: 14 }],
    });
    expect(s.typography).toEqual({ title: "Bangers", body: "Inter", scale: 1.1 });
    expect(s.titleColor).toMatch(/^#/);
    expect(s.titleRule).toBe(false);
    expect(s.legend).toBe(false);
    expect(s.nodes[0]).toMatchObject({ fontFamily: "Lato", fontSize: 18, strokeWidth: 4, opacity: 80 });
    expect(s.nodes[0].textOutline?.width).toBe(3);
    expect(s.zones![0].shadow).toBeTruthy();
    expect(s.zones![0].gradient).toBeTruthy();
    expect(s.zones![0].fillStyle).toBe("hachure");
    expect(s.edges![0].shadow).toBeTruthy();
    expect(s.edges![0].labelSize).toBe(14);
  });
  it("rejects unknown text roles and out-of-range sizes", () => {
    expect(() => normalizeSpec({ typography: { footer: "Inter" }, nodes: [{ id: "a" }] })).toThrow(/not a text role/);
    expect(() => normalizeSpec({ nodes: [{ id: "a", fontSize: 400 }] })).toThrow(/fontSize/);
  });
});
