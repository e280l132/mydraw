// Kubernetes -> diagram, from `kubectl get deploy,sts,ds,svc,ing,pod -A -o json` (a List). A zone per
// namespace; nodes for workloads (Deployment, StatefulSet, DaemonSet, also bare Pods / CronJobs),
// Services and Ingresses (pods only with `pods: true`, or when no workload owns them); arrows
// ingress -> service (backends) and service -> workload (selector matches the pod template labels).
// Ids are namespace/kind/name, so they stay the same across imports.
import { compact, excluded, labelMatches, safeId, uniqueIds, type InfraFilters, type InfraResult, type InfraSpec } from "./common";

type Loose = Record<string, unknown>;

const WORKLOADS = new Set(["Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job", "ReplicaSet"]);
const ICONS: Record<string, string> = { Deployment: "deploy", StatefulSet: "sts", DaemonSet: "ds", CronJob: "cronjob", Job: "job", Pod: "pod", Service: "svc", Ingress: "ing", ReplicaSet: "rs" };
const SHORT: Record<string, string> = { Deployment: "deploy", StatefulSet: "sts", DaemonSet: "ds", CronJob: "cronjob", Job: "job", Pod: "pod", Service: "svc", Ingress: "ing", ReplicaSet: "rs" };

const meta = (o: Loose) => (o.metadata as Loose) ?? {};
const nsOf = (o: Loose) => String(meta(o).namespace ?? "default");
const nameOf = (o: Loose) => String(meta(o).name ?? "");
const idOf = (o: Loose) => safeId(`${nsOf(o)}/${SHORT[String(o.kind)] ?? String(o.kind).toLowerCase()}/${nameOf(o)}`);

export function isKubernetesJson(data: unknown): boolean {
  const d = data as Loose | null;
  return !!d && typeof d === "object" && (Array.isArray(d.items) && (d.kind === "List" || String(d.apiVersion ?? "") === "v1" || (d.items as Loose[]).some((i) => i && typeof i === "object" && "kind" in i && "metadata" in i)));
}

const selects = (selector: Record<string, string> | undefined, labels: Record<string, string> | undefined) =>
  !!selector && Object.keys(selector).length > 0 && Object.entries(selector).every(([k, v]) => labels?.[k] === v);

function templateLabels(o: Loose): Record<string, string> | undefined {
  const spec = (o.spec as Loose) ?? {};
  if (o.kind === "CronJob") return (((((spec.jobTemplate as Loose)?.spec as Loose)?.template as Loose)?.metadata as Loose)?.labels as Record<string, string>) ?? undefined;
  if (o.kind === "Pod") return meta(o).labels as Record<string, string> | undefined;
  return ((spec.template as Loose)?.metadata as Loose)?.labels as Record<string, string> | undefined;
}

function workloadStatus(o: Loose): string {
  const st = (o.status as Loose) ?? {};
  if (o.kind === "Pod") return String(st.phase ?? "").toLowerCase() === "running" ? "running" : String(st.phase ?? "unknown").toLowerCase();
  const want = Number(o.kind === "DaemonSet" ? st.desiredNumberScheduled : ((o.spec as Loose)?.replicas ?? 1));
  const ready = Number(o.kind === "DaemonSet" ? st.numberReady : (st.readyReplicas ?? 0));
  if (o.kind === "CronJob" || o.kind === "Job") return "ok";
  return ready >= want ? "up" : ready > 0 ? "degraded" : "down";
}

export function kubernetesToSpec(data: unknown, f: InfraFilters = {}): InfraResult {
  if (!isKubernetesJson(data)) throw new Error("Kubernetes data must be `kubectl get ... -o json` output (a List with items)");
  const items = ((data as Loose).items as Loose[]).filter((o) => o && typeof o === "object" && o.kind);
  const wantNs = f.namespace ? new Set(Array.isArray(f.namespace) ? f.namespace : [f.namespace]) : null;
  const keep = items.filter((o) => (!wantNs || wantNs.has(nsOf(o))) && !excluded(nameOf(o), f) && labelMatches(meta(o).labels as Loose, f));
  const spec: InfraSpec = { nodes: [], edges: [], zones: [], direction: "right" };
  const warnings: string[] = [];
  const owned = (o: Loose) => Array.isArray(meta(o).ownerReferences) && (meta(o).ownerReferences as Loose[]).length > 0;
  const workloads = keep.filter((o) => WORKLOADS.has(String(o.kind)) && !(o.kind === "ReplicaSet" && owned(o)) && !(o.kind === "Job" && owned(o)));
  const pods = keep.filter((o) => o.kind === "Pod" && (f.pods || !owned(o)));
  const services = keep.filter((o) => o.kind === "Service" && !(nameOf(o) === "kubernetes" && nsOf(o) === "default"));
  const ingresses = keep.filter((o) => o.kind === "Ingress");
  const add = (o: Loose, data: Record<string, unknown>) => {
    if (f.onlyRunning && (o.kind === "Pod" || WORKLOADS.has(String(o.kind))) && !["up", "running", "ok", "degraded"].includes(workloadStatus(o))) return;
    const ns = nsOf(o);
    if (!spec.zones.some((z) => z.id === `ns:${ns}`)) spec.zones.push({ id: `ns:${safeId(ns)}`, label: ns, kind: "namespace" });
    spec.nodes.push({ id: idOf(o), label: nameOf(o), zone: `ns:${safeId(ns)}`, kind: String(o.kind), ...(f.icons === false ? {} : { icon: `Kubernetes:${ICONS[String(o.kind)] ?? "pod"}` }), data: compact({ kind: o.kind, namespace: ns, ...data }) });
  };
  for (const o of workloads) {
    const containers = (((((o.spec as Loose)?.template as Loose)?.spec as Loose)?.containers as Loose[]) ?? []).map((c) => String(c.image ?? ""));
    add(o, { status: workloadStatus(o), replicas: (o.spec as Loose)?.replicas, image: containers.join(", ") });
  }
  for (const o of pods) add(o, { status: workloadStatus(o), ip: (o.status as Loose)?.podIP, node: (o.spec as Loose)?.nodeName });
  for (const o of services) {
    const sp = (o.spec as Loose) ?? {};
    add(o, { type: sp.type, ip: sp.clusterIP, ports: ((sp.ports as Loose[]) ?? []).map((p) => `${p.port}${p.nodePort ? `:${p.nodePort}` : ""}/${p.protocol ?? "TCP"}`).join(", ") });
    const selector = sp.selector as Record<string, string> | undefined;
    for (const w of [...workloads, ...pods]) if (nsOf(w) === nsOf(o) && selects(selector, templateLabels(w))) spec.edges.push({ from: idOf(o), to: idOf(w) });
  }
  for (const o of ingresses) {
    const sp = (o.spec as Loose) ?? {};
    const hosts = ((sp.rules as Loose[]) ?? []).map((r) => r.host).filter(Boolean);
    add(o, { hosts: hosts.join(", "), class: sp.ingressClassName });
    const backends = new Set<string>();
    const def = ((sp.defaultBackend as Loose)?.service as Loose)?.name;
    if (def) backends.add(String(def));
    for (const r of (sp.rules as Loose[]) ?? []) for (const p of (((r.http as Loose)?.paths as Loose[]) ?? [])) {
      const n = ((p.backend as Loose)?.service as Loose)?.name;
      if (n) backends.add(String(n));
    }
    for (const b of backends) spec.edges.push({ from: idOf(o), to: safeId(`${nsOf(o)}/svc/${b}`) });
  }
  if (!spec.nodes.length) warnings.push("no workloads, services or ingresses left after the filters");
  return { spec: uniqueIds(spec), warnings };
}
