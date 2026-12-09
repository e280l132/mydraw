import { describe, expect, it } from "vitest";
import { applyC4, c4Subtitle, C4_COLORS, withoutC4 } from "../shared/c4";
import { normalizeSpec } from "../shared/diagram";
import { applyTypePreset, siteHub } from "../shared/diagramTypes";
import { lookOf } from "../shared/diagramLook";
import { paperSvg } from "../shared/paper";
import { zoneColors, DARK_ZONE_FILLS } from "../shared/diagram";

describe("C4", () => {
  const spec = normalizeSpec({
    look: "c4",
    nodes: [
      { id: "u", label: "User", c4: "person" },
      {
        id: "api",
        label: "API",
        c4: "container",
        tech: "Go",
        subtitle: "Orders",
        zone: "s",
      },
      { id: "db", label: "DB", c4: "database", tech: "[Postgres]", zone: "s" },
      { id: "x", label: "Payments", c4: "external", fill: "#123456" },
    ],
    zones: [{ id: "s", label: "Shop", c4: "system" }],
    edges: [{ from: "u", to: "api" }],
  });
  it("normalizes c4 and tech", () => {
    expect(spec.nodes[1].c4).toBe("container");
    expect(spec.nodes[1].tech).toBe("Go");
    expect(spec.zones![0].c4).toBe("system");
    expect(() => normalizeSpec({ nodes: [{ id: "a", c4: "robot" }] })).toThrow();
  });
  it("fills colours, shapes, tech lines and boundaries, keeping what the spec says", () => {
    const out = applyC4(spec);
    const by = (id: string) => out.nodes.find((n) => n.id === id)!;
    expect(by("u").shape).toBe("actor");
    expect(by("u").fill).toBe(C4_COLORS.person.fill);
    expect(by("api").subtitle).toBe("[Go]\nOrders");
    expect(by("db").shape).toBe("cylinder");
    expect(by("db").subtitle).toBe("[Postgres]");
    expect(by("x").fill).toBe("#123456");
    expect(by("x").strokeStyle).toBe("dashed");
    expect(out.zones![0].label).toBe("Shop [Software System]");
    expect(out.zones![0].style).toBe("dashed");
    expect(c4Subtitle({ subtitle: "only" })).toBe("only");
  });
  it("stores the spec as written", () => {
    const back = withoutC4(applyC4(spec), spec);
    expect(back.nodes).toEqual(spec.nodes);
    expect(back.zones).toEqual(spec.zones);
  });
  it("has a c4 look", () => {
    expect(lookOf("c4").name).toBe("c4");
    expect(lookOf("c4").roleColors).toBe(false);
  });
});

describe("dark look", () => {
  it("has a backdrop, light ink, a dark panel and neon zones", () => {
    const d = lookOf("dark");
    expect(d.backdrop).toBe("#0b1220");
    expect(d.ink).toBe("#e6edf3");
    expect(d.paper).toBe("dark");
    expect(d.edgeGlow).toBe(true);
    const svg = paperSvg({ width: 200, height: 100, kind: "dark" });
    expect(svg).toContain('rx="18"');
    expect(svg).toContain('fill="#0b1220"');
    const z = zoneColors(
      [
        { id: "a", label: "A" },
        { id: "b", label: "B", parent: "a" },
        { id: "c", label: "VPC", kind: "vpc" },
      ],
      "dark",
    );
    expect(z.get("a")!.fill).toBe(DARK_ZONE_FILLS[0]);
    expect(z.get("b")!.fill).toBe(DARK_ZONE_FILLS[1]);
    expect(z.get("a")!.stroke).not.toBe(z.get("c")!.stroke);
  });
});

describe("siteHub (network of sites round a core)", () => {
  const wan = normalizeSpec({
    type: "network",
    nodes: [{ id: "core" }, { id: "a1", zone: "a" }, { id: "b1", zone: "b" }, { id: "c1", zone: "c" }, { id: "isp" }],
    zones: [
      { id: "a", label: "Site A" },
      { id: "b", label: "Site B" },
      { id: "c", label: "Site C" },
    ],
    edges: [
      { from: "isp", to: "core" },
      { from: "core", to: "a1" },
      { from: "core", to: "b1" },
      { from: "core", to: "c" },
    ],
  });
  it("finds the core of a WAN and picks the hub layout", () => {
    expect(siteHub(wan)).toBe("core");
    const p = applyTypePreset(wan).spec;
    expect(p.algorithm).toBe("radial");
    expect(p.routing).toBe("straight");
  });
  it("leaves VLAN networks and given algorithms alone", () => {
    const lan = normalizeSpec({
      ...wan,
      zones: wan.zones!.map((z) => ({ ...z, kind: "network" })),
    });
    expect(siteHub(lan)).toBeNull();
    expect(applyTypePreset({ ...wan, algorithm: "layered" }).spec.algorithm).toBe("layered");
  });
  it("finds a core inside its own site zone (the data centre's core switch)", () => {
    const campus = normalizeSpec({
      ...wan,
      nodes: [{ id: "core", zone: "dc" }, { id: "fw", zone: "dc" }, { id: "a1", zone: "a" }, { id: "b1", zone: "b" }, { id: "c1", zone: "c" }, { id: "isp" }],
      zones: [{ id: "dc", label: "Data centre" }, ...wan.zones!],
      edges: [...wan.edges!, { from: "fw", to: "core" }],
    });
    expect(siteHub(campus)).toBe("core");
    expect(applyTypePreset(campus).spec.algorithm).toBe("radial");
  });
});
