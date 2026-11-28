// draw.io shape libraries as mydraw icon packs (pure: the table and the install plan; downloads and
// file writing live in app/src/packs.ts). One pack per draw.io library as named in its Shapes dialog.
// A pack = the entries of its sidebar file(s) (shapes drawn from stencils, SVG files from the repo,
// inline SVG data) + the stencils of its sets that no entry shows (so every stencil is installable).
import { parseDrawioStyle, canRender, innerStencils, normalizeDrawioStyle, type DrawioStyle } from "./drawioShapes";
import type { SidebarEntry } from "./drawioSidebar";
import type { StencilRegistry } from "./drawioStencils";
import { isNearWhite, parseColor } from "./recolor";

/** draw.io release the packs are built from (stencils.min.js, sidebars and image files). */
export const DRAWIO_TAG = "v32.7.7";
export const DRAWIO_REPO = "jgraph/drawio";
export const DRAWIO_WEBAPP = "src/main/webapp";
export const DRAWIO_LICENSE =
  "Apache-2.0 (jgraph/drawio); vendor icons under their owners' terms; not for use in Atlassian products (draw.io stencils/LICENSE)";
export const DRAWIO_LICENSE_URL = "https://github.com/jgraph/drawio/blob/dev/src/main/webapp/stencils/LICENSE";

export interface DrawioSetSpec {
  /** Stencil set name prefix (mxgraph.signs, mxgraph.rack, ...), compared case-insensitively. */
  prefix: string;
  /** Style for its stencils that no sidebar entry shows (draw.io's palette style for the set). */
  style?: string;
}

export interface DrawioPackDef {
  id: string;
  title: string;
  description: string;
  /** Sidebar files (Sidebar-<name>.js). */
  sidebars: string[];
  sets: DrawioSetSpec[];
  /** Size on disk once installed, rounded up (measured for DRAWIO_TAG). */
  approxMB: number;
  /** Black glyph set: icons drawn only in near-black get MONO_ICON_COLOR, like the other one-color packs. */
  mono?: boolean;
}

const set = (prefix: string, style?: string): DrawioSetSpec => (style ? { prefix, style } : { prefix });

/** Black glyphs on no background (draw.io's palette style for these sets). */
const GLYPH = "fillColor=#000000;strokeColor=none";

export const DRAWIO_PACKS: DrawioPackDef[] = [
  // Cloud
  { id: "drawio-aws", title: "AWS", description: "AWS architecture icons, groups and illustrations (current set)", sidebars: ["AWS4"], sets: [set("mxgraph.aws4", "fillColor=#232F3E;strokeColor=none")], approxMB: 3 },
  { id: "drawio-aws-2018", title: "AWS 2017-2018", description: "AWS17 and AWS18 icon sets", sidebars: ["AWS4b", "AWS3"], sets: [set("mxgraph.aws3")], approxMB: 2 },
  { id: "drawio-aws-classic", title: "AWS (classic)", description: "The original AWS simple icons", sidebars: ["AWS"], sets: [set("mxgraph.aws."), set("mxgraph.aws2")], approxMB: 1 },
  { id: "drawio-aws3d", title: "AWS 3D", description: "Isometric AWS shapes", sidebars: ["AWS3D"], sets: [set("mxgraph.aws3d")], approxMB: 1 },
  { id: "drawio-azure", title: "Azure", description: "Azure service icons (current set)", sidebars: ["Azure2"], sets: [], approxMB: 4 },
  { id: "drawio-azure-legacy", title: "Azure (legacy)", description: "The older Azure icon set", sidebars: ["Azure"], sets: [set("mxgraph.azure", "fillColor=#00BEF2;strokeColor=none")], approxMB: 1 },
  { id: "drawio-mscae", title: "Microsoft (CAE)", description: "Microsoft cloud and enterprise: Intune, System Center, OMS, VMs…", sidebars: ["MSCAE"], sets: [set("mxgraph.mscae", "fillColor=#00188D;strokeColor=none")], approxMB: 1 },
  { id: "drawio-gcp", title: "Google Cloud", description: "Google Cloud product icons and categories", sidebars: ["GCPIcons", "GCP3"], sets: [set("mxgraph.gcp3")], approxMB: 1 },
  { id: "drawio-gcp-legacy", title: "Google Cloud (legacy)", description: "The older GCP icon sets and zones", sidebars: ["GCP2"], sets: [set("mxgraph.gcp2", "fillColor=#4285F4;strokeColor=none"), set("mxgraph.gcp.")], approxMB: 1 },
  { id: "drawio-kubernetes", title: "Kubernetes", description: "Kubernetes resources and components", sidebars: ["Kubernetes"], sets: [set("mxgraph.kubernetes", "fillColor=#326CE5;strokeColor=#ffffff")], approxMB: 1 },
  { id: "drawio-alibaba", title: "Alibaba Cloud", description: "Alibaba Cloud product icons", sidebars: ["AlibabaCloud"], sets: [set("mxgraph.alibaba_cloud", "fillColor=#FF6A00;strokeColor=none")], approxMB: 1 },
  { id: "drawio-ibm", title: "IBM", description: "IBM Cloud icons", sidebars: ["IBM"], sets: [set("mxgraph.ibm."), set("mxgraph.ibm_cloud", "fillColor=#000000;strokeColor=none")], approxMB: 1 },
  { id: "drawio-cloudflare", title: "Cloudflare", description: "Cloudflare products and network elements", sidebars: ["Cloudflare"], sets: [set("mxgraph.cloudflare", "fillColor=#F6821F;strokeColor=none")], approxMB: 1 },
  { id: "drawio-openstack", title: "OpenStack", description: "OpenStack project icons", sidebars: ["OpenStack"], sets: [set("mxgraph.openstack", "strokeColor=none")], approxMB: 1 },
  { id: "drawio-salesforce", title: "Salesforce", description: "Salesforce product and industry icons", sidebars: ["Salesforce"], sets: [set("mxgraph.salesforce", "fillColor=#00A1E0;strokeColor=none")], approxMB: 1 },
  { id: "drawio-sap", title: "SAP", description: "SAP architecture shapes", sidebars: ["SAP"], sets: [], approxMB: 1 },
  { id: "drawio-dynamics365", title: "Dynamics 365", description: "Microsoft Dynamics 365 app icons", sidebars: ["Dynamics365"], sets: [], approxMB: 1 },
  { id: "drawio-office", title: "Office", description: "Microsoft Office / 365: servers, users, devices, services, security…", sidebars: ["Office"], sets: [set("mxgraph.office", "fillColor=#505050;strokeColor=none")], approxMB: 1 },
  { id: "drawio-active-directory", title: "Active Directory", description: "Active Directory objects", sidebars: ["ActiveDirectory"], sets: [], approxMB: 1 },
  { id: "drawio-atlassian", title: "Atlassian", description: "Atlassian product and work-type icons", sidebars: ["Atlassian2", "Atlassian"], sets: [set("mxgraph.atlassian2", "fillColor=#101214;strokeColor=none"), set("mxgraph.atlassian.")], approxMB: 1 },
  // Network
  { id: "drawio-cisco", title: "Cisco", description: "Classic Cisco network icons: routers, switches, buildings, servers…", sidebars: ["Cisco"], sets: [set("mxgraph.cisco.", "fillColor=#036897;strokeColor=#ffffff;strokeWidth=2")], approxMB: 1 },
  { id: "drawio-cisco19", title: "Cisco 19", description: "The 2019 Cisco icon set", sidebars: ["Cisco19"], sets: [set("mxgraph.cisco19", "fillColor=#005073;strokeColor=none")], approxMB: 1 },
  { id: "drawio-cisco-safe", title: "Cisco SAFE", description: "Cisco SAFE architecture, threat and capability icons", sidebars: ["CiscoSafe"], sets: [set("mxgraph.cisco_safe", "fillColor=#036897;strokeColor=none")], approxMB: 3 },
  { id: "drawio-network", title: "Network", description: "Generic network devices, servers, clouds and buildings", sidebars: ["Network", "Network2"], sets: [set("mxgraph.networks."), set("mxgraph.networks2", "fillColor=#EDEDED;strokeColor=#000000;gradientColor=#5B6163")], approxMB: 1 },
  { id: "drawio-rack", title: "Rack", description: "Rack-mounted equipment: Cisco, Dell, HP, HPE Aruba, F5, IBM, Oracle…", sidebars: ["Rack"], sets: [set("mxgraph.rack", "fillColor=#ffffff;strokeColor=#000000")], approxMB: 2 },
  { id: "drawio-allied-telesis", title: "Allied Telesis", description: "Allied Telesis network devices", sidebars: ["AlliedTelesis"], sets: [], approxMB: 1 },
  { id: "drawio-citrix", title: "Citrix", description: "Citrix products and infrastructure", sidebars: ["Citrix2", "Citrix"], sets: [set("mxgraph.citrix2"), set("mxgraph.citrix.")], approxMB: 1 },
  { id: "drawio-veeam", title: "Veeam", description: "Veeam backup and data-center icons (2D and 3D)", sidebars: ["Veeam2", "Veeam"], sets: [set("mxgraph.veeam2"), set("mxgraph.veeam.")], approxMB: 2 },
  { id: "drawio-vmware", title: "VMware", description: "VMware Validated Design icons", sidebars: ["VVD"], sets: [set("mxgraph.vvd", "fillColor=#000000;strokeColor=none")], approxMB: 1, mono: true },
  // Software and UI
  { id: "drawio-bpmn", title: "BPMN", description: "BPMN 2.0 events, tasks and gateways", sidebars: ["BPMN"], sets: [set("mxgraph.bpmn")], approxMB: 1 },
  { id: "drawio-mockup", title: "Mockups", description: "Wireframe controls, forms, menus and charts", sidebars: ["Mockup"], sets: [set("mxgraph.mockup")], approxMB: 1 },
  { id: "drawio-ios", title: "iOS", description: "iOS UI elements and icons", sidebars: ["Ios7", "Ios"], sets: [set("mxgraph.ios7", "fillColor=#000000;strokeColor=none")], approxMB: 1, mono: true },
  { id: "drawio-android", title: "Android", description: "Android UI elements", sidebars: ["Android"], sets: [set("mxgraph.android")], approxMB: 1 },
  { id: "drawio-material", title: "Material Design (GMDL)", description: "Google Material Design icons and components", sidebars: ["Gmdl"], sets: [set("mxgraph.gmdl", "fillColor=#666666;strokeColor=none")], approxMB: 1 },
  { id: "drawio-sitemap", title: "Sitemap", description: "Sitemap page types", sidebars: ["Sitemap"], sets: [set("mxgraph.sitemap")], approxMB: 1 },
  { id: "drawio-web", title: "Web Icons and Logos", description: "Web icons and web service logos", sidebars: ["WebIcons"], sets: [set("mxgraph.webicons"), set("mxgraph.weblogos")], approxMB: 1 },
  { id: "drawio-eip", title: "Enterprise Integration Patterns", description: "EIP message construction, routing and endpoints", sidebars: ["EIP"], sets: [set("mxgraph.eip")], approxMB: 1 },
  { id: "drawio-lean", title: "Value Stream Mapping", description: "Lean / value stream mapping symbols", sidebars: ["LeanMapping"], sets: [set("mxgraph.lean_mapping")], approxMB: 1 },
  // Engineering
  { id: "drawio-electrical", title: "Electrical", description: "Circuit symbols: logic gates, resistors, transistors, IEC…", sidebars: ["Electrical"], sets: [set("mxgraph.electrical", "fillColor=none;strokeColor=#000000")], approxMB: 1 },
  { id: "drawio-pid", title: "Process Engineering (P&ID)", description: "Valves, pumps, vessels, instruments and piping", sidebars: ["PID"], sets: [set("mxgraph.pid", "fillColor=#ffffff;strokeColor=#000000")], approxMB: 1 },
  { id: "drawio-fluid-power", title: "Fluid Power", description: "ISO 1219 hydraulic and pneumatic symbols", sidebars: ["FluidPower"], sets: [set("mxgraph.fluid_power", "fillColor=none;strokeColor=#000000")], approxMB: 1 },
  { id: "drawio-floorplan", title: "Floorplan", description: "Furniture, doors, windows and room elements", sidebars: ["Floorplan"], sets: [set("mxgraph.floorplan")], approxMB: 1 },
  { id: "drawio-cabinets", title: "Cabinets", description: "Electrical cabinet components", sidebars: ["Cabinet"], sets: [set("mxgraph.cabinets")], approxMB: 1 },
  { id: "drawio-signs", title: "Signs", description: "Pictograms: people, transport, travel, safety, sports, tech…", sidebars: ["Signs"], sets: [set("mxgraph.signs", GLYPH)], approxMB: 1, mono: true },
  { id: "drawio-arrows", title: "Arrows", description: "Block arrows", sidebars: ["Arrows2"], sets: [set("mxgraph.arrows.")], approxMB: 1 },
  { id: "drawio-flowchart", title: "Flowchart", description: "Flowchart symbols", sidebars: ["Flowchart"], sets: [set("mxgraph.flowchart")], approxMB: 1 },
  { id: "drawio-basic", title: "Basic Shapes", description: "draw.io's basic shapes", sidebars: ["Basic"], sets: [set("mxgraph.basic")], approxMB: 1 },
];

export const drawioPack = (id: string) => DRAWIO_PACKS.find((p) => p.id === id);

/** Every draw.io pack's collection folder: `draw.io <title>` (never clashes with the official packs). */
export const drawioCollection = (p: DrawioPackDef) => `draw.io ${p.title}`.replace(/[/\\:]/g, "-");

export const sidebarPath = (name: string) => `${DRAWIO_WEBAPP}/js/diagramly/sidebar/Sidebar-${name}.js`;
export const STENCILS_PATH = `${DRAWIO_WEBAPP}/js/stencils.min.js`;
export const rawUrl = (path: string, origin = "https://raw.githubusercontent.com") =>
  `${origin.replace(/\/+$/, "")}/${DRAWIO_REPO}/${DRAWIO_TAG}/${path.split("/").map(encodeURIComponent).join("/")}`;

export type PlannedSource =
  | { kind: "shape"; style: DrawioStyle; w: number; h: number }
  | { kind: "file"; path: string }
  | { kind: "svg"; svg: string };

export interface PlannedItem {
  /** Folder path inside the collection. */
  group: string[];
  title: string;
  tags: string[];
  source: PlannedSource;
}

export interface PackPlan {
  items: PlannedItem[];
  /** Sidebar entries that could not be drawn (JS-drawn shapes such as BPMN gateways, PNG images). */
  skipped: number;
}

const IMG_PATH = /^img\/lib\/[A-Za-z0-9_ .()+&,'-]+(\/[A-Za-z0-9_ .()+&,'-]+)*\.svg$/;

/** An `image=` value as an installable source (repo SVG file or inline SVG), or null. */
export function imageSource(image: string | undefined): PlannedSource | null {
  if (!image) return null;
  if (IMG_PATH.test(image) && !image.includes("..")) return { kind: "file", path: `${DRAWIO_WEBAPP}/${image}` };
  const m = /^data:image\/svg\+xml,(.*)$/s.exec(image);
  if (!m) return null;
  let svg = "";
  try {
    svg = /^[A-Za-z0-9+/=]+$/.test(m[1]) ? new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))) : decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(svg) ? { kind: "svg", svg } : null;
}

const words = (s: string) => s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
/** "branch_office" -> "Branch Office" (keeps existing capitals: "ACI Leaf"). */
export function humanizeName(s: string): string {
  return words(s).replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Folder path for a palette title: the pack's own name is dropped ("Cisco / Buildings" -> Buildings). */
export function paletteGroup(palette: string | undefined, packTitle: string): string[] {
  if (!palette) return [];
  const parts = palette
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  const head = (parts[0] ?? "").toLowerCase().replace(/\s+/g, " ");
  if (parts.length > 1 && (head === packTitle.toLowerCase() || packTitle.toLowerCase().startsWith(head))) parts.shift();
  else if (parts.length === 1 && packTitle.toLowerCase().startsWith(head)) return [];
  return parts;
}

/** Name for an entry without a title: the icon / stencil / image file name. */
function fallbackTitle(style: DrawioStyle): string {
  const ref = style.resIcon ?? style.prIcon ?? style.network2Icon ?? style.image ?? style.shape ?? "";
  const last = ref.split(/[./]/).filter((s) => s && s !== "svg").pop() ?? "Shape";
  return humanizeName(last.replace(/^\d+_/, ""));
}

/**
 * What to install for `def`, given its sidebar entries (by sidebar name) and the stencil registry.
 * Pure and deterministic: the same inputs give the same list in the same order.
 */
export function planDrawioPack(def: DrawioPackDef, sidebars: Map<string, SidebarEntry[]>, registry: StencilRegistry): PackPlan {
  const items: PlannedItem[] = [];
  const seen = new Set<string>();
  const used = new Set<string>();
  let skipped = 0;
  const baseTags = ["draw.io", def.title.toLowerCase()];

  for (const name of def.sidebars) {
    for (const e of sidebars.get(name) ?? []) {
      const style = normalizeDrawioStyle(parseDrawioStyle(e.style));
      const group = paletteGroup(e.palette, def.title);
      const title = e.title ?? fallbackTitle(style);
      const shape = (style.shape ?? "").toLowerCase();
      let source: PlannedSource | null = null;
      if ((!shape || shape === "image") && style.image) source = imageSource(style.image);
      else if (shape.startsWith("mxgraph.") && canRender(registry, style)) {
        const st = registry.get(shape);
        source = { kind: "shape", style, w: e.w ?? st?.w ?? 50, h: e.h ?? st?.h ?? 50 };
        if (st) used.add(st.key);
        for (const k of innerStencils(style)) used.add(k.toLowerCase());
      }
      if (!source) {
        skipped++;
        continue;
      }
      const sig = `${group.join("/")}|${title}|${source.kind === "shape" ? JSON.stringify(source.style) : source.kind === "file" ? source.path : source.svg.length}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      items.push({ group, title, tags: [...baseTags, ...group.map((g) => g.toLowerCase())], source });
    }
  }

  // Stencils of the pack's sets that no entry shows.
  for (const spec of def.sets) {
    const prefix = spec.prefix.toLowerCase();
    const extra = spec.style ? parseDrawioStyle(spec.style) : {};
    // "<name>_shadow" stencils are drawing helpers of "<name>" (networks2 long shadows), not icons.
    const helper = (k: string) => k.endsWith("_shadow") && !!registry.get(k.slice(0, -7));
    const stencils = [...registry.values()]
      .filter((s) => s.key.startsWith(prefix) && !used.has(s.key) && !helper(s.key))
      .sort((a, b) => a.key.localeCompare(b.key));
    for (const st of stencils) {
      used.add(st.key);
      const setName = st.set.toLowerCase();
      const sub = setName.startsWith(prefix) ? st.set.slice(prefix.length).replace(/^\./, "") : "";
      const style: DrawioStyle = { ...extra, shape: st.key };
      items.push({
        group: ["More", ...(sub ? sub.split(".").map(humanizeName) : [])],
        title: humanizeName(st.name),
        tags: [...baseTags, ...(sub ? [words(sub).toLowerCase()] : [])],
        source: { kind: "shape", style, w: st.w, h: st.h },
      });
    }
  }
  return { items, skipped };
}

/** Is every color an SVG paints near-black (white, none and gradients aside)? Such icons vanish on a dark canvas. */
export function isNearBlackOnly(svg: string): boolean {
  let painted = 0;
  for (const m of svg.matchAll(/\b(?:fill|stroke|stop-color)="([^"]+)"/g)) {
    const v = m[1];
    if (v === "none" || v.startsWith("url(") || isNearWhite(v)) continue;
    const c = parseColor(v);
    if (!c || Math.max(c[0], c[1], c[2]) >= 80) return false;
    painted++;
  }
  return painted > 0;
}
