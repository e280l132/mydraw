// Terraform -> diagram, from `terraform show -json` (values.root_module, child modules too) or a raw
// state file (version 4: resources[].instances[]). Zones for VPCs / VNets / networks and subnets
// (membership through vpc_id / subnet_id attributes matching their id); nodes for the other managed
// resources (data sources and plumbing like routes, policies and attachments left out); arrows from
// depends_on. Ids are resource addresses.
import { compact, excluded, safeId, uniqueIds, type InfraFilters, type InfraResult, type InfraSpec } from "./common";

type Loose = Record<string, unknown>;

interface Res {
  address: string;
  type: string;
  name: string;
  values: Loose;
  dependsOn: string[];
}

const ZONE_TYPES: Record<string, string> = { aws_vpc: "vpc", azurerm_virtual_network: "vpc", google_compute_network: "vpc", aws_subnet: "subnet", azurerm_subnet: "subnet", google_compute_subnetwork: "subnet" };
// Plumbing that would only clutter the picture.
const SKIP = /(_route|_route_table|_association|_attachment|_policy|_policy_document|_role_policy|_rule|_iam_|_key_pair|_eip_association|random_|null_resource|_record|_parameter|_version|_lifecycle|_tag|_acl)/;
const ICONS: [RegExp, string][] = [
  [/aws_instance|aws_launch/, "AWS:EC2"],
  [/aws_db_instance|aws_rds/, "AWS:RDS"],
  [/aws_s3_bucket/, "AWS:Simple Storage Service"],
  [/aws_lambda/, "AWS:Lambda"],
  [/aws_lb|aws_alb|aws_elb/, "AWS:Elastic Load Balancing"],
  [/aws_ecs/, "AWS:Elastic Container Service"],
  [/aws_eks/, "AWS:Elastic Kubernetes Service"],
  [/aws_dynamodb/, "AWS:DynamoDB"],
  [/aws_sqs/, "AWS:Simple Queue Service"],
  [/aws_sns/, "AWS:Simple Notification Service"],
  [/aws_cloudfront/, "AWS:CloudFront"],
  [/aws_elasticache/, "AWS:ElastiCache"],
  [/aws_nat_gateway/, "AWS:NAT Gateway"],
  [/aws_internet_gateway/, "AWS:Internet Gateway"],
];

function collect(mod: Loose | undefined, out: Res[]) {
  if (!mod) return;
  for (const r of (mod.resources as Loose[]) ?? []) {
    if (r.mode && r.mode !== "managed") continue;
    out.push({ address: String(r.address), type: String(r.type), name: String(r.name), values: (r.values as Loose) ?? {}, dependsOn: ((r.depends_on as string[]) ?? []).map(String) });
  }
  for (const c of (mod.child_modules as Loose[]) ?? []) collect(c, out);
}

function fromState(state: Loose): Res[] {
  const out: Res[] = [];
  for (const r of (state.resources as Loose[]) ?? []) {
    if (r.mode !== "managed") continue;
    const insts = (r.instances as Loose[]) ?? [];
    insts.forEach((i, n) => {
      const base = `${r.module ? `${r.module}.` : ""}${r.type}.${r.name}`;
      const key = i.index_key === undefined ? (insts.length > 1 ? `[${n}]` : "") : typeof i.index_key === "number" ? `[${i.index_key}]` : `["${i.index_key}"]`;
      out.push({ address: base + key, type: String(r.type), name: String(r.name), values: (i.attributes as Loose) ?? {}, dependsOn: ((i.dependencies as string[]) ?? []).map(String) });
    });
  }
  return out;
}

export function isTerraformJson(data: unknown): boolean {
  const d = data as Loose | null;
  return !!d && typeof d === "object" && ("terraform_version" in d || "format_version" in d) && ("values" in d || "resources" in d);
}

export function terraformToSpec(data: unknown, f: InfraFilters = {}): InfraResult {
  if (!isTerraformJson(data)) throw new Error("Terraform data must be `terraform show -json` output or a state file");
  const d = data as Loose;
  const res: Res[] = [];
  if (d.values) collect((d.values as Loose).root_module as Loose, res);
  else res.push(...fromState(d));
  const spec: InfraSpec = { nodes: [], edges: [], zones: [], direction: "down" };
  const warnings: string[] = [];
  const zoneByCloudId = new Map<string, string>();
  for (const r of res) {
    const kind = ZONE_TYPES[r.type];
    if (!kind) continue;
    const id = safeId(r.address);
    zoneByCloudId.set(String(r.values.id ?? r.address), id);
    const tags = (r.values.tags as Loose) ?? {};
    const zk = kind === "subnet" ? (r.values.map_public_ip_on_launch ? "subnet-public" : "subnet-private") : kind;
    spec.zones.push({ id, label: String(tags.Name ?? r.values.name ?? r.name) + (r.values.cidr_block ? ` ${r.values.cidr_block}` : ""), kind: zk });
  }
  for (const r of res) {
    if (ZONE_TYPES[r.type] !== "subnet") continue;
    const parent = zoneByCloudId.get(String(r.values.vpc_id ?? r.values.virtual_network_name ?? r.values.network ?? ""));
    const z = spec.zones.find((x) => x.id === safeId(r.address));
    if (z && parent) z.parent = parent;
  }
  const byAddress = new Set<string>();
  for (const r of res) {
    if (ZONE_TYPES[r.type] || SKIP.test(r.type) || excluded(r.address, f)) continue;
    const v = r.values;
    const subnet = v.subnet_id ?? (Array.isArray(v.subnets) ? v.subnets[0] : undefined) ?? (Array.isArray(v.subnet_ids) ? v.subnet_ids[0] : undefined);
    const zone = zoneByCloudId.get(String(subnet ?? "")) ?? zoneByCloudId.get(String(v.vpc_id ?? ""));
    const tags = (v.tags as Loose) ?? {};
    const icon = f.icons === false ? undefined : ICONS.find(([re]) => re.test(r.type))?.[1];
    const id = safeId(r.address);
    byAddress.add(r.address.replace(/\[.*\]$/, ""));
    spec.nodes.push({
      id,
      label: String(tags.Name ?? v.name ?? v.identifier ?? v.bucket ?? r.name),
      ...(zone ? { zone } : {}),
      kind: r.type,
      ...(icon ? { icon } : {}),
      ...(/db_instance|rds|dynamodb|elasticache|s3_bucket|sql/.test(r.type) ? { shape: "cylinder" } : /sqs|sns|queue|topic/.test(r.type) ? { shape: "queue" } : {}),
      data: compact({ type: r.type, address: r.address, ip: v.private_ip ?? v.private_ip_address, publicIp: v.public_ip, instanceType: v.instance_type ?? v.instance_class, engine: v.engine, arn: v.arn }),
    });
  }
  const nodeIds = new Map(spec.nodes.map((n) => [n.data?.address?.replace(/\[.*\]$/, "") ?? n.id, n.id]));
  for (const r of res) {
    const from = nodeIds.get(r.address.replace(/\[.*\]$/, ""));
    if (!from) continue;
    for (const dep of r.dependsOn) {
      const to = nodeIds.get(dep.replace(/\[.*\]$/, ""));
      if (to) spec.edges.push({ from, to, kind: "depends on" });
    }
  }
  if (!spec.nodes.length && !spec.zones.length) warnings.push("no resources found");
  return { spec: uniqueIds(spec), warnings };
}
