// Proxmox VE -> diagram, from the API's `GET /api2/json/cluster/resources` ({data: [...]}) or that array.
// A zone per cluster node (host); VMs (qemu) and containers (lxc) inside it, storage as cylinders.
// Optional `networks` ({vmid: ["vmbr0", ...]}, from each guest's config netN bridge=) adds bridges as
// nodes with arrows from the guests. Ids: "pve:<node>", "vm:<vmid>", "storage:<node>/<name>".
import { compact, excluded, safeId, uniqueIds, type InfraFilters, type InfraResult, type InfraSpec } from "./common";

type Loose = Record<string, unknown>;

export function isProxmoxJson(data: unknown): boolean {
  const list = Array.isArray(data) ? data : (data as Loose | null)?.data;
  return Array.isArray(list) && list.length > 0 && list.every((x) => x && typeof x === "object" && "type" in x) && list.some((x) => ["qemu", "lxc", "node"].includes(String((x as Loose).type)));
}

const gb = (n: unknown) => (typeof n === "number" && n > 0 ? `${Math.round((n / 1024 ** 3) * 10) / 10} GB` : "");

export function proxmoxToSpec(data: unknown, f: InfraFilters = {}, networks: Record<string, string[]> = {}): InfraResult {
  if (!isProxmoxJson(data)) throw new Error("Proxmox data must be /cluster/resources output");
  const list = (Array.isArray(data) ? data : (data as Loose).data) as Loose[];
  const spec: InfraSpec = { nodes: [], edges: [], zones: [], direction: "down" };
  const warnings: string[] = [];
  for (const r of list) {
    if (r.type !== "node") continue;
    spec.zones.push({ id: `pve:${safeId(String(r.node))}`, label: `${r.node}${r.status && r.status !== "online" ? ` (${r.status})` : ""}`, kind: "onprem" });
  }
  for (const r of list) {
    const node = String(r.node ?? "");
    const zone = node ? `pve:${safeId(node)}` : undefined;
    if (zone && !spec.zones.some((z) => z.id === zone)) spec.zones.push({ id: zone, label: node, kind: "onprem" });
    if (r.type === "qemu" || r.type === "lxc") {
      if (r.template) continue;
      const name = String(r.name ?? r.vmid);
      if (excluded(name, f) || (f.onlyRunning && r.status !== "running")) continue;
      spec.nodes.push({
        id: `vm:${r.vmid}`,
        label: name,
        zone,
        kind: r.type === "qemu" ? "VM" : "LXC",
        ...(f.icons === false ? {} : { icon: `Dashboard Icons:${r.type === "qemu" ? "proxmox" : "linuxcontainers"}` }),
        ...(r.type === "qemu" ? { shape: "server" } : {}),
        data: compact({ vmid: r.vmid, type: r.type, status: r.status, cpus: r.maxcpu, memory: gb(r.maxmem), disk: gb(r.maxdisk), tags: r.tags }),
      });
      for (const br of networks[String(r.vmid)] ?? []) {
        const bid = `bridge:${safeId(node)}/${safeId(br)}`;
        if (!spec.nodes.some((n) => n.id === bid)) spec.nodes.push({ id: bid, label: br, zone, kind: "bridge", shape: "hexagon" });
        spec.edges.push({ from: `vm:${r.vmid}`, to: bid });
      }
    } else if (r.type === "storage") {
      const name = String(r.storage ?? r.id);
      if (excluded(name, f)) continue;
      spec.nodes.push({ id: `storage:${safeId(node)}/${safeId(name)}`, label: name, zone, kind: "storage", shape: "cylinder", data: compact({ type: r.plugintype, status: r.status, size: gb(r.maxdisk), used: gb(r.disk) }) });
    }
  }
  if (!spec.nodes.length) warnings.push("no guests or storage left after the filters");
  return { spec: uniqueIds(spec), warnings };
}
