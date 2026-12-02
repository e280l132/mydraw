import { describe, expect, it } from "vitest";
import {
  adoptAsInstance,
  componentFromElements,
  defElementsFrom,
  detachMembers,
  detectOverrides,
  elementBounds,
  findComponent,
  instanceRef,
  instancesOf,
  instantiate,
  labelKey,
  mainKey,
  newComponentId,
  normalizeComponents,
  placementOf,
  syncInstance,
  upsertComponent,
  type CompEl,
  type ComponentDef,
  type IdGen,
} from "../shared/components";
import { cloneElements } from "../shared/cloneElements";

function gen(): IdGen {
  let n = 0;
  return { id: () => `n${++n}`, int: () => 7, now: 1 };
}

const el = (o: Partial<CompEl> & { id: string; type: string }): CompEl => ({ x: 0, y: 0, width: 10, height: 10, groupIds: [], strokeColor: "#000000", backgroundColor: "transparent", version: 1, ...o }) as CompEl;

/** A "server": box with a bound label, an icon image, an internal arrow from the box to the image. */
function server(): CompEl[] {
  return [
    el({ id: "box", type: "rectangle", x: 100, y: 200, width: 120, height: 80, groupIds: ["g1"], boundElements: [{ id: "lbl", type: "text" }, { id: "ext", type: "arrow" }], customData: { role: "web", mydrawZoneId: "z1" } }),
    el({ id: "lbl", type: "text", x: 130, y: 230, width: 60, height: 20, groupIds: ["g1"], containerId: "box", text: "Server", originalText: "Server", fontSize: 20 }),
    el({ id: "img", type: "image", x: 230, y: 200, width: 40, height: 40, groupIds: ["g1"], fileId: "f1" }),
  ];
}

function makeDef(): { def: ComponentDef; first: CompEl[] } {
  const def = componentFromElements(server(), "Server", []);
  return { def, first: adoptAsInstance(server(), def, gen()) };
}

describe("components: definitions", () => {
  it("are relative to the top-left, ids = keys, place-only data dropped", () => {
    const { def } = makeDef();
    expect(def.id).toBe("cmp-server");
    expect(def.version).toBe(1);
    const box = def.elements.find((e) => e.id === "box")!;
    expect([box.x, box.y]).toEqual([0, 0]);
    expect(def.elements.find((e) => e.id === "img")!.x).toBe(130);
    expect(box.customData).toEqual({ role: "web" });
    // The arrow from outside is not part of the definition.
    expect(box.boundElements).toEqual([{ id: "lbl", type: "text" }]);
    expect(elementBounds(def.elements)).toEqual({ x: 0, y: 0, width: 170, height: 80 });
    expect(mainKey(def)).toBe("box");
    expect(labelKey(def)).toBe("lbl");
  });

  it("names are unique, ids slugged", () => {
    const { def } = makeDef();
    expect(() => componentFromElements(server(), "server", [def])).toThrow(/already/);
    expect(newComponentId("Server", [def])).toBe("cmp-server-2");
    expect(findComponent([def], "SERVER")).toBe(def);
    expect(findComponent([def], "cmp-server")).toBe(def);
    expect(upsertComponent([def], { ...def, version: 2 })[0].version).toBe(2);
  });

  it("normalize drops junk and duplicates", () => {
    const { def } = makeDef();
    const list = normalizeComponents([def, { ...def }, { id: "x", name: "Empty", elements: [] }, null, { id: "y", name: "Y", version: -3, elements: [{ id: "a", type: "rectangle" }] }]);
    expect(list.map((c) => c.id)).toEqual(["cmp-server", "y"]);
    expect(list[1].version).toBe(1);
    expect(normalizeComponents("nope")).toEqual([]);
  });

  it("refuses a selection that is already an instance", () => {
    const { first } = makeDef();
    expect(() => componentFromElements(first, "Other", [])).toThrow(/detach/);
  });
});

describe("components: instances", () => {
  it("adopt groups the selection and links it", () => {
    const { def, first } = makeDef();
    expect(first.every((e) => instanceRef(e)?.component === def.id)).toBe(true);
    expect(first[0].groupIds).toEqual(["g1", "n1"]);
    expect(instancesOf(first, [def])).toHaveLength(1);
    expect(placementOf(first, def)).toEqual({ x: 100, y: 200, scale: 1 });
  });

  it("instantiate places, scales and overrides label + properties", () => {
    const { def } = makeDef();
    const els = instantiate(def, { x: 500, y: 600 }, gen(), { scale: 2, label: "web-1", properties: { ip: "10.0.0.1" } });
    const box = els.find((e) => instanceRef(e)!.key === "box")!;
    const lbl = els.find((e) => instanceRef(e)!.key === "lbl")!;
    expect([box.x, box.y, box.width, box.height]).toEqual([500, 600, 240, 160]);
    expect(lbl.fontSize).toBe(40);
    expect(lbl.text).toBe("web-1");
    expect(lbl.containerId).toBe(box.id);
    expect(box.boundElements).toEqual([{ id: lbl.id, type: "text" }]);
    expect(box.customData).toMatchObject({ role: "web", ip: "10.0.0.1" });
    expect(instanceRef(lbl)!.overrides).toEqual({ text: "web-1" });
    expect(instanceRef(box)!.overrides).toEqual({ props: { role: "web", ip: "10.0.0.1" } });
    // Own groups are fresh, plus one instance group shared by all.
    expect(new Set(els.map((e) => e.groupIds.at(-1))).size).toBe(1);
    expect(box.groupIds[0]).not.toBe("g1");
    expect(placementOf(els, def)).toEqual({ x: 500, y: 600, scale: 2 });
    // Excalidraw's drag-select only takes elements with locked === false.
    expect(els.every((e) => e.locked === false && e.isDeleted === false)).toBe(true);
    // Given ids (build_diagram: the main member takes the node's id).
    expect(instantiate(def, { x: 0, y: 0 }, gen(), { ids: { box: "node-a" } }).find((e) => e.id === "node-a")).toBeTruthy();
  });

  it("two instances (and a duplicate with new groups) are told apart", () => {
    const { def } = makeDef();
    const a = instantiate(def, { x: 0, y: 0 }, gen());
    const b = instantiate(def, { x: 400, y: 0 }, { ...gen(), id: (() => { let n = 100; return () => `m${++n}`; })() });
    const dup = cloneElements(b, { id: (() => { let n = 500; return () => `d${++n}`; })(), int: () => 1, now: 1 });
    expect(instancesOf([...a, ...b, ...dup], [def])).toHaveLength(3);
  });

  it("detect overrides: text, colour, properties, icon", () => {
    const { def } = makeDef();
    const d = (k: string) => def.elements.find((e) => e.id === k)!;
    expect(detectOverrides({ ...d("lbl"), text: "db", originalText: "db" }, d("lbl"))).toEqual({ text: "db" });
    expect(detectOverrides({ ...d("box"), strokeColor: "#ff0000", customData: { role: "db" } }, d("box"))).toEqual({ strokeColor: "#ff0000", props: { role: "db" } });
    expect(detectOverrides({ ...d("img"), fileId: "f2", customData: { mydrawIconColor: "#00f" } }, d("img"))).toEqual({ icon: { fileId: "f2", mydrawIconColor: "#00f" } });
    expect(detectOverrides(d("box"), d("box"))).toEqual({});
  });
});

describe("components: sync", () => {
  /** v2: the icon recolored, the box stroke red, a new note added at the left. */
  function v2(def: ComponentDef): { def: ComponentDef; offset: { x: number; y: number } } {
    const placed = instantiate(def, { x: 0, y: 0 }, gen());
    const edited = placed.map((e) => {
      const k = instanceRef(e)!.key;
      if (k === "img") return { ...e, fileId: "f2", customData: { ...e.customData, mydrawIconColor: "#ff0000" } };
      if (k === "box") return { ...e, strokeColor: "#ff0000" };
      return e;
    });
    const note = el({ id: "note", type: "text", x: -50, y: 10, width: 30, height: 20, text: "!", originalText: "!", fontSize: 20, groupIds: [...edited[0].groupIds.slice(-1)] });
    const { elements, offset } = defElementsFrom([...edited, note], { old: def });
    return { def: { ...def, version: 2, elements }, offset };
  }

  it("keeps position, scale, ids, zone, outside arrows and overrides", () => {
    const { def } = makeDef();
    const inst = instantiate(def, { x: 1000, y: 500 }, gen(), { scale: 0.5, label: "db-1" });
    const box0 = inst.find((e) => instanceRef(e)!.key === "box")!;
    // An arrow from outside bound to the box, the instance in a zone, pinned.
    const withArrow = inst.map((e) => (e.id === box0.id ? { ...e, boundElements: [...(e.boundElements ?? []), { id: "ext", type: "arrow" }], customData: { ...e.customData, mydrawZoneId: "z9", mydrawPinned: true } } : e));
    const { def: next, offset } = v2(def);
    expect(offset).toEqual({ x: -50, y: 0 });
    const r = syncInstance(withArrow, next, gen(), { old: def, offset });
    const all = [...r.changed, ...r.added];
    const box = all.find((e) => instanceRef(e)!.key === "box")!;
    const lbl = all.find((e) => instanceRef(e)!.key === "lbl")!;
    const img = all.find((e) => instanceRef(e)!.key === "img")!;
    const note = all.find((e) => instanceRef(e)!.key === "note")!;
    expect(box.id).toBe(box0.id);
    expect([box.x, box.y, box.width]).toEqual([1000, 500, 60]);
    expect(box.strokeColor).toBe("#ff0000");
    expect(box.boundElements).toEqual([{ id: lbl.id, type: "text" }, { id: "ext", type: "arrow" }]);
    expect(box.customData).toMatchObject({ mydrawZoneId: "z9", mydrawPinned: true });
    expect(lbl.text).toBe("db-1");
    expect(img.fileId).toBe("f2");
    expect(img.customData!.mydrawIconColor).toBe("#ff0000");
    expect(r.added).toHaveLength(1);
    expect(note.x).toBe(1000 - 25);
    expect(note.fontSize).toBe(10);
    expect(note.customData!.mydrawZoneId).toBe("z9");
    expect(note.customData!.mydrawPinned).toBeUndefined();
    expect(new Set(all.map((e) => e.groupIds.at(-1))).size).toBe(1);
    expect(all.every((e) => instanceRef(e)!.version === 2)).toBe(true);
    // Synced again with the same definition: nothing moves.
    const again = syncInstance(all, next, gen());
    expect(again.changed.find((e) => e.id === box.id)!.x).toBe(1000);
    expect(again.added).toHaveLength(0);
  });

  it("an instance's own colour and icon survive the definition's change", () => {
    const { def } = makeDef();
    const inst = instantiate(def, { x: 0, y: 0 }, gen()).map((e) => {
      const k = instanceRef(e)!.key;
      return k === "box" ? { ...e, backgroundColor: "#00ff00" } : k === "img" ? { ...e, fileId: "own" } : e;
    });
    const { def: next, offset } = v2(def);
    const r = syncInstance(inst, next, gen(), { old: def, offset });
    const box = r.changed.find((e) => instanceRef(e)!.key === "box")!;
    expect(box.backgroundColor).toBe("#00ff00");
    expect(box.strokeColor).toBe("#ff0000");
    expect(r.changed.find((e) => instanceRef(e)!.key === "img")!.fileId).toBe("own");
    expect(instanceRef(box)!.overrides).toEqual({ backgroundColor: "#00ff00" });
  });

  it("members whose key left the definition are deleted", () => {
    const { def } = makeDef();
    const inst = instantiate(def, { x: 0, y: 0 }, gen());
    const next = { ...def, version: 2, elements: def.elements.filter((e) => e.id !== "img") };
    const r = syncInstance(inst, next, gen());
    expect(r.removed).toHaveLength(1);
    expect(r.removed[0].isDeleted).toBe(true);
  });

  it("edit mode: overridden fields keep the definition's value unless edited", () => {
    const { def } = makeDef();
    const inst = instantiate(def, { x: 0, y: 0 }, gen(), { label: "web-7" });
    const before = new Map(inst.map((e) => [e.id, e]));
    // Label untouched while editing, box filled: the definition keeps "Server", gets the fill.
    const edited = inst.map((e) => (instanceRef(e)!.key === "box" ? { ...e, backgroundColor: "#123456" } : e));
    const { elements } = defElementsFrom(edited, { old: def, before });
    expect(elements.find((e) => e.id === "lbl")!.text).toBe("Server");
    expect(elements.find((e) => e.id === "box")!.backgroundColor).toBe("#123456");
    // The label edited while editing: that text becomes the definition's.
    const relabeled = inst.map((e) => (instanceRef(e)!.key === "lbl" ? { ...e, text: "Node", originalText: "Node" } : e));
    expect(defElementsFrom(relabeled, { old: def, before }).elements.find((e) => e.id === "lbl")!.text).toBe("Node");
  });

  it("detach removes the link only", () => {
    const { first } = makeDef();
    const plain = detachMembers(first, gen());
    expect(plain.every((e) => !instanceRef(e))).toBe(true);
    expect(plain[0].groupIds).toEqual(first[0].groupIds);
    expect(plain[0].customData).toMatchObject({ role: "web" });
  });
});
