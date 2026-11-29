// Infrastructure import (plan-upgrades item 13): shared types and helpers. Each source parser turns real
// infrastructure (docker-compose, Docker / Portainer containers, Kubernetes, Terraform, Proxmox) into a
// raw diagram spec for normalizeSpec / build_diagram. Node ids are stable infrastructure ids (service
// or container name, namespace/kind/name, resource address, VMID), so a re-import keeps hand edits.

export interface InfraNode {
  id: string;
  label: string;
  zone?: string;
  shape?: string;
  kind?: string;
  icon?: string;
  data?: Record<string, string>;
}
export interface InfraEdge {
  from: string;
  to: string;
  label?: string;
  kind?: string;
}
export interface InfraZone {
  id: string;
  label: string;
  parent?: string;
  kind?: string;
}
export interface InfraSpec {
  nodes: InfraNode[];
  edges: InfraEdge[];
  zones: InfraZone[];
  direction?: "down" | "right";
  /** "grid" (rectangle packing) when the import is mostly separate groups (chooseAlgorithm). */
  algorithm?: "grid";
  title?: string;
}

export interface InfraFilters {
  /** Kubernetes namespace(s). */
  namespace?: string | string[];
  /** A label selector `key=value` (Kubernetes labels, Docker labels). */
  label?: string;
  /** Only running containers / VMs / pods. */
  onlyRunning?: boolean;
  /** Leave out names matching this (substring, case-insensitive), e.g. "sidecar". */
  exclude?: string;
  /** Kubernetes: also show pods (default: workloads, services and ingresses only). */
  pods?: boolean;
  /** Add icons (stencil queries); default true. Missing packs fall back to shapes. */
  icons?: boolean;
}

export interface InfraResult {
  spec: InfraSpec;
  warnings: string[];
}

/** An id safe for a diagram (letters, digits, - _ . / :). */
export const safeId = (s: string): string => s.replace(/[^\w.\-/:]+/g, "-").replace(/^-+|-+$/g, "") || "x";

export function uniqueIds(spec: InfraSpec): InfraSpec {
  const seen = new Set<string>();
  const zoneIds = new Set(spec.zones.map((z) => z.id));
  const nodes = spec.nodes.filter((n) => {
    if (seen.has(n.id) || zoneIds.has(n.id)) return false;
    seen.add(n.id);
    return true;
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edgeKeys = new Set<string>();
  const edges = spec.edges.filter((e) => {
    const k = `${e.from}->${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to || edgeKeys.has(k)) return false;
    edgeKeys.add(k);
    return true;
  });
  // Zones without members (or member zones) are dropped.
  const used = new Set(nodes.map((n) => n.zone).filter(Boolean) as string[]);
  let zones = spec.zones;
  for (let changed = true; changed; ) {
    changed = false;
    for (const z of zones) if (used.has(z.id) && z.parent && !used.has(z.parent)) {
      used.add(z.parent);
      changed = true;
    }
  }
  zones = zones.filter((z) => used.has(z.id));
  const zSeen = new Set<string>();
  zones = zones.filter((z) => !zSeen.has(z.id) && zSeen.add(z.id));
  return { ...spec, nodes, edges, zones };
}

export const excluded = (name: string, f: InfraFilters): boolean => !!f.exclude && name.toLowerCase().includes(f.exclude.toLowerCase());

/** `key=value` label filter on a labels record. */
export function labelMatches(labels: Record<string, unknown> | null | undefined, f: InfraFilters): boolean {
  if (!f.label) return true;
  const [k, v] = f.label.split("=").map((x) => x.trim());
  const have = labels?.[k];
  return v === undefined ? have !== undefined : String(have ?? "") === v;
}

/** The stencil query for a container image (Dashboard Icons has most self-hosted apps). */
export function imageIcon(image: string | undefined): string | undefined {
  if (!image) return undefined;
  const base = image.split("@")[0].split(":")[0].split("/").pop() ?? "";
  return base ? `Dashboard Icons:${base}` : undefined;
}

const DATA_IMAGES = /postgres|mysql|mariadb|mongo|redis|valkey|memcached|elasticsearch|opensearch|influx|clickhouse|cassandra|couchdb|minio|etcd|sqlite/i;
const QUEUE_IMAGES = /rabbitmq|kafka|nats|mosquitto|activemq|zookeeper/i;

/** A drawn shape for a container image without an icon. */
export const imageShape = (image: string | undefined): string | undefined => (image && DATA_IMAGES.test(image) ? "cylinder" : image && QUEUE_IMAGES.test(image) ? "queue" : undefined);

export function str(v: unknown): string {
  return v === undefined || v === null ? "" : typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
}

/** Drop empty values. */
export const compact = (o: Record<string, unknown>): Record<string, string> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, str(v)]).filter(([, v]) => v !== ""));
