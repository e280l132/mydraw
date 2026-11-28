// Downloads official icon packs into the stencil library. Plain Node (no Electron imports) so it can
// also run from scripts/fetch-packs.mjs. Downloads are untrusted: each is unpacked into its own empty
// temp folder, only .svg files are copied out, and nothing from them is executed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  DRAWIO_LICENSE,
  DRAWIO_LICENSE_URL,
  DRAWIO_PACKS,
  DRAWIO_TAG,
  STENCILS_PATH,
  drawioCollection,
  isNearBlackOnly,
  planDrawioPack,
  rawUrl,
  sidebarPath,
  type DrawioPackDef,
} from "../../shared/drawioPacks";
import { renderDrawioShape } from "../../shared/drawioShapes";
import { extractSidebarEntries, type SidebarEntry } from "../../shared/drawioSidebar";
import { StencilRegistry, base64ToBytes, decodeStencilSet, extractStencilEntries } from "../../shared/drawioStencils";
import type { CollectionMeta } from "../../shared/library";
import { recolorSvg } from "../../shared/recolor";
import { safeSegment } from "../../shared/library";
import {
  MONO_ICON_COLOR,
  classifyInfraIcon,
  dashboardGroup,
  deviconTitle,
  keepDashboardIcon,
  keepDevicon,
  type DashboardMeta,
} from "../../shared/iconSelect";

export interface PackInfo {
  id: string;
  collection: string;
  title: string;
  description: string;
  approxMB: number;
  license: string;
  licenseUrl: string;
  /** Where the icons come from: official vendor/icon-set packages, or draw.io's shape libraries. */
  source?: "drawio";
}

const OFFICIAL_PACKS: PackInfo[] = [
  {
    id: "aws",
    collection: "AWS",
    title: "AWS Architecture Icons",
    description: "Services, resources, groups and categories (official AWS package)",
    approxMB: 14,
    license: "AWS Architecture Icons terms: free to use in architecture diagrams",
    licenseUrl: "https://aws.amazon.com/architecture/icons/",
  },
  {
    id: "azure",
    collection: "Azure",
    title: "Azure Architecture Icons",
    description: "Azure service icons (official Microsoft package)",
    approxMB: 1,
    license: "Microsoft Azure icon terms: use in architecture diagrams",
    licenseUrl: "https://learn.microsoft.com/en-us/azure/architecture/icons/",
  },
  {
    id: "gcp",
    collection: "Google Cloud",
    title: "Google Cloud Icons",
    description: "Product, category and legacy service icons (official Google package)",
    approxMB: 4,
    license: "Google Cloud icon terms",
    licenseUrl: "https://cloud.google.com/icons",
  },
  {
    id: "k8s",
    collection: "Kubernetes",
    title: "Kubernetes Icons",
    description: "Resources, control plane and infrastructure (kubernetes/community)",
    approxMB: 1,
    license: "Apache-2.0 / CC BY 4.0 (kubernetes/community)",
    licenseUrl: "https://github.com/kubernetes/community/tree/main/icons",
  },
  {
    id: "network",
    collection: "Network",
    title: "Network Devices",
    description: "Routers, switches, firewalls, load balancers, VPN, Wi-Fi… (IBM Carbon icons)",
    approxMB: 2,
    license: "Apache-2.0 (IBM Carbon)",
    licenseUrl: "https://github.com/carbon-design-system/carbon",
  },
  {
    id: "logos",
    collection: "Logos",
    title: "Product Logos",
    description: "2,300 vendor and product logos (Docker, Cloudflare, Grafana, Postgres…)",
    approxMB: 4,
    license: "CC0-1.0 (Iconify logos by Gil Barbara)",
    licenseUrl: "https://github.com/gilbarbara/logos",
  },
  {
    id: "dashboard",
    collection: "Dashboard Icons",
    title: "Dashboard Icons (self-hosted apps)",
    description: "Proxmox, Portainer, Pi-hole, Plex, Home Assistant, Grafana and ~2,800 more app icons (homarr-labs)",
    approxMB: 20,
    license: "Apache-2.0 (homarr-labs/dashboard-icons); logos are trademarks of their owners",
    licenseUrl: "https://github.com/homarr-labs/dashboard-icons",
  },
  {
    id: "mdi",
    collection: "Material Design Icons",
    title: "Material Design Icons (infrastructure)",
    description: "Servers, storage, network, security, devices and cloud, picked from ~7,000 icons",
    approxMB: 1,
    license: "Apache-2.0 (Pictogrammers Material Design Icons)",
    licenseUrl: "https://github.com/Templarian/MaterialDesign",
  },
  {
    id: "tabler",
    collection: "Tabler Icons",
    title: "Tabler Icons (infrastructure)",
    description: "Clean line icons for servers, network, security and devices",
    approxMB: 1,
    license: "MIT (Tabler Icons)",
    licenseUrl: "https://github.com/tabler/tabler-icons",
  },
  {
    id: "lucide",
    collection: "Lucide",
    title: "Lucide (infrastructure)",
    description: "Light line icons for servers, network, security and devices",
    approxMB: 1,
    license: "ISC (Lucide)",
    licenseUrl: "https://github.com/lucide-icons/lucide",
  },
  {
    id: "devicon",
    collection: "Devicon",
    title: "Devicon (dev tools)",
    description: "Colored logos for languages, databases, operating systems and dev tools",
    approxMB: 4,
    license: "MIT (Devicon)",
    licenseUrl: "https://github.com/devicons/devicon",
  },
  {
    id: "simple",
    collection: "Simple Icons",
    title: "Simple Icons (brand marks)",
    description: "~3,000 single-color brand logos",
    approxMB: 4,
    license: "CC0-1.0 (Simple Icons)",
    licenseUrl: "https://github.com/simple-icons/simple-icons",
  },
];

/** draw.io's shape libraries (shared/drawioPacks.ts), one pack each, collection "draw.io <title>". */
export const PACKS: PackInfo[] = [
  ...OFFICIAL_PACKS,
  ...DRAWIO_PACKS.map(
    (p): PackInfo => ({
      id: p.id,
      collection: drawioCollection(p),
      title: drawioCollection(p),
      description: p.description,
      approxMB: p.approxMB,
      license: DRAWIO_LICENSE,
      licenseUrl: DRAWIO_LICENSE_URL,
      source: "drawio",
    }),
  ),
];

export type Progress = (msg: string) => void;

const UA = { "User-Agent": "mydraw-stencil-downloader" };

// Plain Node by default (scripts/fetch-packs.mjs runs without Electron). The app swaps in Chromium's
// network stack (netFetch.ts proxyFetch) so downloads use the system proxy.
let doFetch: typeof fetch = (input, init) => fetch(input, init);
export function setPackFetch(f: typeof fetch): void {
  doFetch = f;
}

async function download(url: string, dest: string): Promise<void> {
  const res = await doFetch(url, { headers: UA, redirect: "follow" });
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function fetchText(url: string): Promise<string> {
  const res = await doFetch(url, { headers: UA, redirect: "follow" });
  if (!res.ok) throw new Error(`request failed (${res.status}): ${url}`);
  return res.text();
}

async function fetchJson<T>(url: string): Promise<T> {
  return JSON.parse(await fetchText(url)) as T;
}

/** Find the current zip link on a vendor page (they change every release). */
async function findZip(page: string, pattern: RegExp, fallback?: string): Promise<string> {
  try {
    const m = (await fetchText(page)).match(pattern);
    if (m) return m[0].startsWith("//") ? `https:${m[0]}` : m[0];
  } catch {
    // fall through to fallback
  }
  if (fallback) return fallback;
  throw new Error(`could not find the download link on ${page}`);
}

function unzip(zip: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  // -qq quiet, -o overwrite; unzip refuses entries that escape dest ("../").
  execFileSync("unzip", ["-qq", "-o", zip, "-d", dest], { stdio: "ignore" });
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__MACOSX" || e.name.startsWith("._")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const words = (s: string) => s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
const titleCase = (s: string) => words(s).replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** Collects files for one pack, then writes them into place. */
class PackWriter {
  private meta: CollectionMeta;
  private count = 0;
  constructor(
    private dir: string,
    pack: PackInfo,
  ) {
    this.meta = {
      managedBy: "mydraw-packs",
      pack: pack.id,
      source: pack.licenseUrl,
      license: pack.license,
      licenseUrl: pack.licenseUrl,
      items: {},
    };
  }

  add(groups: string[], name: string, svg: Buffer | string, tags: string[] = []): void {
    const segs = groups.map(safeSegment);
    const folder = path.join(this.dir, ...segs);
    fs.mkdirSync(folder, { recursive: true });
    let base = safeSegment(name);
    let file = path.join(folder, `${base}.svg`);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(folder, `${base} ${n}.svg`);
    fs.writeFileSync(file, svg);
    if (tags.length) {
      const rel = [...segs, path.basename(file)].join("/");
      this.meta.items![rel] = { tags };
    }
    this.count++;
  }

  finish(): number {
    fs.writeFileSync(path.join(this.dir, "collection.json"), JSON.stringify(this.meta, null, 2));
    return this.count;
  }
}

// ---------- individual packs ----------

/** Short names people search for, keyed by the AWS icon name. */
const AWS_ALIASES: Record<string, string[]> = {
  "Amazon Simple Storage Service": ["s3", "bucket", "object storage"],
  "Amazon Simple Queue Service": ["sqs", "queue"],
  "Amazon Simple Notification Service": ["sns", "notification", "pubsub"],
  "Elastic Load Balancing": ["elb", "alb", "nlb", "lb", "load balancer"],
  "Amazon Virtual Private Cloud": ["vpc", "network"],
  "Amazon Elastic Kubernetes Service": ["eks", "kubernetes", "k8s"],
  "Amazon Elastic Container Service": ["ecs", "containers"],
  "Amazon Elastic Container Registry": ["ecr", "registry"],
  "Amazon Elastic Block Store": ["ebs", "volume", "disk"],
  "Amazon Elastic File System": ["efs", "nfs"],
  "AWS Identity and Access Management": ["iam"],
  "Amazon CloudFront": ["cdn"],
  "Amazon Route 53": ["dns", "route53"],
  "AWS Key Management Service": ["kms", "keys"],
  "AWS WAF": ["waf", "firewall"],
  "AWS Network Firewall": ["firewall"],
  "Amazon DynamoDB": ["dynamo", "nosql"],
  "Amazon ElastiCache": ["redis", "memcached", "cache"],
  "AWS Direct Connect": ["dx", "interconnect"],
  "AWS Transit Gateway": ["tgw"],
  "AWS Site-to-Site VPN": ["vpn"],
  "AWS Client VPN": ["vpn"],
  "Amazon API Gateway": ["api", "apigw"],
  "AWS Certificate Manager": ["acm", "tls", "ssl"],
  "AWS Secrets Manager": ["secrets"],
  "Amazon CloudWatch": ["monitoring", "logs", "metrics"],
};

async function buildAws(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  const url = await findZip(
    "https://aws.amazon.com/architecture/icons/",
    /https:\/\/[^"'\s<>]+\/Icon-package_[^"'\s<>]+\.zip/,
  );
  log("Downloading AWS icons…");
  await download(url, path.join(tmp, "aws.zip"));
  unzip(path.join(tmp, "aws.zip"), path.join(tmp, "aws"));
  const clean = (base: string) =>
    words(
      base
        .replace(/^(Arch-Category|Arch|Res)_/, "")
        .replace(/_(16|32|48|64)(_(Light|Dark))?$/, "")
        .replace(/_/g, " - "),
    ).replace(/ - /g, " ");
  for (const f of walk(path.join(tmp, "aws"))) {
    if (!f.endsWith(".svg") || /_Dark\.svg$/.test(f)) continue;
    const rel = path.relative(path.join(tmp, "aws"), f).split(path.sep);
    const top = rel[0] ?? "";
    const base = path.basename(f, ".svg");
    if (top.startsWith("Architecture-Service-Icons")) {
      // Architecture-Service-Icons_x/Arch_<Category>/64/Arch_<Name>_64.svg
      if (rel[2] !== "64") continue;
      const category = words(rel[1].replace(/^Arch_/, ""));
      const name = clean(base);
      w.add(["Services", category], name, fs.readFileSync(f), ["service", "aws", ...(AWS_ALIASES[name] ?? [])]);
    } else if (top.startsWith("Resource-Icons")) {
      const category = words((rel[1] ?? "").replace(/^Res_/, ""));
      w.add(["Resources", category], clean(base), fs.readFileSync(f), ["resource", "aws"]);
    } else if (top.startsWith("Architecture-Group-Icons")) {
      w.add(["Groups"], clean(base), fs.readFileSync(f), ["group", "aws"]);
    } else if (top.startsWith("Category-Icons")) {
      if (!/_64$/.test(base)) continue;
      w.add(["Categories"], clean(base), fs.readFileSync(f), ["category", "aws"]);
    }
  }
}

async function buildAzure(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  const url = await findZip(
    "https://learn.microsoft.com/en-us/azure/architecture/icons/",
    /https:\/\/arch-center\.azureedge\.net\/icons\/[^"'\s<>]+\.zip/,
    "https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V25.zip",
  );
  log("Downloading Azure icons…");
  await download(url, path.join(tmp, "azure.zip"));
  unzip(path.join(tmp, "azure.zip"), path.join(tmp, "azure"));
  for (const f of walk(path.join(tmp, "azure"))) {
    if (!f.endsWith(".svg")) continue;
    const category = titleCase(path.basename(path.dirname(f)));
    const name = words(path.basename(f, ".svg").replace(/^\d+-icon-service-/, ""));
    w.add([category], name, fs.readFileSync(f), ["azure"]);
  }
}

async function buildGcp(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  const page = "https://cloud.google.com/icons";
  const sources: Array<[string, string, string]> = [
    ["Products", "core-products-icons.zip", "https://services.google.com/fh/files/misc/core-products-icons.zip"],
    ["Categories", "category-icons.zip", "https://services.google.com/fh/files/misc/category-icons.zip"],
    ["Services", "google-cloud-legacy-icons.zip", "https://services.google.com/fh/files/misc/google-cloud-legacy-icons.zip"],
  ];
  let html = "";
  try {
    html = await fetchText(page);
  } catch {
    // use fallbacks
  }
  for (const [group, file, fallback] of sources) {
    const m = html.match(new RegExp(`https://[^"'\\s<>]+/${file.replace(/\./g, "\\.")}`));
    log(`Downloading Google Cloud ${group.toLowerCase()} icons…`);
    const zip = path.join(tmp, file);
    await download(m?.[0] ?? fallback, zip);
    const dest = path.join(tmp, path.basename(file, ".zip"));
    unzip(zip, dest);
    for (const f of walk(dest)) {
      if (!f.endsWith(".svg")) continue;
      // Products/Categories: "<Name>/SVG/<file>.svg"; legacy: "<snake_name>/<snake_name>.svg"
      const parent = path.basename(path.dirname(f));
      const nameDir = parent.toUpperCase() === "SVG" ? path.basename(path.dirname(path.dirname(f))) : parent;
      w.add([group], titleCase(nameDir.replace(/ _ /g, " & ")), fs.readFileSync(f), ["gcp", "google cloud"]);
    }
  }
}

const K8S_NAMES: Record<string, string> = {
  "c-role": "ClusterRole", cm: "ConfigMap", crb: "ClusterRoleBinding", crd: "CustomResourceDefinition",
  cronjob: "CronJob", deploy: "Deployment", ds: "DaemonSet", ep: "Endpoints", group: "Group",
  hpa: "HorizontalPodAutoscaler", ing: "Ingress", job: "Job", limits: "LimitRange", netpol: "NetworkPolicy",
  ns: "Namespace", pod: "Pod", psp: "PodSecurityPolicy", pv: "PersistentVolume", pvc: "PersistentVolumeClaim",
  quota: "ResourceQuota", rb: "RoleBinding", role: "Role", rs: "ReplicaSet", sa: "ServiceAccount",
  sc: "StorageClass", secret: "Secret", sts: "StatefulSet", svc: "Service", user: "User", vol: "Volume",
  vpa: "VerticalPodAutoscaler", api: "API Server", "c-c-m": "Cloud Controller Manager",
  "c-m": "Controller Manager", "k-proxy": "Kube Proxy", kubelet: "Kubelet", sched: "Scheduler",
  ca: "Certificate Authority", "control-plane": "Control Plane", etcd: "etcd", node: "Node",
};

async function buildK8s(w: PackWriter, _tmp: string, log: Progress): Promise<void> {
  log("Downloading Kubernetes icons…");
  const repo = await fetchJson<{ default_branch: string }>("https://api.github.com/repos/kubernetes/community");
  const branch = repo.default_branch || "main";
  const tree = await fetchJson<{ tree: Array<{ path: string }> }>(
    `https://api.github.com/repos/kubernetes/community/git/trees/${branch}?recursive=1`,
  );
  const files = tree.tree.map((t) => t.path).filter((p) => /^icons\/svg\/[^/]+\/unlabeled\/[^/]+\.svg$/.test(p));
  const groupNames: Record<string, string> = {
    resources: "Resources",
    control_plane_components: "Control Plane",
    infrastructure_components: "Infrastructure",
  };
  for (const p of files) {
    const [, , group, , file] = p.split("/");
    const abbr = path.basename(file, ".svg");
    const svg = await fetchText(`https://raw.githubusercontent.com/kubernetes/community/${branch}/${p}`);
    w.add([groupNames[group] ?? titleCase(group)], K8S_NAMES[abbr] ?? titleCase(abbr), svg, ["kubernetes", "k8s", abbr]);
  }
}

interface IconifySet {
  width?: number;
  height?: number;
  icons: Record<string, { body: string; width?: number; height?: number }>;
}

async function fetchIconify(name: string, tmp: string): Promise<IconifySet> {
  const meta = await fetchJson<{ "dist-tags": { latest: string }; versions: Record<string, { dist: { tarball: string } }> }>(
    `https://registry.npmjs.org/@iconify-json/${name}`,
  );
  const tarball = meta.versions[meta["dist-tags"].latest].dist.tarball;
  const tgz = path.join(tmp, `${name}.tgz`);
  await download(tarball, tgz);
  const dest = path.join(tmp, name);
  fs.mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", tgz, "-C", dest, "package/icons.json"], { stdio: "ignore" });
  return JSON.parse(fs.readFileSync(path.join(dest, "package", "icons.json"), "utf8")) as IconifySet;
}

function iconifySvg(set: IconifySet, name: string, color?: string): string | null {
  const icon = set.icons[name];
  if (!icon) return null;
  const w = icon.width ?? set.width ?? 16;
  const h = icon.height ?? set.height ?? 16;
  const style = color ? ` style="color:${color}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w * 2}" height="${h * 2}"${style}>${icon.body}</svg>`;
}

/** Curated network/infrastructure icons from IBM Carbon: [icon, name, group, tags]. */
const NETWORK_ICONS: Array<[string, string, string, string[]]> = [
  ["router", "Router", "Devices", ["router"]],
  ["router-wifi", "Wireless Router", "Devices", ["wifi", "router"]],
  ["router-voice", "Voice Router", "Devices", ["voip"]],
  ["switch-layer-2", "Switch (L2)", "Devices", ["switch", "layer 2"]],
  ["switch-layer-3", "Switch (L3)", "Devices", ["switch", "layer 3", "router"]],
  ["firewall", "Firewall", "Security", ["firewall"]],
  ["firewall-classic", "Firewall (Classic)", "Security", ["firewall"]],
  ["intrusion-prevention", "Intrusion Prevention (IPS)", "Security", ["ips", "ids"]],
  ["security", "Security", "Security", ["shield"]],
  ["gateway-security", "Security Gateway", "Security", ["gateway"]],
  ["subnet-acl-rules", "Subnet ACL", "Security", ["acl", "subnet"]],
  ["load-balancer-application", "Load Balancer (Application)", "Load Balancing", ["lb", "alb", "l7"]],
  ["load-balancer-network", "Load Balancer (Network)", "Load Balancing", ["lb", "nlb", "l4"]],
  ["load-balancer-global", "Load Balancer (Global)", "Load Balancing", ["lb", "gslb"]],
  ["load-balancer-classic", "Load Balancer (Classic)", "Load Balancing", ["lb"]],
  ["load-balancer-vpc", "Load Balancer (VPC)", "Load Balancing", ["lb"]],
  ["load-balancer-pool", "Load Balancer Pool", "Load Balancing", ["lb", "pool"]],
  ["load-balancer-listener", "Load Balancer Listener", "Load Balancing", ["lb", "listener"]],
  ["gateway", "Gateway", "Connectivity", ["gateway"]],
  ["gateway-vpn", "VPN Gateway", "Connectivity", ["vpn", "gateway"]],
  ["gateway-public", "Public Gateway", "Connectivity", ["nat", "gateway", "internet"]],
  ["vpn", "VPN", "Connectivity", ["vpn", "tunnel"]],
  ["vpn-connection", "VPN Connection", "Connectivity", ["vpn", "tunnel"]],
  ["direct-link", "Direct Link", "Connectivity", ["interconnect", "direct connect"]],
  ["hybrid-networking", "Hybrid Networking", "Connectivity", ["hybrid"]],
  ["vlan", "VLAN", "Networks", ["vlan"]],
  ["virtual-private-cloud", "VPC", "Networks", ["vpc", "virtual network"]],
  ["network-public", "Public Network", "Networks", ["internet", "wan"]],
  ["network-enterprise", "Enterprise Network", "Networks", ["lan"]],
  ["network-overlay", "Overlay Network", "Networks", ["overlay", "sdn"]],
  ["network-interface", "Network Interface", "Networks", ["nic", "interface"]],
  ["network-1", "Network", "Networks", ["topology"]],
  ["network-2", "Network (Mesh)", "Networks", ["topology", "mesh"]],
  ["network-3", "Network (Hub)", "Networks", ["topology", "hub"]],
  ["network-4", "Network (Star)", "Networks", ["topology", "star"]],
  ["ip", "IP Address", "Networks", ["ip", "address"]],
  ["floating-ip", "Floating IP", "Networks", ["ip", "elastic ip"]],
  ["dns-services", "DNS", "Services", ["dns"]],
  ["server-dns", "DNS Server", "Services", ["dns", "server"]],
  ["server-proxy", "Proxy Server", "Services", ["proxy", "server"]],
  ["server-time", "NTP Server", "Services", ["ntp", "time", "server"]],
  ["bare-metal-server", "Server", "Compute", ["server", "host", "bare metal"]],
  ["virtual-machine", "Virtual Machine", "Compute", ["vm", "server"]],
  ["edge-node", "Edge Node", "Compute", ["edge"]],
  ["edge-device", "Edge Device", "Compute", ["edge", "iot"]],
  ["data-base", "Database", "Storage", ["database", "db", "sql"]],
  ["object-storage", "Object Storage", "Storage", ["s3", "bucket", "storage"]],
  ["block-storage", "Block Storage", "Storage", ["disk", "volume", "san"]],
  ["wifi", "Wi-Fi", "Wireless", ["wifi", "wireless", "access point", "ap"]],
  ["wifi-controller", "Wi-Fi Controller", "Wireless", ["wifi", "controller", "wlc"]],
  ["wifi-bridge", "Wi-Fi Bridge", "Wireless", ["wifi", "bridge", "ptp"]],
  ["wifi-secure", "Secure Wi-Fi", "Wireless", ["wifi", "wpa"]],
  ["cell-tower", "Cell Tower", "Wireless", ["lte", "5g", "cellular"]],
  ["satellite", "Satellite", "Wireless", ["satellite", "starlink"]],
  ["cloud", "Cloud", "Endpoints", ["cloud", "internet"]],
  ["cloud-services", "Cloud Services", "Endpoints", ["cloud"]],
  ["laptop", "Laptop", "Endpoints", ["client", "computer"]],
  ["mobile", "Mobile Phone", "Endpoints", ["phone", "client"]],
  ["phone-ip", "IP Phone", "Endpoints", ["voip", "phone"]],
  ["printer", "Printer", "Endpoints", ["printer"]],
  ["camera", "Camera", "Endpoints", ["cctv", "nvr"]],
  ["sensor", "Sensor", "Endpoints", ["iot"]],
  ["iot-platform", "IoT Platform", "Endpoints", ["iot"]],
  ["user", "User", "People & Places", ["person", "client"]],
  ["group", "Users", "People & Places", ["people", "team"]],
  ["building", "Building", "People & Places", ["site", "office", "datacenter"]],
  ["enterprise", "Office", "People & Places", ["site", "headquarters"]],
];

async function buildNetwork(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  log("Downloading network icons…");
  const set = await fetchIconify("carbon", tmp);
  for (const [icon, name, group, tags] of NETWORK_ICONS) {
    const svg = iconifySvg(set, icon, MONO_ICON_COLOR);
    if (svg) w.add([group], name, svg, ["network", ...tags]);
  }
}

async function buildLogos(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  log("Downloading product logos…");
  const set = await fetchIconify("logos", tmp);
  for (const name of Object.keys(set.icons)) {
    const svg = iconifySvg(set, name);
    if (!svg) continue;
    // "-icon" variants are the square symbol of the same brand.
    const isSymbol = name.endsWith("-icon");
    const title = titleCase(isSymbol ? name.replace(/-icon$/, "") : name) + (isSymbol ? " (symbol)" : "");
    w.add([title[0].match(/[a-z]/i) ? title[0].toUpperCase() : "#"], title, svg, ["logo", name]);
  }
}

/** Generic icon set, keeping only infrastructure-related, non-variant icons. */
function infraBuilder(set: string, label: string): (w: PackWriter, tmp: string, log: Progress) => Promise<void> {
  return async (w, tmp, log) => {
    log(`Downloading ${label} icons…`);
    const data = await fetchIconify(set, tmp);
    for (const name of Object.keys(data.icons)) {
      const category = classifyInfraIcon(name);
      if (!category) continue;
      const svg = iconifySvg(data, name, MONO_ICON_COLOR);
      if (svg) w.add([category], titleCase(name), svg, [category.toLowerCase(), ...name.split("-")]);
    }
  };
}

async function buildDevicon(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  log("Downloading Devicon icons…");
  const set = await fetchIconify("devicon", tmp);
  for (const name of Object.keys(set.icons)) {
    if (!keepDevicon(name)) continue;
    const svg = iconifySvg(set, name);
    const title = titleCase(deviconTitle(name));
    if (svg) w.add([title[0].match(/[a-z]/i) ? title[0].toUpperCase() : "#"], title, svg, ["devicon", name]);
  }
}

async function buildSimple(w: PackWriter, tmp: string, log: Progress): Promise<void> {
  log("Downloading Simple Icons…");
  const set = await fetchIconify("simple-icons", tmp);
  for (const name of Object.keys(set.icons)) {
    const svg = iconifySvg(set, name, MONO_ICON_COLOR);
    const title = titleCase(name);
    if (svg) w.add([title[0].match(/[a-z]/i) ? title[0].toUpperCase() : "#"], title, svg, ["brand", name]);
  }
}

async function buildDashboard(w: PackWriter, _tmp: string, log: Progress): Promise<void> {
  log("Downloading Dashboard Icons…");
  const repo = "homarr-labs/dashboard-icons";
  const tree = await fetchJson<{ tree: Array<{ path: string; size?: number }> }>(
    `https://api.github.com/repos/${repo}/git/trees/main?recursive=1`,
  );
  const files = tree.tree.filter((t) => /^svg\/[^/]+\.svg$/.test(t.path) && keepDashboardIcon(t.path.slice(4), t.size ?? 0));
  let meta: Record<string, DashboardMeta> = {};
  try {
    meta = await fetchJson<Record<string, DashboardMeta>>(`https://raw.githubusercontent.com/${repo}/main/metadata.json`);
  } catch {
    // groups fall back to "Other"
  }
  let done = 0;
  const queue = [...files];
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      try {
        const slug = t.path.slice(4, -4);
        const svg = await fetchText(`https://raw.githubusercontent.com/${repo}/main/${t.path}`);
        const m = meta[slug];
        w.add([dashboardGroup(m)], titleCase(slug), svg, ["app", slug, ...(m?.aliases ?? []), ...(m?.categories ?? [])]);
      } catch {
        // one missing icon must not fail the pack
      }
      if (++done % 500 === 0) log(`Dashboard Icons: ${done}/${files.length}…`);
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
}

// ---------- draw.io shape libraries ----------
// One download (stencils.min.js, all ~9,000 stencils) serves every draw.io pack; each pack also reads its
// sidebar file(s) for names, palettes and colors. Both are parsed as data (shared/drawioStencils.ts,
// shared/drawioSidebar.ts), never run. Repo SVG files (Azure, IBM, ...) are downloaded one by one.

const DRAWIO_ORIGIN = () => process.env.MYDRAW_DRAWIO_ORIGIN || "https://raw.githubusercontent.com";
let drawioCacheDir: string | null = null;

/** Keep draw.io downloads in `<dir>/drawio/<tag>/` (reused by later installs and by .drawio import). */
export function setDrawioCacheDir(dir: string | null): void {
  drawioCacheDir = dir;
}

/** Where the cached stencil bundle lives (or would), for the .drawio importer. */
export function drawioStencilsFile(dir = drawioCacheDir): string | null {
  return dir ? path.join(dir, "drawio", DRAWIO_TAG, "stencils.min.js") : null;
}

async function fetchCapped(url: string, maxBytes: number): Promise<Buffer> {
  const res = await doFetch(url, { headers: UA, redirect: "follow" });
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new Error(`download too large: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error(`download too large: ${url}`);
  return buf;
}

/** A file of the pinned draw.io release: from the cache folder when there, else downloaded (and cached). */
async function drawioFile(repoPath: string, maxBytes: number): Promise<string> {
  const cached = drawioCacheDir ? path.join(drawioCacheDir, "drawio", DRAWIO_TAG, path.basename(repoPath)) : null;
  if (cached && fs.existsSync(cached)) return fs.readFileSync(cached, "utf8");
  const text = (await fetchCapped(rawUrl(repoPath, DRAWIO_ORIGIN()), maxBytes)).toString("utf8");
  if (cached) {
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(`${cached}.part`, text);
    fs.renameSync(`${cached}.part`, cached);
  }
  return text;
}

/** Parse a stencils.min.js bundle into a registry (sets that fail to decode are skipped). */
export function stencilRegistryFrom(js: string): StencilRegistry {
  if (!js.includes("mxStencilRegistry.loadStencil")) throw new Error("not a draw.io stencil bundle");
  const reg = new StencilRegistry();
  for (const b64 of extractStencilEntries(js).values()) {
    try {
      reg.addSet(decodeStencilSet(new Uint8Array(zlib.inflateRawSync(base64ToBytes(b64), { maxOutputLength: 32 * 1024 * 1024 }))));
    } catch {
      // one bad set must not stop the others
    }
  }
  if (!reg.size) throw new Error("no stencils in the draw.io bundle");
  return reg;
}

/** Registry shared by the draw.io packs of one install run. */
let drawioRun: Promise<StencilRegistry> | null = null;
const drawioSidebars = new Map<string, SidebarEntry[]>();

async function drawioRegistry(log: Progress): Promise<StencilRegistry> {
  if (!drawioRun) {
    log("draw.io: loading the stencil library…");
    drawioRun = drawioFile(STENCILS_PATH, 32 * 1024 * 1024).then(stencilRegistryFrom);
    drawioRun.catch(() => (drawioRun = null));
  }
  return drawioRun;
}

async function sidebarEntries(name: string, log: Progress): Promise<SidebarEntry[]> {
  let entries = drawioSidebars.get(name);
  if (!entries) {
    try {
      entries = extractSidebarEntries(await drawioFile(sidebarPath(name), 8 * 1024 * 1024));
    } catch (e) {
      log(`draw.io: sidebar ${name} unavailable (${(e as Error).message})`);
      entries = [];
    }
    drawioSidebars.set(name, entries);
  }
  return entries;
}

// --- draw.io stencils for .drawio import (main renders, the renderer asks over IPC) ---

let importRegistry: Promise<StencilRegistry | null> | null = null;
let importRelease: ReturnType<typeof setTimeout> | null = null;

/** The registry for imports: the cached bundle, else (when `download`) fetched and cached; null if neither. */
function registryForImport(download: boolean): Promise<StencilRegistry | null> {
  if (importRelease) clearTimeout(importRelease);
  importRelease = setTimeout(() => (importRegistry = null), 120_000);
  importRelease.unref?.();
  if (!importRegistry) {
    const file = drawioStencilsFile();
    importRegistry = (async () => {
      if (file && fs.existsSync(file)) return stencilRegistryFrom(fs.readFileSync(file, "utf8"));
      if (!download || !drawioCacheDir) return null;
      return stencilRegistryFrom(await drawioFile(STENCILS_PATH, 32 * 1024 * 1024));
    })();
    importRegistry.catch(() => (importRegistry = null));
  }
  return importRegistry;
}

const MAX_REQUESTS = 5000;

/**
 * Draw draw.io stencil shapes of an imported file as SVG (one result per request; null = cannot).
 * Input comes from the renderer: validated here.
 */
export async function renderStencilRequests(raw: unknown, opts: { download: boolean }): Promise<Array<string | null>> {
  if (!Array.isArray(raw)) return [];
  const reqs = raw.slice(0, MAX_REQUESTS);
  const reg = await registryForImport(opts.download).catch(() => null);
  const memo = new Map<string, string | null>();
  return reqs.map((r): string | null => {
    if (!reg || !r || typeof r !== "object") return null;
    const { style, width, height } = r as { style?: unknown; width?: unknown; height?: unknown };
    if (!style || typeof style !== "object" || Array.isArray(style)) return null;
    const entries = Object.entries(style as Record<string, unknown>).filter(
      (e): e is [string, string] => typeof e[1] === "string" && e[0].length < 64 && e[1].length < 4096,
    );
    if (entries.length > 80) return null;
    const w = Math.min(4000, Math.max(1, Number(width) || 0));
    const h = Math.min(4000, Math.max(1, Number(height) || 0));
    const st = Object.fromEntries(entries);
    const key = JSON.stringify([st, w, h]);
    if (!memo.has(key)) {
      let svg: string | null = null;
      try {
        svg = renderDrawioShape(reg, st, w, h)?.svg ?? null;
      } catch {
        svg = null;
      }
      memo.set(key, svg);
    }
    return memo.get(key)!;
  });
}

function buildDrawio(def: DrawioPackDef) {
  return async (w: PackWriter, _tmp: string, log: Progress): Promise<void> => {
    const reg = await drawioRegistry(log);
    const sidebars = new Map<string, SidebarEntry[]>();
    for (const name of def.sidebars) sidebars.set(name, await sidebarEntries(name, log));
    const plan = planDrawioPack(def, sidebars, reg);
    const label = drawioCollection(def);
    const tint = (svg: string) => (def.mono && isNearBlackOnly(svg) ? recolorSvg(svg, MONO_ICON_COLOR) : svg);
    const files: typeof plan.items = [];
    for (const item of plan.items) {
      const src = item.source;
      if (src.kind === "file") files.push(item);
      else if (src.kind === "svg") w.add(item.group, item.title, src.svg, item.tags);
      else {
        const r = renderDrawioShape(reg, src.style, src.w, src.h);
        if (r) w.add(item.group, item.title, tint(r.svg), item.tags);
      }
    }
    let done = 0;
    const worker = async () => {
      for (let item = files.shift(); item; item = files.shift()) {
        if (item.source.kind !== "file") continue;
        try {
          const svg = (await fetchCapped(rawUrl(item.source.path, DRAWIO_ORIGIN()), 2 * 1024 * 1024)).toString("utf8");
          if (/<svg[\s>]/i.test(svg.slice(0, 4096))) w.add(item.group, item.title, svg, item.tags);
        } catch {
          // a missing file must not fail the pack
        }
        if (++done % 200 === 0) log(`${label}: ${done} files…`);
      }
    };
    await Promise.all(Array.from({ length: 12 }, worker));
  };
}

const BUILDERS: Record<string, (w: PackWriter, tmp: string, log: Progress) => Promise<void>> = {
  aws: buildAws,
  azure: buildAzure,
  gcp: buildGcp,
  k8s: buildK8s,
  network: buildNetwork,
  logos: buildLogos,
  dashboard: buildDashboard,
  mdi: infraBuilder("mdi", "Material Design"),
  tabler: infraBuilder("tabler", "Tabler"),
  lucide: infraBuilder("lucide", "Lucide"),
  devicon: buildDevicon,
  simple: buildSimple,
  ...Object.fromEntries(DRAWIO_PACKS.map((p) => [p.id, buildDrawio(p)])),
};

/** Is `collection` in `root` managed by the downloader (or absent)? User folders are never overwritten. */
function canReplace(root: string, collection: string): boolean {
  const dir = path.join(root, collection);
  if (!fs.existsSync(dir)) return true;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "collection.json"), "utf8")) as CollectionMeta;
    return meta.managedBy === "mydraw-packs";
  } catch {
    return false;
  }
}

export interface InstallResult {
  pack: string;
  ok: boolean;
  count?: number;
  error?: string;
}

/** Install (or update) packs into `root`. Each pack is built in a temp folder and swapped in when complete. */
export async function installPacks(root: string, ids: string[], log: Progress = () => {}): Promise<InstallResult[]> {
  const results: InstallResult[] = [];
  for (const id of ids) {
    const pack = PACKS.find((p) => p.id === id);
    const build = BUILDERS[id];
    if (!pack || !build) {
      results.push({ pack: id, ok: false, error: "unknown pack" });
      continue;
    }
    if (!canReplace(root, pack.collection)) {
      results.push({ pack: id, ok: false, error: `"${pack.collection}" exists and was not created by mydraw; rename it first` });
      continue;
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `mydraw-pack-${id}-`));
    const staging = path.join(root, `.${pack.collection}.installing`);
    try {
      fs.rmSync(staging, { recursive: true, force: true });
      fs.mkdirSync(staging, { recursive: true });
      const writer = new PackWriter(staging, pack);
      await build(writer, tmp, log);
      const count = writer.finish();
      if (!count) throw new Error("no icons found in the download");
      const final = path.join(root, pack.collection);
      fs.rmSync(final, { recursive: true, force: true });
      fs.renameSync(staging, final);
      log(`${pack.title}: ${count} icons installed`);
      results.push({ pack: id, ok: true, count });
    } catch (e) {
      fs.rmSync(staging, { recursive: true, force: true });
      log(`${pack.title}: failed (${(e as Error).message})`);
      results.push({ pack: id, ok: false, error: (e as Error).message });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  writeLicenses(root);
  drawioRun = null; // the registry is large; keep it only for one run
  drawioSidebars.clear();
  return results;
}

/** Remove an installed pack. Only folders created by the downloader (matching pack id) are ever deleted. */
export function uninstallPack(root: string, id: string): void {
  const pack = PACKS.find((p) => p.id === id);
  if (!pack) throw new Error("unknown pack");
  const dir = path.join(root, pack.collection);
  let meta: CollectionMeta;
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, "collection.json"), "utf8")) as CollectionMeta;
  } catch {
    throw new Error(`"${pack.collection}" is not an installed pack`);
  }
  if (meta.managedBy !== "mydraw-packs" || meta.pack !== id) {
    throw new Error(`"${pack.collection}" was not created by mydraw; remove it in Finder`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  writeLicenses(root);
}

function writeLicenses(root: string): void {
  const lines = ["# Icon pack licenses", "", "Downloaded by mydraw for personal diagramming use. Do not redistribute the packs.", ""];
  for (const p of PACKS) {
    if (fs.existsSync(path.join(root, p.collection, "collection.json"))) {
      lines.push(`## ${p.title} (${p.collection}/)`, "", `- License: ${p.license}`, `- Source: ${p.licenseUrl}`, "");
    }
  }
  fs.writeFileSync(path.join(root, "LICENSES.md"), lines.join("\n"));
}

/** Which packs are installed (by collection.json pack id). */
export function installedPacks(root: string): string[] {
  return PACKS.filter((p) => {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(root, p.collection, "collection.json"), "utf8")) as CollectionMeta;
      return meta.managedBy === "mydraw-packs" && meta.pack === p.id;
    } catch {
      return false;
    }
  }).map((p) => p.id);
}
