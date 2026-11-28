import fs from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  DRAWIO_PACKS,
  drawioCollection,
  humanizeName,
  imageSource,
  paletteGroup,
  planDrawioPack,
  rawUrl,
  type DrawioPackDef,
} from "../shared/drawioPacks";
import { canRender, cisco19Background, innerStencils, parseDrawioStyle, renderDrawioShape } from "../shared/drawioShapes";
import { extractSidebarEntries, tokenize } from "../shared/drawioSidebar";
import {
  StencilRegistry,
  SvgCanvas,
  arcSamples,
  base64ToBytes,
  decodeStencilSet,
  extractStencilEntries,
  safeColor,
  stencilsOf,
  type StencilNode,
} from "../shared/drawioStencils";

const SAMPLE = fs.readFileSync(path.join(__dirname, "fixtures/drawio/stencils-sample.js"), "utf8");

const n = (name: string, attrs: Record<string, string | number> = {}, children: StencilNode[] = []): StencilNode => ({
  name,
  attrs: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, String(v)])),
  children,
});

/** A registry from hand-written stencils: set "mxgraph.test". */
function testRegistry(shapes: StencilNode[], set = "mxgraph.test"): StencilRegistry {
  const reg = new StencilRegistry();
  reg.addSet(n("#root", {}, [n("shapes", { name: set }, shapes)]));
  return reg;
}

const square = (name: string, extra: StencilNode[] = []) =>
  n("shape", { name, w: 10, h: 10, aspect: "variable", strokewidth: "inherit" }, [
    n("background", {}, [n("rect", { x: 0, y: 0, w: 10, h: 10 })]),
    n("foreground", {}, [n("fillstroke"), ...extra]),
  ]);

const viewBox = (svg: string) => (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(" ").map(Number);

describe("stencil bundle decoding", () => {
  it("finds the f['file'] = 'base64' lines", () => {
    const e = extractStencilEntries(SAMPLE);
    expect([...e.keys()].sort()).toEqual(["electrical/plc_ladder.xml", "pid/mixers.xml"]);
    expect(extractStencilEntries("f['x.xml'] = 'a\"b';\nvar f = 1;")).toEqual(new Map());
  });

  it("decodes sets into shapes with lower-case keys", () => {
    const reg = new StencilRegistry();
    for (const b64 of extractStencilEntries(SAMPLE).values()) reg.addSet(decodeStencilSet(new Uint8Array(inflateRawSync(base64ToBytes(b64)))));
    expect(reg.size).toBeGreaterThan(5);
    for (const st of reg.values()) {
      expect(st.key).toBe(st.key.toLowerCase());
      expect(st.key.startsWith("mxgraph.")).toBe(true);
      expect(st.w).toBeGreaterThan(0);
      expect(st.h).toBeGreaterThan(0);
      // Every stencil renders to a well-formed, finite SVG.
      const r = renderDrawioShape(reg, { shape: st.key }, st.w, st.h);
      expect(r).not.toBeNull();
      expect(r!.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="[\d.]+" height="[\d.]+" viewBox="[-\d. ]+">/);
      expect(r!.svg).not.toMatch(/NaN|Infinity|undefined/);
    }
    // The pid set is spelled "mxGraph.pid.mixers" in the file: lookups ignore case.
    const mixer = [...reg.values()].find((s) => s.set === "mxGraph.pid.mixers");
    expect(mixer).toBeDefined();
    expect(reg.get(`MXGRAPH.PID.MIXERS.${mixer!.name.toUpperCase()}`)).toBe(mixer);
  });

  it("rejects truncated data", () => {
    expect(() => decodeStencilSet(new Uint8Array(4))).toThrow();
    const bad = new Uint8Array(24);
    new DataView(bad.buffer).setUint32(0, 1000);
    expect(() => decodeStencilSet(bad)).toThrow();
  });
});

describe("SvgCanvas and stencil drawing", () => {
  it("draws background + foreground with the shape colors and stroke width", () => {
    const reg = testRegistry([square("Box")]);
    const r = renderDrawioShape(reg, { shape: "mxgraph.test.box", fillColor: "#ff0000", strokeColor: "#00ff00", strokeWidth: "2" }, 20, 20)!;
    expect(r.svg).toContain('<path d="M 0 0 L 20 0 L 20 20 L 0 20 Z" fill="#ff0000" stroke="#00ff00" stroke-width="2"/>');
    expect(viewBox(r.svg)).toEqual([-1, -1, 22, 22]);
  });

  it("keeps the stencil proportions with aspect=fixed (centred)", () => {
    const shape = n("shape", { name: "Wide", w: 20, h: 10, aspect: "fixed" }, [n("background", {}, [n("rect", { x: 0, y: 0, w: 20, h: 10 })]), n("foreground", {}, [n("fill")])]);
    const r = renderDrawioShape(testRegistry([shape]), { shape: "mxgraph.test.wide" }, 40, 40)!;
    expect(r.svg).toContain('d="M 0 10 L 40 10 L 40 30 L 0 30 Z"');
  });

  it("resolves color keywords, style keys with defaults, and save/restore", () => {
    const shape = square("C", [
      n("save"),
      n("fillcolor", { color: "strokeColor2", default: "#123456" }),
      n("ellipse", { x: 0, y: 0, w: 10, h: 10 }),
      n("fill"),
      n("restore"),
      n("rect", { x: 1, y: 1, w: 2, h: 2 }),
      n("fill"),
      n("fillcolor", { color: "stroke" }),
      n("rect", { x: 3, y: 3, w: 2, h: 2 }),
      n("fill"),
    ]);
    const reg = testRegistry([shape]);
    const svg = renderDrawioShape(reg, { shape: "mxgraph.test.c", fillColor: "#aaaaaa", strokeColor: "#bbbbbb" }, 10, 10)!.svg;
    const fills = [...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
    expect(fills).toEqual(["#aaaaaa", "#123456", "#aaaaaa", "#bbbbbb"]);
    const styled = renderDrawioShape(reg, { shape: "mxgraph.test.c", strokeColor2: "#0000ff" }, 10, 10)!.svg;
    expect(styled).toContain('fill="#0000ff"');
  });

  it("never writes unsafe colors", () => {
    expect(safeColor("url(#x)")).toBeNull();
    expect(safeColor('"><script>')).toBeNull();
    expect(safeColor("#ABC")).toBe("#abc");
    expect(safeColor("rgb(1, 2, 3)")).toBe("rgb(1,2,3)");
    expect(safeColor("none")).toBeNull();
    const svg = renderDrawioShape(testRegistry([square("B")]), { shape: "mxgraph.test.b", fillColor: "red\"/><x", strokeColor: "javascript:1" }, 10, 10);
    expect(svg).toBeNull(); // nothing paintable left
  });

  it("escapes text and keeps it inside the view box", () => {
    const shape = square("T", [n("fontcolor", { color: "#000000" }), n("text", { x: 5, y: 5, str: "a<b & c", align: "center", valign: "middle" })]);
    const svg = renderDrawioShape(testRegistry([shape]), { shape: "mxgraph.test.t" }, 10, 10)!.svg;
    expect(svg).toContain(">a&lt;b &amp; c</tspan>");
    expect(svg).toContain('text-anchor="middle"');
  });

  it("bounds arcs by the curve, not by their radius", () => {
    // A nearly flat arc with a huge radius stays near its end points.
    const pts = arcSamples(0, 0, 1000, 1000, 0, false, true, 10, 0);
    for (const [, y] of pts) expect(Math.abs(y)).toBeLessThan(1);
    const half = arcSamples(0, 0, 5, 5, 0, false, true, 10, 0);
    expect(Math.min(...half.map((p) => p[1]))).toBeCloseTo(-5, 0);
    const c = new SvgCanvas();
    c.setStrokeColor("#000");
    c.moveTo(0, 0);
    c.arcTo(1000, 1000, 0, 0, 1, 10, 0);
    c.stroke();
    const [, , w, h] = viewBox(c.toSvg(10, 10));
    expect(w).toBeLessThan(12);
    expect(h).toBeLessThan(12);
  });

  it("rounds corners of rounded move/line paths", () => {
    const shape = n("shape", { name: "R", w: 10, h: 10 }, [
      n("foreground", {}, [
        n("path", { rounded: 1, arcSize: 4 }, [n("move", { x: 0, y: 0 }), n("line", { x: 10, y: 0 }), n("line", { x: 10, y: 10 }), n("line", { x: 0, y: 0 })]),
        n("fill"),
      ]),
    ]);
    const svg = renderDrawioShape(testRegistry([shape]), { shape: "mxgraph.test.r" }, 10, 10)!.svg;
    expect(svg).toContain(" Q ");
  });

  it("stencilsOf ignores shapes without a name or size", () => {
    const list = stencilsOf(n("#root", {}, [n("shapes", { name: "s" }, [n("shape", { name: "", w: 1, h: 1 }), n("shape", { name: "x", w: 0, h: 1 }), n("shape", { name: "Ok One", w: 1, h: 2 })])]));
    expect(list.map((s) => s.key)).toEqual(["s.ok_one"]);
  });
});

describe("composite shapes", () => {
  const reg = testRegistry([square("Icon")]);

  it("AWS resource icon: tile in the fill color, icon in the stroke color", () => {
    const style = parseDrawioStyle("shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.test.icon;fillColor=#ED7100;strokeColor=#ffffff");
    expect(canRender(reg, style)).toBe(true);
    expect(innerStencils(style)).toEqual(["mxgraph.test.icon"]);
    const svg = renderDrawioShape(reg, style, 50, 50)!.svg;
    const paths = [...svg.matchAll(/<path d="([^"]+)" fill="([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(paths[0]).toEqual(["M 0 0 L 50 0 L 50 50 L 0 50 Z", "#ed7100"]);
    expect(paths[1]).toEqual(["M 5 5 L 45 5 L 45 45 L 5 45 Z", "#ffffff"]);
  });

  it("AWS resource icon with a gradient", () => {
    const svg = renderDrawioShape(reg, parseDrawioStyle("shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.test.icon;fillColor=#ED7100;gradientColor=#F78E04;gradientDirection=north"), 50, 50)!.svg;
    expect(svg).toContain('<linearGradient id="g1" x1="0" y1="1" x2="0" y2="0">');
    expect(svg).toContain('fill="url(#g1)"');
  });

  it("product icon draws only the square tile", () => {
    const r = renderDrawioShape(reg, parseDrawioStyle("shape=mxgraph.aws4.productIcon;prIcon=mxgraph.test.icon;fillColor=#232F3E;strokeColor=#ffffff"), 80, 110)!;
    expect([r.w, r.h]).toEqual([80, 80]);
  });

  it("unknown icons are not drawable", () => {
    expect(canRender(reg, parseDrawioStyle("shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.nope"))).toBe(false);
    expect(renderDrawioShape(reg, { shape: "mxgraph.nope" }, 10, 10)).toBeNull();
    expect(renderDrawioShape(reg, { shape: "mxgraph.test.icon" }, 0, 10)).toBeNull();
  });

  it("Cisco 19 backgrounds", () => {
    expect(cisco19Background("l2_switch")).toBe("mxgraph.cisco19.bg1");
    expect(cisco19Background("l3_modular")).toBe("mxgraph.cisco19.bg2");
    expect(cisco19Background("router")).toBeNull();
    expect(cisco19Background("dual mode access point")).toBe("mxgraph.cisco19.bg6");
    const c19 = testRegistry([square("router"), square("bg1")], "mxgraph.cisco19");
    const svg = renderDrawioShape(c19, parseDrawioStyle("shape=mxgraph.cisco19.rect;prIcon=router;fillColor=#FAFAFA;strokeColor=#005073"), 50, 50)!.svg;
    expect(svg).toContain('A 25 25 0 0 1'); // circle background
    expect(svg).toContain('fill="#005073"');
  });

  it("Kubernetes icon on its frame, with the optional label", () => {
    const k = new StencilRegistry();
    k.addSet(n("#root", {}, [n("shapes", { name: "mxgraph.kubernetes" }, [square("frame")])]));
    k.addSet(n("#root", {}, [n("shapes", { name: "mxgraph.kubernetes2" }, [square("pod")])]));
    const style = parseDrawioStyle("shape=mxgraph.kubernetes.icon2;prIcon=pod;fillColor=#2875E2;strokeColor=#ffffff;kubernetesLabel=1");
    expect(innerStencils(style)).toEqual(["mxgraph.kubernetes.frame", "mxgraph.kubernetes2.pod"]);
    const svg = renderDrawioShape(k, style, 50, 48)!.svg;
    expect(svg).toContain(">pod</tspan>");
    expect(svg).toContain('fill="#2875e2"');
  });

  it("networks2 icons without a background are their stencil", () => {
    const style = parseDrawioStyle("shape=mxgraph.networks2.icon;network2Icon=mxgraph.test.icon;network2bgFillColor=none;fillColor=#EDEDED");
    expect(canRender(reg, style)).toBe(true);
    expect(renderDrawioShape(reg, style, 10, 10)!.svg).toContain('fill="#ededed"');
  });
});

describe("sidebar parsing (no evaluation of the file)", () => {
  it("tokenizes strings with escapes and skips comments", () => {
    const t = tokenize("var a = 'x\\'y' // c\n/* d */ + \"z\\n\";");
    expect(t.filter((x) => x.t === "s").map((x) => x.v)).toEqual(["x'y", "z\n"]);
  });

  it("evaluates styles, sizes and palette titles (inline array)", () => {
    const src = `
      Sidebar.prototype.addCiscoBuildingsPalette = function() {
        var s = 'fillColor=#036897;' + mxConstants.STYLE_SHAPE + '=mxgraph.cisco.buildings.';
        var w = 100; var h = 100;
        this.addPaletteFunctions('ciscoBuildings', 'Cisco / Buildings', false, [
          this.createVertexTemplateEntry(s + 'branch_office;', w * 0.51, h * 0.75, '', 'Branch Office', null, null, this.getTagsForStencil(gn, 'x').join(' ')),
          this.createVertexTemplateEntry(s + unknownVar + ';', 10, 10, '', 'Skipped'),
          this.createVertexTemplateEntry(s + 'end_office;', 54, 56, 'End Office')
        ]);
      };`;
    expect(extractSidebarEntries(src)).toEqual([
      { style: "fillColor=#036897;shape=mxgraph.cisco.buildings.branch_office;", w: 51, h: 75, title: "Branch Office", palette: "Cisco / Buildings" },
      { style: "fillColor=#036897;shape=mxgraph.cisco.buildings.end_office;", w: 54, h: 56, title: "End Office", palette: "Cisco / Buildings" },
    ]);
  });

  it("assigns titles to fns arrays built before the palette call, binds parameters, handles +=", () => {
    const src = `
      Sidebar.prototype.addAzurePalette = function() {
        var s = 'image;image=img/lib/azure2/';
        this.addAzureComputePalette(gn, s + 'compute/');
      };
      Sidebar.prototype.addAzureComputePalette = function(gn, s) {
        var t = 'x;';
        t += 'y;';
        var fns = [ this.createVertexTemplateEntry(s + 'VM.svg;', 64, 64, '', 'Virtual Machine') ];
        this.addPaletteFunctions('azureCompute', 'Azure / Compute', false, fns);
        var fns2 = [ this.createVertexTemplateEntry(t, 1, 2, '', 'T') ];
        this.addPaletteFunctions('other', mxResources.get('other'), false, fns2);
      };`;
    const e = extractSidebarEntries(src);
    expect(e[0]).toEqual({ style: "image;image=img/lib/azure2/compute/VM.svg;", w: 64, h: 64, title: "Virtual Machine", palette: "Azure / Compute" });
    expect(e[1]).toEqual({ style: "x;y;", w: 1, h: 2, title: "T" });
  });

  it("ends a statement at a line break without a semicolon", () => {
    const src = `var s0 = 'shape=mxgraph.cisco.people.'
      var s = 'strokeColor=#ffffff;' + s0;
      var t = 'a' +
        'b';
      this.createVertexTemplateEntry(s + 'man;', 1, 1, '', 'Man');
      this.createVertexTemplateEntry(t, 1, 1, '', 'AB');`;
    expect(extractSidebarEntries(src).map((e) => e.style)).toEqual(["strokeColor=#ffffff;shape=mxgraph.cisco.people.man;", "ab"]);
  });

  it("ignores labels that are HTML", () => {
    const e = extractSidebarEntries(`this.createVertexTemplateEntry('shape=a;', 1, 1, '<b>x</b>');`);
    expect(e[0].title).toBeUndefined();
  });
});

describe("draw.io pack plans", () => {
  const reg = new StencilRegistry();
  reg.addSet(n("#root", {}, [n("shapes", { name: "mxgraph.demo.routers" }, [square("Router"), square("Edge Router"), square("Hub"), square("Hub_shadow")])]));
  reg.addSet(n("#root", {}, [n("shapes", { name: "mxgraph.aws4" }, [square("ec2")])]));
  const def: DrawioPackDef = {
    id: "drawio-demo",
    title: "Demo",
    description: "",
    sidebars: ["Demo"],
    sets: [{ prefix: "mxgraph.demo", style: "fillColor=#111111" }, { prefix: "mxgraph.aws4" }],
    approxMB: 1,
  };
  const svgData = `data:image/svg+xml,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64")}`;
  const sidebars = new Map([
    [
      "Demo",
      [
        { style: "shape=mxgraph.demo.routers.router;fillColor=#036897", w: 50, h: 30, title: "Router", palette: "Demo / Routers" },
        { style: "shape=mxgraph.demo.routers.router;fillColor=#036897", w: 50, h: 30, title: "Router", palette: "Demo / Routers" },
        { style: "shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.ec2", w: 78, h: 78, palette: "Demo / Compute" },
        { style: "image;image=img/lib/demo/server.svg", w: 40, h: 40, title: "Server", palette: "Demo / Files" },
        { style: `shape=image;image=${svgData}`, title: "Inline", palette: "Demo" },
        { style: "shape=mxgraph.bpmn.gateway2", title: "JS drawn" },
        { style: "image;image=img/lib/../../etc/passwd.svg", title: "Bad" },
      ],
    ],
  ]);
  const plan = planDrawioPack(def, sidebars, reg);

  it("turns entries into items with folders, skipping duplicates and undrawable ones", () => {
    const rows = plan.items.map((i) => [i.group.join("/"), i.title, i.source.kind]);
    expect(rows).toEqual([
      ["Routers", "Router", "shape"],
      ["Compute", "Ec2", "shape"],
      ["Files", "Server", "file"],
      ["", "Inline", "svg"],
      ["More/Routers", "Edge Router", "shape"],
      ["More/Routers", "Hub", "shape"],
    ]);
    expect(plan.skipped).toBe(2);
    expect(plan.items[2].source).toEqual({ kind: "file", path: "src/main/webapp/img/lib/demo/server.svg" });
    // Extra stencils get the set's style; the inner icon of the AWS tile is not listed again.
    const hub = plan.items.find((i) => i.title === "Hub")!;
    expect(hub.source.kind === "shape" && hub.source.style).toEqual({ fillColor: "#111111", shape: "mxgraph.demo.routers.hub" });
    expect(hub.tags).toContain("draw.io");
  });

  it("image sources: repo SVG files and inline SVG only", () => {
    expect(imageSource("img/lib/azure2/compute/VM.svg")).toEqual({ kind: "file", path: "src/main/webapp/img/lib/azure2/compute/VM.svg" });
    expect(imageSource("img/lib/a/../b.svg")).toBeNull();
    expect(imageSource("https://example.com/a.svg")).toBeNull();
    expect(imageSource("img/lib/a/b.png")).toBeNull();
    expect(imageSource("data:image/svg+xml,%3Csvg%20xmlns%3D%22x%22%2F%3E")).toEqual({ kind: "svg", svg: '<svg xmlns="x"/>' });
    expect(imageSource(`data:image/svg+xml,${Buffer.from("<html>").toString("base64")}`)).toBeNull();
    expect(imageSource("data:image/png,AAAA")).toBeNull();
  });

  it("names and folders", () => {
    expect(humanizeName("branch_office")).toBe("Branch Office");
    expect(humanizeName("ACI leaf-switch")).toBe("ACI Leaf Switch");
    expect(paletteGroup("Cisco / Buildings", "Cisco")).toEqual(["Buildings"]);
    expect(paletteGroup("AWS17 / Compute", "AWS 2017-2018")).toEqual(["AWS17", "Compute"]);
    expect(paletteGroup("Cisco Safe / Threat", "Cisco SAFE")).toEqual(["Threat"]);
    expect(paletteGroup("Network 2018", "Network")).toEqual(["Network 2018"]);
    expect(paletteGroup("Kubernetes", "Kubernetes")).toEqual([]);
    expect(paletteGroup(undefined, "X")).toEqual([]);
  });

  it("pack table is consistent", () => {
    const ids = DRAWIO_PACKS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const cols = DRAWIO_PACKS.map(drawioCollection);
    expect(new Set(cols).size).toBe(cols.length);
    for (const p of DRAWIO_PACKS) {
      expect(p.id).toMatch(/^drawio-[a-z0-9-]+$/);
      expect(drawioCollection(p)).toMatch(/^draw\.io [^/\\:]+$/);
      expect(p.sidebars.length).toBeGreaterThan(0);
      for (const s of p.sidebars) expect(s).toMatch(/^[A-Za-z0-9]+$/);
    }
    expect(rawUrl("src/main/webapp/img/lib/a b.svg")).toBe("https://raw.githubusercontent.com/jgraph/drawio/v32.7.7/src/main/webapp/img/lib/a%20b.svg");
  });
});

describe(".drawio import draws stencil shapes", () => {
  const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
    <mxCell id="r" value="core" style="shape=mxgraph.cisco.routers.router;fillColor=#036897;strokeColor=#ffffff" vertex="1" parent="1"><mxGeometry x="10" y="20" width="50" height="33" as="geometry"/></mxCell>
    <mxCell id="u" style="shape=mxgraph.nope.thing" vertex="1" parent="1"><mxGeometry x="100" y="20" width="40" height="40" as="geometry"/></mxCell>
    <mxCell id="c" style="shape=cylinder3" vertex="1" parent="1"><mxGeometry x="200" y="20" width="40" height="40" as="geometry"/></mxCell>
  </root></mxGraphModel>`;

  it("turns drawable stencils into SVG images and reports the rest", async () => {
    const { readDrawio } = await import("../shared/drawioReader");
    const seen: unknown[] = [];
    const doc = await readDrawio(xml, {
      renderStencils: async (reqs) => {
        seen.push(...reqs);
        return reqs.map((r) => (r.style.shape === "mxgraph.cisco.routers.router" ? '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="33"/>' : null));
      },
    });
    expect(seen).toEqual([
      { style: { shape: "mxgraph.cisco.routers.router", fillColor: "#036897", strokeColor: "#ffffff" }, width: 50, height: 33 },
      { style: { shape: "mxgraph.nope.thing" }, width: 40, height: 40 },
    ]);
    const [r, u, c] = doc.pages[0].shapes;
    expect(r.kind).toBe("image");
    expect(r.image).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(r.label).toBe("core");
    expect(r.fill).toBeUndefined();
    expect(u.kind).toBe("rectangle");
    expect(c.kind).toBe("rectangle");
    expect("stencil" in r || "stencil" in u).toBe(false);
    expect(doc.warnings.join("\n")).toContain("drew 2 stencil shapes as rectangles: mxgraph.nope.thing (1), cylinder3 (1)");
  });

  it("keeps rectangles when drawing fails or no renderer is given", async () => {
    const { readDrawio } = await import("../shared/drawioReader");
    const failed = await readDrawio(xml, { renderStencils: async () => Promise.reject(new Error("offline")) });
    expect(failed.pages[0].shapes.map((s) => s.kind)).toEqual(["rectangle", "rectangle", "rectangle"]);
    expect(failed.warnings.join("\n")).toContain("could not be drawn (offline)");
    const plain = await readDrawio(xml);
    expect(plain.warnings.join("\n")).toContain("drew 3 stencil shapes as rectangles");
  });
});
