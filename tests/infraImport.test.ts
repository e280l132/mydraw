import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chooseAlgorithm, detectSource, infraToSpec, mergeReimport } from "../shared/infraImport";
import { normalizeSpec } from "../shared/diagram";

const fx = (f: string) => readFileSync(path.join(__dirname, "fixtures/infra", f), "utf8");
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

describe("detectSource", () => {
  it("recognises every fixture", () => {
    expect(detectSource(fx("compose.yml"))).toBe("compose");
    expect(detectSource(fx("docker.json"))).toBe("docker");
    expect(detectSource(fx("kubernetes.json"))).toBe("kubernetes");
    expect(detectSource(fx("terraform.json"))).toBe("terraform");
    expect(detectSource(fx("proxmox.json"))).toBe("proxmox");
    expect(detectSource("{}")).toBeNull();
    expect(detectSource("::: not yaml")).toBeNull();
  });
});

describe("compose", () => {
  const r = infraToSpec("auto", fx("compose.yml"));
  it("services, networks, depends_on", () => {
    expect(ids(r.spec.nodes)).toEqual(["api", "cache", "db", "web"]);
    expect(ids(r.spec.zones)).toEqual(["net:back", "net:front"]);
    expect(r.spec.nodes.find((n) => n.id === "web")).toMatchObject({ zone: "net:front", icon: "Dashboard Icons:nginx", data: { image: "nginx:1.27", ports: "8080:80", networks: "front, back" } });
    expect(r.spec.nodes.find((n) => n.id === "db")).toMatchObject({ shape: "cylinder", zone: "net:back" });
    expect(r.spec.edges.map((e) => `${e.from}->${e.to}`).sort()).toEqual(["api->cache", "api->db", "web->api"]);
    expect(() => normalizeSpec(r.spec)).not.toThrow();
  });
  it("filters", () => {
    expect(ids(infraToSpec("compose", fx("compose.yml"), { exclude: "cache", icons: false }).spec.nodes)).toEqual(["api", "db", "web"]);
  });
});

describe("docker", () => {
  it("containers by compose project, depends_on label, running filter", () => {
    const r = infraToSpec("docker", fx("docker.json"));
    expect(ids(r.spec.nodes)).toEqual(["shop-api-1", "shop-web-1", "watchtower"]);
    expect(r.spec.nodes.find((n) => n.id === "shop-web-1")).toMatchObject({ zone: "project:shop", data: { status: "running", ip: "172.18.0.3", ports: "8080:80" } });
    expect(r.spec.edges).toEqual([{ from: "shop-web-1", to: "shop-api-1", kind: "depends on" }]);
    expect(ids(infraToSpec("portainer", fx("docker.json"), { onlyRunning: true }).spec.nodes)).toEqual(["shop-api-1", "shop-web-1"]);
  });
});

describe("kubernetes", () => {
  const r = infraToSpec("kubernetes", fx("kubernetes.json"));
  it("workloads, services, ingress per namespace", () => {
    expect(ids(r.spec.nodes)).toEqual(["kube-system/deploy/coredns", "shop/deploy/web", "shop/ing/shop", "shop/sts/db", "shop/svc/db", "shop/svc/web"]);
    expect(ids(r.spec.zones)).toEqual(["ns:kube-system", "ns:shop"]);
    expect(r.spec.edges.map((e) => `${e.from}->${e.to}`).sort()).toEqual(["shop/ing/shop->shop/svc/web", "shop/svc/db->shop/sts/db", "shop/svc/web->shop/deploy/web"]);
    expect(r.spec.nodes.find((n) => n.id === "shop/sts/db")?.data?.status).toBe("down");
    expect(r.spec.nodes.find((n) => n.id === "shop/deploy/web")?.data?.status).toBe("up");
  });
  it("namespace filter and pods", () => {
    expect(infraToSpec("kubernetes", fx("kubernetes.json"), { namespace: "kube-system" }).spec.nodes).toHaveLength(1);
    expect(ids(infraToSpec("kubernetes", fx("kubernetes.json"), { namespace: "shop", pods: true }).spec.nodes)).toContain("shop/pod/web-abc");
  });
});

describe("terraform", () => {
  it("VPC and subnet zones, resources, depends_on", () => {
    const r = infraToSpec("terraform", fx("terraform.json"));
    expect(ids(r.spec.zones)).toEqual(["aws_subnet.private", "aws_vpc.main"]);
    expect(r.spec.zones.find((z) => z.id === "aws_subnet.private")).toMatchObject({ parent: "aws_vpc.main", kind: "subnet-private" });
    expect(ids(r.spec.nodes)).toEqual(["aws_db_instance.db", "aws_instance.app"]);
    expect(r.spec.nodes.find((n) => n.id === "aws_instance.app")).toMatchObject({ label: "app-1", zone: "aws_subnet.private", data: { ip: "10.0.1.10", instanceType: "t3.small" } });
    expect(r.spec.nodes.find((n) => n.id === "aws_db_instance.db")).toMatchObject({ zone: "aws_vpc.main", shape: "cylinder" });
    expect(r.spec.edges).toEqual([{ from: "aws_instance.app", to: "aws_db_instance.db", kind: "depends on" }]);
    expect(() => normalizeSpec(r.spec)).not.toThrow();
  });
});

describe("proxmox", () => {
  it("hosts, guests, storage, bridges", () => {
    const r = infraToSpec("proxmox", fx("proxmox.json"), {}, { networks: { "101": ["vmbr0"] } });
    expect(ids(r.spec.nodes)).toEqual(["bridge:pve1/vmbr0", "storage:pve1/local-lvm", "vm:101", "vm:200"]);
    expect(r.spec.nodes.find((n) => n.id === "vm:101")).toMatchObject({ zone: "pve:pve1", kind: "VM", data: { status: "running", memory: "4 GB" } });
    expect(r.spec.edges).toEqual([{ from: "vm:101", to: "bridge:pve1/vmbr0" }]);
    expect(ids(infraToSpec("proxmox", fx("proxmox.json"), { onlyRunning: true }).spec.nodes)).toEqual(["storage:pve1/local-lvm", "vm:101"]);
  });
});

describe("mergeReimport", () => {
  const next = infraToSpec("compose", fx("compose.yml"), { exclude: "cache" }).spec;
  const prev = infraToSpec("compose", fx("compose.yml")).spec;
  it("keeps removed nodes greyed with a badge, reports added", () => {
    const m = mergeReimport(next, prev);
    expect(m.removed).toEqual(["cache"]);
    expect(m.added).toEqual([]);
    const ghost = m.spec.nodes.find((n) => n.id === "cache")!;
    expect(ghost).toMatchObject({ emphasis: "muted", zone: "net:back", data: { infraRemoved: "yes" } });
    expect(m.spec.edges.some((e) => e.to === "cache")).toBe(true);
    expect(() => normalizeSpec(m.spec)).not.toThrow();
  });
  it("drops them when asked; no previous = all added", () => {
    expect(mergeReimport(next, prev, true).spec.nodes.some((n) => n.id === "cache")).toBe(false);
    expect(mergeReimport(next, null).added).toHaveLength(3);
  });
});

describe("chooseAlgorithm", () => {
  const zones = Array.from({ length: 8 }, (_, i) => ({ id: `z${i}`, label: `p${i}` }));
  const nodes = zones.map((z, i) => ({ id: `n${i}`, label: `c${i}`, zone: z.id }));
  it("packs many separate groups, keeps connected ones layered", () => {
    expect(chooseAlgorithm({ nodes, edges: [], zones }).algorithm).toBe("grid");
    const linked = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
    expect(chooseAlgorithm({ nodes, edges: linked, zones }).algorithm).toBeUndefined();
    expect(chooseAlgorithm({ nodes: nodes.slice(0, 3), edges: [], zones: zones.slice(0, 3) }).algorithm).toBeUndefined();
  });
});
