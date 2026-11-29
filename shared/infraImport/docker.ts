// Docker containers -> diagram. Reads the Docker Engine API list (`GET /containers/json`, also what
// Portainer's `/api/endpoints/<id>/docker/containers/json` returns) or `docker inspect` output. A zone
// per compose project (else per network), arrows from compose's depends_on label, status / image /
// ports / IP as properties.
import { compact, excluded, imageIcon, imageShape, labelMatches, safeId, uniqueIds, type InfraFilters, type InfraResult, type InfraSpec } from "./common";

type Loose = Record<string, unknown>;

interface Container {
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  networks: Record<string, Loose>;
  labels: Record<string, string>;
}

function fromList(c: Loose): Container {
  const names = Array.isArray(c.Names) ? (c.Names as string[]) : [];
  const ports = Array.isArray(c.Ports) ? (c.Ports as Loose[]).filter((p) => p.PublicPort).map((p) => `${p.PublicPort}:${p.PrivatePort}`) : [];
  return {
    name: (names[0] ?? String(c.Id ?? "").slice(0, 12)).replace(/^\//, ""),
    image: String(c.Image ?? ""),
    state: String(c.State ?? ""),
    status: String(c.Status ?? ""),
    ports: [...new Set(ports)].join(", "),
    networks: ((c.NetworkSettings as Loose | undefined)?.Networks as Record<string, Loose>) ?? {},
    labels: (c.Labels as Record<string, string>) ?? {},
  };
}

function fromInspect(c: Loose): Container {
  const cfg = (c.Config as Loose) ?? {};
  const st = (c.State as Loose) ?? {};
  const ports = (c.NetworkSettings as Loose | undefined)?.Ports as Record<string, { HostPort: string }[] | null> | undefined;
  const pub = Object.entries(ports ?? {}).flatMap(([inner, list]) => (list ?? []).map((b) => `${b.HostPort}:${inner.split("/")[0]}`));
  return {
    name: String(c.Name ?? "").replace(/^\//, ""),
    image: String(cfg.Image ?? ""),
    state: String(st.Status ?? ""),
    status: String(st.Status ?? ""),
    ports: [...new Set(pub)].join(", "),
    networks: ((c.NetworkSettings as Loose | undefined)?.Networks as Record<string, Loose>) ?? {},
    labels: (cfg.Labels as Record<string, string>) ?? {},
  };
}

export function isDockerJson(data: unknown): boolean {
  return Array.isArray(data) && data.length > 0 && data.every((x) => x && typeof x === "object" && ("Image" in x || "Config" in x) && ("Names" in x || "Name" in x));
}

export function dockerToSpec(data: unknown, f: InfraFilters = {}): InfraResult {
  if (!Array.isArray(data)) throw new Error("Docker data must be the container list (docker API /containers/json or docker inspect)");
  const warnings: string[] = [];
  const containers = (data as Loose[]).map((c) => ("Config" in c ? fromInspect(c) : fromList(c)));
  const spec: InfraSpec = { nodes: [], edges: [], zones: [], direction: "down" };
  const byService = new Map<string, string>(); // project/service -> node id
  for (const c of containers) {
    if (!c.name || excluded(c.name, f) || !labelMatches(c.labels, f)) continue;
    if (f.onlyRunning && c.state !== "running") continue;
    const project = c.labels["com.docker.compose.project"];
    const service = c.labels["com.docker.compose.service"];
    const netNames = Object.keys(c.networks);
    const zone = project ? `project:${safeId(project)}` : netNames[0] ? `net:${safeId(netNames[0])}` : undefined;
    if (zone && !spec.zones.some((z) => z.id === zone)) spec.zones.push({ id: zone, label: project ? `${project} (compose)` : netNames[0], kind: project ? "group" : "network" });
    const ip = netNames.map((n) => String(c.networks[n]?.IPAddress ?? "")).find(Boolean);
    const id = safeId(c.name);
    const icon = f.icons === false ? undefined : imageIcon(c.image);
    spec.nodes.push({
      id,
      label: c.name,
      ...(zone ? { zone } : {}),
      kind: "container",
      ...(icon ? { icon } : {}),
      ...(imageShape(c.image) ? { shape: imageShape(c.image) } : {}),
      data: compact({ image: c.image, status: c.state === "running" ? "running" : c.state || c.status, state: c.status, ports: c.ports, ip, networks: netNames.join(", ") }),
    });
    if (project && service) byService.set(`${project}/${service}`, id);
  }
  // compose's depends_on label: "db:service_started:false,cache:service_healthy:true"
  for (const c of containers) {
    const project = c.labels["com.docker.compose.project"];
    const deps = c.labels["com.docker.compose.depends_on"];
    if (!project || !deps) continue;
    for (const d of deps.split(",")) {
      const to = byService.get(`${project}/${d.split(":")[0]}`);
      if (to) spec.edges.push({ from: safeId(c.name), to, kind: "depends on" });
    }
  }
  if (!spec.nodes.length) warnings.push("no containers left after the filters");
  return { spec: uniqueIds(spec), warnings };
}
