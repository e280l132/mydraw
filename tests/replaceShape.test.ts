import { describe, expect, it } from "vitest";
import { carriedData, replacementBox } from "../shared/replaceShape";

describe("replace shape", () => {
  it("centres the new unit on the old one, at the old size or its own", () => {
    const old = { x: 100, y: 100, width: 200, height: 100 };
    expect(replacementBox(old, { width: 80, height: 60 }, true)).toEqual(old);
    expect(replacementBox(old, { width: 80, height: 60 }, false)).toEqual({ x: 160, y: 120, width: 80, height: 60 });
  });

  it("carries properties, zone, kind and pin but not what made the old one an icon", () => {
    expect(carriedData({ ip: "10.0.0.1", mydrawZoneId: "z", mydrawKind: "Server", mydrawPinned: true, mydrawNode: "icon", mydrawStencil: { id: "x" }, mydrawIconColor: "#f00" })).toEqual({ ip: "10.0.0.1", mydrawZoneId: "z", mydrawKind: "Server", mydrawPinned: true });
    expect(carriedData(undefined)).toEqual({});
  });
});
