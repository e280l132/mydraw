// Infrastructure import (plan-upgrades item 13): pick the parser for a source, and merge a re-import with
// the diagram built last time. Pure; main fetches the data (app/src/infraSources.ts) and builds the
// result with build_diagram (replace + keepPositions on a re-import).
import { parse as parseYaml } from "yaml";
import { composeToSpec } from "./compose";
import { dockerToSpec, isDockerJson } from "./docker";
import { isKubernetesJson, kubernetesToSpec } from "./kubernetes";
import { isTerraformJson, terraformToSpec } from "./terraform";
import { isProxmoxJson, proxmoxToSpec } from "./proxmox";
import type { InfraFilters, InfraResult, InfraSpec } from "./common";

export type { InfraFilters, InfraResult, InfraSpec } from "./common";

export const INFRA_SOURCES = ["auto", "compose", "docker", "portainer", "kubernetes", "terraform", "proxmox"] as const;
export type InfraSource = (typeof INFRA_SOURCES)[number];

/** Which parser fits this text (JSON or YAML). */
export function detectSource(text: string): Exclude<InfraSource, "auto" | "portainer"> | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    try {
      data = parseYaml(text);
    } catch {
      return null;
    }
    return data && typeof data === "object" && "services" in (data as object) ? "compose" : isKubernetesJson(data) ? "kubernetes" : null;
  }
  if (isTerraformJson(data)) return "terraform";
  if (isKubernetesJson(data)) return "kubernetes";
  if (isProxmoxJson(data)) return "proxmox";
  if (isDockerJson(data)) return "docker";
  return null;
}

/** Text of a source -> raw diagram spec. `extra.networks` = Proxmox guest bridges. */
export function infraToSpec(source: InfraSource, text: string, filters: InfraFilters = {}, extra: { networks?: Record<string, string[]> } = {}): InfraResult & { source: string } {
  const kind = source === "auto" ? detectSource(text) : source === "portainer" ? "docker" : source;
  if (!kind) throw new Error("could not tell what this is: give source compose, docker, kubernetes, terraform or proxmox");
  const json = () => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return parseYaml(text) as unknown; // kubectl -o yaml
    }
  };
  const r0 =
    kind === "compose" ? composeToSpec(text, filters) : kind === "docker" ? dockerToSpec(json(), filters) : kind === "kubernetes" ? kubernetesToSpec(json(), filters) : kind === "terraform" ? terraformToSpec(json(), filters) : proxmoxToSpec(json(), filters, extra.networks);
  const r = { ...r0, spec: chooseAlgorithm(r0.spec) };
  return { ...r, source: kind };
}

/**
 * Many top-level zones with few arrows between them (a Docker host with 20 compose projects, a
 * cluster with many namespaces) laid out by the layered algorithm end up in one very long row; packed
 * as rectangles they make a readable block. Connected imports keep the layered flow.
 */
export function chooseAlgorithm(spec: InfraSpec): InfraSpec {
  const top = spec.zones.filter((z) => !z.parent).length;
  const crossing = spec.edges.filter((e) => {
    const za = spec.nodes.find((n) => n.id === e.from)?.zone;
    const zb = spec.nodes.find((n) => n.id === e.to)?.zone;
    return za !== zb;
  }).length;
  return top >= 6 && crossing <= top / 3 ? { ...spec, algorithm: "grid" } : spec;
}

export const REMOVED_KEY = "infraRemoved";

/**
 * A re-import against the spec built last time: nodes that are gone stay, greyed out with a "removed"
 * badge (until `dropRemoved`), so nothing disappears without the user seeing it. Arrows between kept
 * nodes stay too. Returns the merged raw spec and the ids that were removed.
 */
export function mergeReimport(next: InfraSpec, previous: { nodes?: { id: string; label?: string; zone?: string; data?: Record<string, unknown> }[]; edges?: { from: string; to: string }[]; zones?: { id: string; label?: string; parent?: string; kind?: string }[] } | null, dropRemoved = false): { spec: InfraSpec & { nodes: (InfraSpec["nodes"][number] & { emphasis?: string; badges?: unknown[] })[] }; removed: string[]; added: string[] } {
  if (!previous?.nodes) return { spec: next, removed: [], added: next.nodes.map((n) => n.id) };
  const nextIds = new Set(next.nodes.map((n) => n.id));
  const prevIds = new Set(previous.nodes.map((n) => n.id));
  const removed = previous.nodes.filter((n) => !nextIds.has(n.id)).map((n) => n.id);
  const added = next.nodes.filter((n) => !prevIds.has(n.id)).map((n) => n.id);
  if (dropRemoved || !removed.length) return { spec: next, removed: dropRemoved ? removed : [], added };
  const zoneIds = new Set(next.zones.map((z) => z.id));
  const zones = [...next.zones];
  const ghosts = previous.nodes
    .filter((n) => !nextIds.has(n.id))
    .map((n) => {
      if (n.zone && !zoneIds.has(n.zone)) {
        const z = previous.zones?.find((x) => x.id === n.zone);
        if (z) {
          zones.push({ id: z.id, label: z.label ?? z.id, ...(z.parent && zoneIds.has(z.parent) ? { parent: z.parent } : {}), ...(z.kind ? { kind: z.kind } : {}) });
          zoneIds.add(z.id);
        }
      }
      const data = Object.fromEntries(Object.entries(n.data ?? {}).map(([k, v]) => [k, String(v)]));
      return { id: n.id, label: n.label ?? n.id, ...(n.zone && zoneIds.has(n.zone) ? { zone: n.zone } : {}), emphasis: "muted", data: { ...data, [REMOVED_KEY]: "yes" }, badges: [{ kind: "text", value: "removed", color: "#e03131", position: "top" }] };
    });
  const all = new Set([...nextIds, ...ghosts.map((g) => g.id)]);
  const edgeKey = new Set(next.edges.map((e) => `${e.from}->${e.to}`));
  const keptEdges = (previous.edges ?? []).filter((e) => all.has(e.from) && all.has(e.to) && (removed.includes(e.from) || removed.includes(e.to)) && !edgeKey.has(`${e.from}->${e.to}`));
  return { spec: { ...next, zones, nodes: [...next.nodes, ...ghosts], edges: [...next.edges, ...keptEdges] }, removed, added };
}
