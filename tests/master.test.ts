import { describe, expect, it } from "vitest";
import {
  activeMaster,
  anchorFrom,
  anchorPosition,
  fieldValues,
  fileStem,
  formatDate,
  MASTER_OF_KEY,
  masterDef,
  NO_MASTER_KEY,
  normalizeMaster,
  pageFrames,
  planIsEmpty,
  planMaster,
  templateSkeletons,
  withMaster,
  MASTER_TEMPLATES,
  type MasterPlanEl,
} from "../shared/master";
import { normalizeComponents, INSTANCE_KEY, type ComponentDef } from "../shared/components";
import { renderFields } from "../shared/placeholders";

const def = (master: unknown = { anchor: { corner: "br", dx: 10, dy: 10 }, enabled: true }): ComponentDef =>
  normalizeComponents([
    {
      id: "cmp-tb",
      name: "Title block",
      version: 2,
      master,
      elements: [
        { id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 40, groupIds: [] },
        { id: "txt", type: "text", x: 5, y: 5, width: 50, height: 20, groupIds: [], text: "Page {page} of {pages}", originalText: "Page {page} of {pages}" },
      ],
    },
  ])[0];

const frame = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): MasterPlanEl =>
  ({ id, type: "frame", x, y, width: 400, height: 300, groupIds: [], ...extra }) as MasterPlanEl;

/** An instance of `d` placed correctly on frame `f` (page n of m). */
function inst(d: ComponentDef, f: MasterPlanEl, n: number, m: number, group = `g-${f.id}`): MasterPlanEl[] {
  const at = anchorPosition(f, { width: 100, height: 40 }, d.master!.anchor);
  return [
    { id: `${f.id}-box`, type: "rectangle", x: at.x, y: at.y, width: 100, height: 40, groupIds: [group], locked: true, frameId: f.id, customData: { [MASTER_OF_KEY]: f.id, [INSTANCE_KEY]: { component: d.id, version: d.version, key: "box" } } },
    { id: `${f.id}-txt`, type: "text", x: at.x + 5, y: at.y + 5, width: 80, height: 20, groupIds: [group], locked: true, frameId: f.id, text: `Page ${n} of ${m}`, originalText: `Page ${n} of ${m}`, customData: { [MASTER_OF_KEY]: f.id, [INSTANCE_KEY]: { component: d.id, version: d.version, key: "txt" } } },
  ] as MasterPlanEl[];
}

const info = { file: "/x/net.excalidraw", version: "v2", date: "2026-12-02" };

describe("master spec", () => {
  it("normalizes untrusted values", () => {
    expect(normalizeMaster(null)).toBeNull();
    expect(normalizeMaster({})).toEqual({ anchor: { corner: "br", dx: 20, dy: 20 }, enabled: true });
    expect(normalizeMaster({ anchor: { corner: "tl", dx: "x", dy: 4 }, enabled: false, fields: { title: " Net ", author: 3 } })).toEqual({
      anchor: { corner: "tl", dx: 0, dy: 4 },
      enabled: false,
      fields: { title: "Net" },
    });
    expect(def().master).toEqual({ anchor: { corner: "br", dx: 10, dy: 10 }, enabled: true });
  });

  it("one master at a time", () => {
    const a = def();
    const b = { ...a, id: "cmp-b", name: "B", master: undefined };
    const list = withMaster([a, b], "cmp-b", { anchor: { corner: "tl", dx: 0, dy: 0 }, enabled: true });
    expect(list[0].master).toBeUndefined();
    expect(masterDef(list)?.id).toBe("cmp-b");
    expect(withMaster(list, null, null).some((d) => d.master)).toBe(false);
    expect(activeMaster([{ ...a, master: { ...a.master!, enabled: false } }])).toBeNull();
  });
});

describe("anchors", () => {
  const f = { x: 100, y: 50, width: 400, height: 300 };
  it("places each corner inwards", () => {
    const s = { width: 100, height: 40 };
    expect(anchorPosition(f, s, { corner: "tl", dx: 10, dy: 5 })).toEqual({ x: 110, y: 55 });
    expect(anchorPosition(f, s, { corner: "tr", dx: 10, dy: 5 })).toEqual({ x: 390, y: 55 });
    expect(anchorPosition(f, s, { corner: "bl", dx: 10, dy: 5 })).toEqual({ x: 110, y: 305 });
    expect(anchorPosition(f, s, { corner: "br", dx: 10, dy: 5 })).toEqual({ x: 390, y: 305 });
  });
  it("reads the anchor back from a box (round trip)", () => {
    for (const corner of ["tl", "tr", "bl", "br"] as const) {
      const a = { corner, dx: 12, dy: 8 };
      const at = anchorPosition(f, { width: 100, height: 40 }, a);
      expect(anchorFrom(f, { ...at, width: 100, height: 40 })).toEqual(a);
    }
  });
});

describe("fields", () => {
  it("renders {fields}, leaves unknown ones", () => {
    expect(renderFields("Page {page} of {PAGES} {nope}", { page: "2", pages: "3" })).toBe("Page 2 of 3 {nope}");
    expect(renderFields("%page%/{pages}", { page: "1", pages: "4" })).toBe("1/4");
  });
  it("fills values from the drawing", () => {
    expect(fieldValues(def().master, info, 1, 3)).toEqual({ title: "net", page: "1", pages: "3", date: "2026-12-02", file: "net.excalidraw", version: "v2", author: "" });
    expect(fieldValues({ ...def().master!, fields: { title: "Core", author: "Ops" } }, info, 2, 3)).toMatchObject({ title: "Core", author: "Ops" });
    expect(fileStem("a/b/c.excalidraw")).toBe("c");
    expect(formatDate(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("planMaster", () => {
  const d = def();
  const f1 = frame("f1", 0, 0);
  const f2 = frame("f2", 500, 0);
  const f3 = frame("f3", 0, 400);

  it("adds one instance per frame, in page order", () => {
    const p = planMaster([f3, f2, f1], d, info);
    expect(p.add.map((a) => [a.frameId, a.values.page, a.values.pages])).toEqual([
      ["f1", "1", "3"],
      ["f2", "2", "3"],
      ["f3", "3", "3"],
    ]);
    expect(p.add[0].at).toEqual({ x: 290, y: 250 });
    expect(pageFrames([f3, f2, f1]).map((f) => f.id)).toEqual(["f1", "f2", "f3"]);
  });

  it("is empty when every page is right", () => {
    const els = [f1, f2, ...inst(d, f1, 1, 2), ...inst(d, f2, 2, 2)];
    expect(planIsEmpty(planMaster(els, d, info))).toBe(true);
  });

  it("re-places after a frame moved or resized, re-renders page numbers", () => {
    const moved = { ...f1, x: 50, width: 450 } as MasterPlanEl;
    const els = [moved, f2, f3, ...inst(d, f1, 1, 2), ...inst(d, f2, 2, 2)];
    const p = planMaster(els, d, info);
    expect(p.move).toEqual([{ ids: ["f1-box", "f1-txt"], dx: 100, dy: 0 }]);
    expect(p.texts).toEqual([
      { id: "f1-txt", text: "Page 1 of 3" },
      { id: "f2-txt", text: "Page 2 of 3" },
    ]);
    expect(p.add.map((a) => a.frameId)).toEqual(["f3"]);
  });

  it("removes instances of deleted / opted-out frames, and all without a master", () => {
    const els = [f2, { ...f1, customData: { [NO_MASTER_KEY]: true } } as MasterPlanEl, ...inst(d, f1, 1, 2), ...inst(d, frame("gone", 0, 900), 1, 1)];
    const p = planMaster(els, d, info);
    expect(p.remove.sort()).toEqual(["f1-box", "f1-txt", "gone-box", "gone-txt"]);
    expect(planMaster([f1, ...inst(d, f1, 1, 1)], { ...d, master: { ...d.master!, enabled: false } }, info).remove).toHaveLength(2);
    expect(planMaster([f1, ...inst(d, f1, 1, 1)], null, info).remove).toHaveLength(2);
  });

  it("replaces an instance of an older version, drops duplicates, relocks", () => {
    const old = inst({ ...d, version: 1 }, f1, 1, 1);
    let p = planMaster([f1, ...old], d, info);
    expect(p.remove).toEqual(["f1-box", "f1-txt"]);
    expect(p.add).toHaveLength(1);
    const dup = inst(d, f1, 1, 1, "other").map((e) => ({ ...e, id: `dup-${e.id}` }));
    const unlocked = inst(d, f1, 1, 1).map((e) => ({ ...e, locked: false }));
    p = planMaster([f1, ...unlocked, ...dup], d, info);
    expect(p.remove.sort()).toEqual(["dup-f1-box", "dup-f1-txt"]);
    expect(p.fix).toEqual([
      { id: "f1-box", locked: true },
      { id: "f1-txt", locked: true },
    ]);
  });

  it("leaves the frame being edited alone", () => {
    const els = [f1, ...inst(d, f1, 1, 1).map((e) => ({ ...e, locked: false, text: "Page {page}", originalText: "Page {page}" }))];
    expect(planIsEmpty(planMaster(els, d, info, "f1"))).toBe(true);
  });
});

describe("templates", () => {
  it("each starter block has fields", () => {
    for (const t of MASTER_TEMPLATES) {
      const texts = templateSkeletons(t).filter((s) => s.type === "text").map((s) => s.text as string);
      expect(texts.some((s) => s.includes("{page}"))).toBe(true);
      expect(texts.some((s) => s.includes("{title}"))).toBe(true);
    }
  });
});
