import { describe, expect, it } from "vitest";
import { droppableEdges } from "../shared/softEdges";

describe("droppableEdges", () => {
  it("drops a side arrow whose ends stay connected through zones, keeps bridges", () => {
    const nodes = [{ id: "sw" }, { id: "ap" }, { id: "laptop", zone: "clients" }, { id: "pihole", zone: "servers" }, { id: "ses" }];
    const zones = [{ id: "clients" }, { id: "servers" }];
    const edges = [
      { id: "e1", from: "sw", to: "servers", soft: 0 },
      { id: "e2", from: "sw", to: "ap", soft: 0 },
      { id: "e3", from: "ap", to: "clients", soft: 2 },
      { id: "dns", from: "clients", to: "pihole", soft: 3 },
      { id: "mail", from: "pihole", to: "ses", soft: 2 },
    ];
    const d = droppableEdges(nodes, zones, edges);
    expect(d.has("dns")).toBe(true);
    expect(d.has("mail")).toBe(false); // the only tie of ses
    expect(d.has("e3")).toBe(false); // with dns gone, clients hangs on it
  });
});
