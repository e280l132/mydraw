import { describe, expect, it } from "vitest";
import { diffScenes, diffSummary, elementChanges, type DiffEl } from "../shared/sceneDiff";
import { cleanSnapshotName, normalizeSnapshotIndex, snapshotsToPrune } from "../shared/snapshots";

const el = (id: string, extra: Partial<DiffEl> = {}): DiffEl => ({ id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, strokeColor: "#000", version: 1, versionNonce: 1, ...extra });

describe("diffScenes", () => {
  it("finds added, removed and changed elements, ignoring bookkeeping", () => {
    const before = [el("a"), el("b"), el("c"), el("gone", { isDeleted: true })];
    const after = [el("a", { version: 9, versionNonce: 7, seed: 3 }), el("b", { x: 40 }), el("d"), el("gone")];
    const d = diffScenes(before, after);
    expect(d.added.sort()).toEqual(["d", "gone"]);
    expect(d.removed).toEqual(["c"]);
    expect(d.changed).toEqual([{ id: "b", what: ["position"] }]);
    expect(diffSummary(d)).toBe("2 added, 1 removed, 1 changed");
    expect(diffSummary(diffScenes(before, before))).toBe("no changes");
  });

  it("names what changed: size, style (incl. effects in customData), text, properties", () => {
    expect(elementChanges(el("a"), el("a", { width: 120 }))).toEqual(["size"]);
    expect(elementChanges(el("a"), el("a", { strokeColor: "#f00" }))).toEqual(["style"]);
    expect(elementChanges(el("a"), el("a", { customData: { mydrawShadow: { blur: 4 } } }))).toEqual(["style"]);
    expect(elementChanges(el("a"), el("a", { customData: { ip: "10.0.0.1" } }))).toEqual(["properties"]);
    expect(elementChanges(el("t", { type: "text", text: "x" }), el("t", { type: "text", text: "y" }))).toEqual(["text"]);
  });

  it("folds a label's text change into its shape", () => {
    const before = [el("box"), el("lbl", { type: "text", text: "web-1", containerId: "box" })];
    const after = [el("box"), el("lbl", { type: "text", text: "web-2", containerId: "box" })];
    expect(diffScenes(before, after)).toEqual({ added: [], removed: [], changed: [{ id: "box", what: ["text"] }] });
    // A label added to an existing shape changes the shape's text; one removed too.
    expect(diffScenes([el("box")], after).changed).toEqual([{ id: "box", what: ["text"] }]);
    expect(diffScenes(after, [el("box")]).changed).toEqual([{ id: "box", what: ["text"] }]);
  });
});

describe("named and pinned versions", () => {
  it("never prunes named or pinned versions", () => {
    const ids = ["1000000000001", "1000000000002", "1000000000003", "1000000000004"];
    expect(snapshotsToPrune(ids, 2)).toEqual(["1000000000002", "1000000000001"]);
    expect(snapshotsToPrune(ids, 2, { "1000000000001": { name: "baseline" }, "1000000000002": { pinned: true } })).toEqual([]);
  });

  it("cleans names and untrusted index files", () => {
    expect(cleanSnapshotName("  before   VLAN change ")).toBe("before VLAN change");
    expect(cleanSnapshotName("   ")).toBeUndefined();
    expect(normalizeSnapshotIndex({ "1000000000001": { name: " x ", pinned: true }, bad: { name: "y" }, "1000000000002": { pinned: "yes" } })).toEqual({ "1000000000001": { name: "x", pinned: true } });
    expect(normalizeSnapshotIndex(null)).toEqual({});
  });
});
