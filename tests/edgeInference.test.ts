import { describe, expect, it } from "vitest";
import { inferEdgeWeights } from "../shared/edgeInference";
import type { NodeRole } from "../shared/nodeRoles";

const roles: Record<string, NodeRole> = { users: "entry", lb: "edge", web: "service", api: "service", db: "data", mon: "monitoring", cache: "data" };
const roleOf = (id: string) => roles[id] ?? null;

describe("inferEdgeWeights", () => {
  const edges = [
    { id: "e1", from: "users", to: "lb" },
    { id: "e2", from: "lb", to: "web" },
    { id: "e3", from: "web", to: "api" },
    { id: "e4", from: "api", to: "db" },
    { id: "e5", from: "web", to: "cache" },
    { id: "e6", from: "mon", to: "api" },
  ];
  it("thickens the longest entry-to-data path and thins monitoring", () => {
    const w = inferEdgeWeights(edges, roleOf);
    expect(["e1", "e2", "e3", "e4"].map((id) => w.get(id))).toEqual(["primary", "primary", "primary", "primary"]);
    expect(w.get("e5")).toBeUndefined();
    expect(w.get("e6")).toBe("secondary");
  });
  it("leaves a spec that sets any weight alone", () => {
    expect(inferEdgeWeights([...edges.slice(0, 5), { ...edges[5], weight: "normal" as const }], roleOf).size).toBe(0);
    expect(inferEdgeWeights(edges, roleOf, { Traffic: { weight: "primary" } }).size).toBe(0);
  });
  it("treats management kinds as side paths and survives cycles", () => {
    const w = inferEdgeWeights(
      [
        { id: "a", from: "users", to: "web" },
        { id: "b", from: "web", to: "api" },
        { id: "c", from: "api", to: "web" },
        { id: "d", from: "api", to: "db", kind: "Backup" },
      ],
      roleOf,
    );
    expect(w.get("d")).toBe("secondary");
    expect(w.get("a")).toBe("primary");
    expect(w.get("b")).toBe("primary");
  });
  it("needs three arrows", () => {
    expect(inferEdgeWeights(edges.slice(0, 2), roleOf).size).toBe(0);
  });
});

describe("autoIconFor", () => {
  it("matches exact names, with vendor prefixes, and skips generic labels", async () => {
    const { autoIconFor } = await import("../shared/library");
    const items = [
      { id: "s3", name: "Amazon S3", collection: "AWS", tags: [], kind: "svg" },
      { id: "redis", name: "Redis", kind: "svg" },
      { id: "db", name: "Database", kind: "svg" },
      { id: "x", name: "Orders", kind: "excalidraw" },
    ] as never[];
    expect(autoIconFor(items, "S3")?.id).toBe("s3");
    expect(autoIconFor(items, "redis")?.id).toBe("redis");
    expect(autoIconFor(items, "Database")).toBeNull();
    expect(autoIconFor(items, "Orders")).toBeNull();
    expect(autoIconFor(items, "Orders API")).toBeNull();
  });
});

describe("autoIconFor parts and sets", () => {
  it("finds the product in a qualified label, prefers official sets and the diagram's vendor", async () => {
    const { autoIconFor } = await import("../shared/library");
    const it = (id: string, name: string, collection: string, tags: string[] = []) => ({ id, name, collection, tags, kind: "svg" });
    const items = [
      it("classic-sqs", "SQS", "draw.io AWS (classic)"),
      it("sqs", "Amazon Simple Queue Service", "AWS", ["sqs", "queue"]),
      it("dash-s3", "S3", "Dashboard Icons"),
      it("s3", "Amazon Simple Storage Service", "AWS", ["s3"]),
      it("rds", "Amazon RDS", "AWS"),
      it("redis", "Redis", "Dashboard Icons"),
      it("ec", "Amazon ElastiCache", "AWS", ["redis"]),
      it("lambda", "AWS Lambda", "AWS"),
      it("ecs", "Amazon Elastic Container Service", "AWS", ["ecs"]),
      it("cart", "Cart", "Material Design Icons"),
    ] as never[];
    expect(autoIconFor(items, "SQS")?.id).toBe("sqs");
    expect(autoIconFor(items, "Order queue (SQS)")?.id).toBe("sqs");
    expect(autoIconFor(items, "RDS primary")?.id).toBe("rds");
    expect(autoIconFor(items, "Order email Lambda")?.id).toBe("lambda");
    expect(autoIconFor(items, "Web (ECS)")?.id).toBe("ecs");
    expect(autoIconFor(items, "S3 raw")?.id).toBe("dash-s3");
    expect(autoIconFor(items, "S3 raw", "AWS")?.id).toBe("s3");
    expect(autoIconFor(items, "Redis")?.id).toBe("redis");
    expect(autoIconFor(items, "Cart")?.id).toBe("cart");
    expect(autoIconFor(items, "Cart service")).toBeNull();
    expect(autoIconFor(items, "Orders API")).toBeNull();
  });
});

describe("autoIconFor stays out of common words", () => {
  it("does not match brand logos by a single word or a dropped vendor", async () => {
    const { autoIconFor } = await import("../shared/library");
    const it = (id: string, name: string, collection: string, tags: string[] = []) => ({ id, name, collection, tags, kind: "svg" });
    const items = [it("core", "Core", "Dashboard Icons"), it("gfi", "Google Fi", "Dashboard Icons"), it("gtv", "Google Tv", "Dashboard Icons"), it("docker", "Docker", "Dashboard Icons"), it("redis", "Redis", "Dashboard Icons")] as never[];
    expect(autoIconFor(items, "Core switch")).toBeNull();
    expect(autoIconFor(items, "Wi-Fi AP")).toBeNull();
    expect(autoIconFor(items, "TV")).toBeNull();
    expect(autoIconFor(items, "Docker host")).toBeNull();
    expect(autoIconFor(items, "Redis cache")?.id).toBe("redis");
  });
});
