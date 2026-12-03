import { describe, expect, it } from "vitest";
import { applyDraft, applyDraftMeta, draftMetaDelta, mergeMetaList, cleanDraftName, draftConflicts, draftFileIds, draftFromScenes, draftSummary, fingerprint, isEmptyDraft, normalizeDrafts, repairBindings, sceneFingerprint, type DraftEl } from "../shared/drafts";

const el = (id: string, extra: Partial<DraftEl> = {}): DraftEl => ({ id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, version: 1, versionNonce: 1, ...extra });
const nonce = () => 42;

describe("fingerprint", () => {
  it("ignores bookkeeping and key order", () => {
    expect(fingerprint(el("a", { version: 7, versionNonce: 9, updated: 5, seed: 3, index: "a1", boundElements: [{ id: "x", type: "arrow" }] }))).toBe(fingerprint(el("a")));
    expect(fingerprint({ id: "a", type: "rectangle", x: 1, y: 2 })).toBe(fingerprint({ y: 2, x: 1, type: "rectangle", id: "a" }));
    expect(fingerprint(el("a", { x: 5 }))).not.toBe(fingerprint(el("a")));
  });

  it("hashes a scene regardless of order and deleted elements", () => {
    expect(sceneFingerprint([el("a"), el("b")])).toBe(sceneFingerprint([el("b"), el("a"), el("c", { isDeleted: true })]));
    expect(sceneFingerprint([el("a")])).not.toBe(sceneFingerprint([el("a", { x: 1 })]));
  });
});

describe("draftFromScenes", () => {
  it("records added, changed and removed elements with base fingerprints", () => {
    const base = [el("a"), el("b"), el("c")];
    const edited = [el("a", { version: 4 }), el("b", { x: 40, version: 2 }), el("d")];
    const d = draftFromScenes(base, edited, { name: "  Add   NAS backup ", id: "d1", created: 5 });
    expect(d.name).toBe("Add NAS backup");
    expect(d.added.map((e) => e.id)).toEqual(["d"]);
    expect(d.changed.map((e) => e.id)).toEqual(["b"]);
    expect(d.removed).toEqual(["c"]);
    expect(d.base).toEqual({ b: fingerprint(el("b")), c: fingerprint(el("c")) });
    expect(d.baseHash).toBe(sceneFingerprint(base));
    expect(draftSummary(d)).toBe("1 added, 1 removed, 1 changed");
    expect(isEmptyDraft(draftFromScenes(base, base))).toBe(true);
  });

  it("counts a new arrow binding as a change of the shape", () => {
    const d = draftFromScenes([el("a")], [el("a", { boundElements: [{ id: "ar", type: "arrow" }] })]);
    expect(d.changed.map((e) => e.id)).toEqual(["a"]);
  });

  it("keeps the first base fingerprint when a draft is stored again", () => {
    const first = draftFromScenes([el("a")], [el("a", { x: 10 })], { id: "d1" });
    // The drawing edited `a` meanwhile; the draft tab re-applied the draft's version on top.
    const second = draftFromScenes([el("a", { y: 99 })], [el("a", { x: 20 })], { prev: first });
    expect(second.id).toBe("d1");
    expect(second.base.a).toBe(fingerprint(el("a")));
    // ...so the edit in the drawing is still a conflict.
    expect(draftConflicts([el("a", { y: 99 })], second)).toEqual([{ id: "a", kind: "edited", draft: "changed" }]);
  });

  it("keeps an element the drawing deleted as a change (not an add)", () => {
    const first = draftFromScenes([el("a")], [el("a", { x: 10 })], { id: "d1" });
    const second = draftFromScenes([], [el("a", { x: 10 })], { prev: first });
    expect(second.added).toEqual([]);
    expect(second.changed.map((e) => e.id)).toEqual(["a"]);
    expect(draftConflicts([], second)).toEqual([{ id: "a", kind: "deleted", draft: "changed" }]);
  });
});

describe("applyDraft", () => {
  it("adds, replaces in place and deletes, bumping versions", () => {
    const scene = [el("a"), el("b"), el("c")];
    const d = draftFromScenes(scene, [el("a"), el("b", { x: 40 }), el("d", { index: "zz" })]);
    const r = applyDraft(scene, d, { nonce });
    expect(r.conflicts).toEqual([]);
    expect(r.elements.map((e) => e.id)).toEqual(["a", "b", "c", "d"]);
    expect(r.elements[1]).toMatchObject({ x: 40, version: 2, versionNonce: 42 });
    expect(r.elements[2]).toMatchObject({ isDeleted: true, version: 2 });
    expect(r.elements[3]).toMatchObject({ id: "d", index: null, isDeleted: false });
    expect(r.elements[0]).toBe(scene[0]);
    expect(r.touched.sort()).toEqual(["b", "d"]);
    expect(r.removed).toEqual(["c"]);
  });

  it("finds conflicts and settles them by resolve / prefer", () => {
    const base = [el("a"), el("b")];
    const d = draftFromScenes(base, [el("a", { x: 10 })]); // a changed, b removed
    const now = [el("a", { y: 5 }), el("b", { strokeColor: "#f00" })];
    expect(draftConflicts(now, d)).toEqual([
      { id: "a", kind: "edited", draft: "changed" },
      { id: "b", kind: "edited", draft: "removed" },
    ]);
    const keepCurrent = applyDraft(now, d, { prefer: "current", nonce });
    expect(keepCurrent.elements).toEqual(now);
    const mixed = applyDraft(now, d, { resolve: { a: "draft", b: "current" }, prefer: "current", nonce });
    expect(mixed.elements[0]).toMatchObject({ x: 10, y: 0 });
    expect(mixed.elements[1]).toBe(now[1]);
    // The same edit on both sides is no conflict.
    expect(draftConflicts([el("a", { x: 10 }), el("b")], d)).toEqual([]);
  });

  it("restores an element the drawing deleted when the draft wins", () => {
    const d = draftFromScenes([el("a")], [el("a", { x: 10 })]);
    expect(applyDraft([] as DraftEl[], d).elements.map((e) => e.id)).toEqual(["a"]);
    expect(applyDraft([] as DraftEl[], d, { prefer: "current" }).elements).toEqual([]);
    const soft = applyDraft([el("a", { isDeleted: true, version: 5 })], d, { nonce });
    expect(soft.elements[0]).toMatchObject({ x: 10, isDeleted: false, version: 6 });
  });

  it("keeps arrows bound on both sides", () => {
    const base = [el("s"), el("t")];
    const arrow = el("ar", { type: "arrow", startBinding: { elementId: "s" }, endBinding: { elementId: "t" } });
    const edited = [el("s", { boundElements: [{ id: "ar", type: "arrow" }] }), el("t", { boundElements: [{ id: "ar", type: "arrow" }] }), arrow];
    const d = draftFromScenes(base, edited);
    // Meanwhile the drawing bound another arrow to s.
    const other = el("o", { type: "arrow", startBinding: { elementId: "s" } });
    const now = [el("s", { boundElements: [{ id: "o", type: "arrow" }] }), el("t"), other];
    const r = applyDraft(now, d, { nonce });
    const s = r.elements.find((e) => e.id === "s")!;
    expect(s.boundElements?.map((b) => b.id).sort()).toEqual(["ar", "o"]);
    expect(r.elements.find((e) => e.id === "t")!.boundElements?.map((b) => b.id)).toEqual(["ar"]);
  });
});

describe("repairBindings", () => {
  it("drops links to deleted elements and adds missing back-links", () => {
    const els = [el("s", { boundElements: [{ id: "gone", type: "arrow" }] }), el("lbl", { type: "text", containerId: "s" }), el("ar", { type: "arrow", endBinding: { elementId: "x" } })];
    const r = repairBindings(els, nonce);
    expect(r[0].boundElements).toEqual([{ id: "lbl", type: "text" }]);
    expect(r[0].version).toBe(2);
    expect(r[2].endBinding).toBeNull();
    expect(r[1]).toBe(els[1]);
  });
});

describe("normalizeDrafts", () => {
  it("keeps valid drafts only", () => {
    const list = normalizeDrafts([
      { id: "d1", name: "", base: { a: "x", b: 3 }, added: [el("n"), { nope: 1 }], changed: [], removed: ["a", 4], created: 7, files: { f: { id: "f" } } },
      { id: "d1", name: "dup" },
      { id: "bad id!", name: "x" },
      null,
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "d1", name: "Draft", base: { a: "x" }, removed: ["a"], created: 7 });
    expect(list[0].added.map((e) => e.id)).toEqual(["n"]);
    expect(normalizeDrafts("x")).toEqual([]);
    expect(cleanDraftName(42)).toBe("Draft");
  });

  it("lists the image files a draft uses", () => {
    expect(draftFileIds({ added: [el("i", { type: "image", fileId: "f1" })], changed: [el("j", { type: "image", fileId: "f1" }), el("k")] })).toEqual(["f1"]);
  });
});

describe("draft meta (rules, flows, layers ... carried back)", () => {
  const r = (id: string, v: string) => ({ id, v });
  it("records only the lists the draft tab changed, keeping the first base", () => {
    const base = { flows: [r("a", "1")], rules: [r("x", "1")] };
    expect(draftMetaDelta(base, base)).toBeUndefined();
    const d = draftMetaDelta(base, { flows: [r("a", "2")], rules: [r("x", "1")] })!;
    expect(Object.keys(d)).toEqual(["flows"]);
    expect(d.flows).toEqual({ base: [r("a", "1")], draft: [r("a", "2")] });
    // Reopened later: the tab starts from the merged list; the first base stays.
    const again = draftMetaDelta({ flows: [r("a", "1")] }, { flows: [r("a", "3")] }, d)!;
    expect(again.flows!.base).toEqual([r("a", "1")]);
    // Back to the base: nothing to carry.
    expect(draftMetaDelta({ flows: [r("a", "1")] }, { flows: [r("a", "1")] }, d)).toBeUndefined();
  });
  it("merges by id: the draft's adds / changes / removals win, the drawing's other edits stay", () => {
    const base = [r("a", "1"), r("b", "1"), r("c", "1")];
    const draft = [r("a", "2"), r("b", "1"), r("d", "1")]; // a changed, c removed, d added
    const current = [r("a", "1"), r("b", "9"), r("c", "1"), r("e", "1")]; // b changed, e added in the drawing
    expect(mergeMetaList(base, draft, current)).toEqual([r("a", "2"), r("b", "9"), r("d", "1"), r("e", "1")]);
  });
  it("applies only the lists the draft carries", () => {
    const out = applyDraftMeta({ flows: [r("a", "1")], rules: [r("x", "1")] }, { flows: { base: [r("a", "1")], draft: [] } });
    expect(out).toEqual({ flows: [] });
    expect(applyDraftMeta({}, undefined)).toEqual({});
  });
  it("survives the file round trip", () => {
    const d = normalizeDrafts([{ id: "d1", name: "x", meta: { flows: { base: [], draft: [r("a", "1")] }, junk: 1, rules: { base: 3 } } }])[0];
    expect(d.meta).toEqual({ flows: { base: [], draft: [r("a", "1")] } });
  });
});
