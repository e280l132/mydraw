import { describe, expect, it } from "vitest";
import {
  allTags,
  DEFAULT_LAYER_ID,
  exportHidden,
  findLayer,
  hiddenIds,
  isPlainLayers,
  layerCounts,
  layerMap,
  layersOf,
  lockedIds,
  moveLayer,
  newLayer,
  normalizeLayers,
  normalizeTags,
  orderByLayers,
  withLayer,
  withTags,
  type Layer,
  type LayerEl,
} from "../shared/layers";

const L = (id: string, name: string, visible = true, locked = false): Layer => ({ id, name, visible, locked });
const el = (id: string, extra: Partial<LayerEl> & Record<string, unknown> = {}): LayerEl => ({ id, type: "rectangle", groupIds: [], ...extra }) as LayerEl;
const inLayer = (layer: string, tags?: string[]) => ({ customData: { mydrawLayer: layer, ...(tags ? { mydrawTags: tags } : {}) } });

describe("normalizeLayers", () => {
  it("keeps valid layers and adds the default one", () => {
    expect(normalizeLayers(undefined)).toEqual([]);
    expect(normalizeLayers([])).toEqual([]);
    expect(normalizeLayers([{ id: "l2", name: " Physical ", visible: false }, { id: "l2", name: "dup" }, { id: "bad id!", name: "x" }, { name: "no id" }])).toEqual([
      { id: DEFAULT_LAYER_ID, name: "Layer 1", visible: true, locked: false },
      { id: "l2", name: "Physical", visible: false, locked: false },
    ]);
    expect(layersOf([])).toEqual([{ id: DEFAULT_LAYER_ID, name: "Layer 1", visible: true, locked: false }]);
    expect(isPlainLayers(layersOf([]))).toBe(true);
    expect(isPlainLayers([L("default", "Layer 1", false)])).toBe(false);
  });

  it("new layers get unique ids and names; find by id or name; move", () => {
    const list = [L("default", "Layer 1"), L("layer-2", "Layer 2")];
    expect(newLayer(list)).toEqual(L("layer-3", "Layer 3"));
    expect(newLayer(list, "Layer 2").name).toBe("Layer 2 2");
    expect(findLayer(list, "layer 2")?.id).toBe("layer-2");
    expect(moveLayer(list, "layer-2", 0).map((l) => l.id)).toEqual(["layer-2", "default"]);
  });
});

describe("membership", () => {
  const layers = [L("default", "Layer 1"), L("l2", "L2", false), L("l3", "L3", true, true)];
  const scene = [
    el("a"),
    el("b", inLayer("l2")),
    el("bt", { type: "text", containerId: "b" }),
    el("z", { customData: { mydrawZone: true, mydrawLayer: "l3" } }),
    el("zt", { type: "text", customData: { mydrawZoneTitle: "z" } }),
    el("ghost", inLayer("gone")),
    el("arrow", { type: "arrow", ...inLayer("l3"), startBinding: { elementId: "a" }, endBinding: { elementId: "b" } }),
  ];
  it("bound text and zone title follow their owner; unknown layer = default", () => {
    const m = layerMap(scene, layers);
    expect(m.get("bt")).toBe("l2");
    expect(m.get("zt")).toBe("l3");
    expect(m.get("ghost")).toBe("default");
    expect(m.get("arrow")).toBe("l3");
    expect(layerCounts(scene, layers)).toEqual({ default: 2, l2: 1, l3: 2 });
  });
  it("hidden layer hides its elements and their labels; locked layer is listed", () => {
    expect([...hiddenIds(scene, layers)].sort()).toEqual(["b", "bt"]);
    expect([...lockedIds(scene, layers)].sort()).toEqual(["arrow", "z", "zt"]);
    expect(hiddenIds(scene, []).size).toBe(0);
  });
  it("export choices", () => {
    expect(exportHidden(scene, layers, null, "all").size).toBe(0);
    expect([...exportHidden(scene, layers, null, "visible")].sort()).toEqual(["b", "bt"]);
    expect([...exportHidden(scene, layers, null, ["L2"])].sort()).toEqual(["a", "arrow", "ghost", "z", "zt"]);
  });
});

describe("tag filter", () => {
  const scene = [
    el("f", { type: "frame" }),
    el("web", { customData: { mydrawTags: ["prod"], mydrawZoneId: "z" } }),
    el("webT", { type: "text", containerId: "web" }),
    el("icon", { groupIds: ["g1"], customData: { mydrawTags: ["Prod"] } }),
    el("iconImg", { type: "image", groupIds: ["g1"] }),
    el("db", { customData: { mydrawTags: ["dev"] } }),
    el("z", { customData: { mydrawZone: true } }),
    el("zt", { type: "text", customData: { mydrawZoneTitle: "z" } }),
    el("a1", { type: "arrow", startBinding: { elementId: "web" }, endBinding: { elementId: "icon" } }),
    el("a2", { type: "arrow", startBinding: { elementId: "web" }, endBinding: { elementId: "db" } }),
  ];
  it("shows matches with their groups, labels, zones and arrows between them", () => {
    expect([...hiddenIds(scene, [], ["prod"])].sort()).toEqual(["a2", "db"]);
    expect([...hiddenIds(scene, [], ["dev"])].sort()).toEqual(["a1", "a2", "icon", "iconImg", "web", "webT", "z", "zt"]);
    expect(allTags(scene)).toEqual([
      { tag: "dev", count: 1 },
      { tag: "prod", count: 2 },
    ]);
  });
  it("tags normalize; customData helpers keep an object", () => {
    expect(normalizeTags([" prod ", "PROD", "vlan 10", 3])).toEqual(["prod", "vlan-10"]);
    expect(normalizeTags("a, b")).toEqual(["a", "b"]);
    expect(withTags({ mydrawTags: ["x"] }, [])).toEqual({});
    expect(withLayer({ mydrawLayer: "l2", ip: "1" }, DEFAULT_LAYER_ID)).toEqual({ ip: "1" });
    expect(withLayer(null, "l2")).toEqual({ mydrawLayer: "l2" });
  });
});

describe("orderByLayers", () => {
  it("stacks by layer, keeps order inside one, frames at the bottom", () => {
    const layers = [L("default", "Layer 1"), L("top", "Top")];
    const scene = [el("t1", inLayer("top")), el("a"), el("f", { type: "frame" }), el("t2", inLayer("top")), el("b")];
    expect(orderByLayers(scene, layers)).toEqual(["f", "a", "b", "t1", "t2"]);
    expect(orderByLayers([el("f", { type: "frame" }), el("a"), el("t", inLayer("top"))], layers)).toBeNull();
  });
});

describe("select by layer / tag", async () => {
  const { selectWhere } = await import("../shared/selectWhere");
  it("matches layer (default when unset) and tag", () => {
    const scene = [el("a"), el("b", inLayer("l2", ["Prod"])), el("c", { customData: { mydrawTags: ["dev"] } })] as never;
    expect(selectWhere(scene, { layer: "default" })).toEqual(["a", "c"]);
    expect(selectWhere(scene, { layer: "l2" })).toEqual(["b"]);
    expect(selectWhere(scene, { tag: "prod" })).toEqual(["b"]);
  });
});

describe("icon nodes", () => {
  it("the image and caption follow the node's layer", () => {
    const layers = [L("default", "Layer 1"), L("l2", "L2", false)];
    const scene = [el("n", { groupIds: ["g"], customData: { mydrawNode: "icon", mydrawLayer: "l2" } }), el("img", { type: "image", groupIds: ["g"] }), el("cap", { type: "text", groupIds: ["g"] })];
    expect([...hiddenIds(scene, layers)].sort()).toEqual(["cap", "img", "n"]);
  });
});

describe("cli --layers", async () => {
  const { parseCliArgs } = await import("../shared/cli");
  it("parses visible, all and names", () => {
    expect((parseCliArgs(["export", "a.excalidraw", "--layers", "all"]) as { layers?: unknown }).layers).toBe("all");
    expect((parseCliArgs(["export", "a.excalidraw", "--layers", "Physical, Notes"]) as { layers?: unknown }).layers).toEqual(["Physical", "Notes"]);
    expect((parseCliArgs(["export", "a.excalidraw"]) as { layers?: unknown }).layers).toBeUndefined();
  });
});
