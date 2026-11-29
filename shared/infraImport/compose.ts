// docker-compose.yml -> diagram: a node per service, a zone per network (a service on several networks
// sits in its first; the full list is a property), arrows for depends_on and links, image / ports /
// volumes as properties.
import { parse as parseYaml } from "yaml";
import { compact, excluded, imageIcon, imageShape, safeId, uniqueIds, type InfraFilters, type InfraResult, type InfraSpec } from "./common";

type Loose = Record<string, unknown>;

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v && typeof v === "object" ? Object.keys(v) : typeof v === "string" ? [v] : []);

export function composeToSpec(text: string, f: InfraFilters = {}): InfraResult {
  const doc = parseYaml(text) as Loose | null;
  if (!doc || typeof doc !== "object" || !doc.services || typeof doc.services !== "object") throw new Error("not a docker-compose file: no services");
  const services = doc.services as Record<string, Loose>;
  const warnings: string[] = [];
  const spec: InfraSpec = { nodes: [], edges: [], zones: [], direction: "down" };
  const nets = new Set<string>();
  for (const [name, s] of Object.entries(services)) {
    if (!s || typeof s !== "object" || excluded(name, f)) continue;
    const networks = listOf(s.networks);
    const net = networks[0] ?? (s.network_mode ? null : "default");
    if (net) nets.add(net);
    const image = typeof s.image === "string" ? s.image : s.build ? `build: ${typeof s.build === "string" ? s.build : str((s.build as Loose).context)}` : undefined;
    const ports = Array.isArray(s.ports) ? s.ports.map((p) => (typeof p === "object" && p ? `${str((p as Loose).published)}:${str((p as Loose).target)}` : String(p))).join(", ") : "";
    const icon = f.icons === false ? undefined : imageIcon(typeof s.image === "string" ? s.image : name);
    spec.nodes.push({
      id: safeId(name),
      label: typeof s.container_name === "string" ? s.container_name : name,
      ...(net ? { zone: `net:${safeId(net)}` } : {}),
      kind: "container",
      ...(icon ? { icon } : {}),
      ...(imageShape(image) ? { shape: imageShape(image) } : {}),
      data: compact({ image, ports, networks: networks.join(", "), volumes: listOf(s.volumes).join(", "), restart: s.restart, hostname: s.hostname }),
    });
    for (const d of [...listOf(s.depends_on), ...listOf(s.links).map((l) => l.split(":")[0])]) spec.edges.push({ from: safeId(name), to: safeId(d), kind: "depends on" });
  }
  for (const n of nets) spec.zones.push({ id: `net:${safeId(n)}`, label: n === "default" ? "default network" : n, kind: "network" });
  if (!spec.nodes.length) warnings.push("no services left after the filters");
  return { spec: uniqueIds(spec), warnings };
}

function str(v: unknown): string {
  return v === undefined || v === null ? "" : String(v);
}
