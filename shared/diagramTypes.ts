// Diagram types (pure; tests/diagramTypes.test.ts). A build_diagram spec may say what KIND of
// diagram it is (`type`); the type then decides what the spec leaves open: layout algorithm and
// direction, connector routing, spacing, legend / title rule / icon defaults, node shapes that carry
// meaning (decisions, start / end states) and how nodes are coloured (by role, by branch, by depth,
// or one accent). So a mind map, an org chart, a timeline and a cloud architecture come out looking
// like what they are instead of all looking like the architecture showcase. Explicit spec fields
// always win. The Ask Claude box guesses the type from the request's words (classifyRequest) and
// tells Claude; Claude confirms it by setting `type`.
import type { DiagramEdge, DiagramNode, DiagramSpec, NodeShape } from "./diagram";
import type { LayoutAlgorithm, LayoutDirection } from "./layout";
import type { Routing } from "./routing";
import { resolveColor } from "./palettes";

export const DIAGRAM_TYPES = ["architecture", "network", "flowchart", "process", "hierarchy", "mindmap", "sequence", "state", "erd", "timeline", "cycle", "hub", "concept"] as const;
export type DiagramType = (typeof DIAGRAM_TYPES)[number];
export const isDiagramType = (v: unknown): v is DiagramType => (DIAGRAM_TYPES as readonly unknown[]).includes(v);

/** How nodes are coloured: by role (architecture), by branch (mind maps), by depth (hierarchies), or one accent hue. */
export const PALETTE_MODES = ["role", "branch", "depth", "mono"] as const;
export type PaletteMode = (typeof PALETTE_MODES)[number];

export interface TypePreset {
  label: string;
  /** When to pick this type (for the prompt). */
  when: string;
  /** What build_diagram does for it (for the prompt). */
  gives: string;
  algorithm?: LayoutAlgorithm;
  direction?: LayoutDirection;
  routing?: Routing;
  spacing?: number;
  legend?: boolean;
  titleRule?: boolean;
  autoIcons?: boolean;
  autoEmphasis?: boolean;
  palette: PaletteMode;
  /** Default accent hue (ramp palette name) for depth / mono / the branch root. */
  accent: string;
  /** Architecture-style diagrams: role colours, icons, a legend and the design checks that expect them. */
  infra: boolean;
}

export const TYPE_PRESETS: Record<DiagramType, TypePreset> = {
  architecture: {
    label: "Architecture",
    when: "systems, services, cloud (AWS / Azure / GCP), Kubernetes, data platforms: what runs where and talks to what",
    gives: "layered left to right, elbow arrows, colour by role, icons on cards, zones by kind, a legend",
    palette: "role",
    accent: "blue",
    infra: true,
  },
  network: {
    label: "Network",
    when: "LANs, VLANs, firewalls, routers, switches, homelabs, sites and links",
    gives: "layered top down (WAN at the top), elbow arrows, colour by role, icons, one zone per network",
    direction: "down",
    palette: "role",
    accent: "violet",
    infra: true,
  },
  flowchart: {
    label: "Flowchart",
    when: "decisions and steps: if / else, approval logic, an algorithm, troubleshooting, 'what happens when'",
    gives: "top-down flow, decisions as diamonds (labels ending in '?'), Start / End as ovals, yes/no edge labels, one accent colour, no legend",
    algorithm: "layered",
    direction: "down",
    routing: "elbow",
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "indigo",
    infra: false,
  },
  process: {
    label: "Process (swimlanes)",
    when: "a business process with several people or teams: who does which step, hand-offs, approvals",
    gives: "build_diagram `lanes` (one lane per actor, nodes take `lane`), hand-offs across lanes, decisions as diamonds, one accent colour",
    // No direction: build_diagram picks the one that suits the lanes (a fixed one fought the pool).
    algorithm: "layered",
    routing: "elbow",
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "teal",
    infra: false,
  },
  hierarchy: {
    label: "Hierarchy / org chart",
    when: "who reports to whom, a team or company structure, a taxonomy, a sitemap, a file tree, a breakdown",
    gives: "org-chart tree top down, right-angle connectors, colour by level (the top strongest), no legend, no icons",
    algorithm: "orgchart",
    direction: "down",
    routing: "elbow",
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "depth",
    accent: "blue",
    infra: false,
  },
  mindmap: {
    label: "Mind map",
    when: "brainstorms, topics and subtopics, ideas around one theme, study notes, a plan broken into areas",
    gives: "the central idea in the middle, branches balanced left and right, curved branches, each branch its own colour, text shrinking with depth, no legend",
    algorithm: "mindmap",
    routing: "curved",
    spacing: 36,
    legend: false,
    titleRule: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "branch",
    accent: "slate",
    infra: false,
  },
  sequence: {
    label: "Sequence",
    when: "messages or calls between parties over time: request / response, an API call chain, a handshake, an auth flow step by step",
    gives: "a UML sequence diagram: nodes are the participants (lifelines, in order), edges the messages in order (`reply: true` = dashed answer), no legend",
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "blue",
    infra: false,
  },
  state: {
    label: "State machine",
    when: "states and transitions of one thing: an order, a ticket, a connection, a UI, a lifecycle with events",
    gives: "left to right, curved transitions labelled with events, a filled dot for the start (node shape start) and a ring for the end (shape end), self-loops drawn, no legend",
    algorithm: "layered",
    direction: "right",
    routing: "curved",
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "violet",
    infra: false,
  },
  erd: {
    label: "Data model (ERD)",
    when: "tables, entities, a database schema, classes and their fields and relations",
    gives: "entity boxes with a field list (node `fields`: [\"id PK\", \"user_id FK\", ...]), crow's-foot ends from edge `cardinality` (1-1, 1-n, n-n, 0-n), right-angle connectors",
    algorithm: "layered",
    direction: "right",
    routing: "elbow",
    spacing: 80,
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "emerald",
    infra: false,
  },
  timeline: {
    label: "Timeline / roadmap",
    when: "history, milestones, a roadmap, releases, phases over time, 'what happened when'",
    gives: "events in order along a horizontal axis (node order, or `date` in data), cards alternating above and below, zones as phases, no arrows needed",
    algorithm: "timeline",
    routing: "straight",
    legend: false,
    titleRule: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "branch",
    accent: "slate",
    infra: false,
  },
  cycle: {
    label: "Cycle",
    when: "a loop: a lifecycle, a feedback loop, PDCA, a release cycle, a flywheel",
    gives: "the steps on a ring in order, curved arrows round it, one accent colour, no legend",
    algorithm: "circle",
    routing: "curved",
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "tangerine",
    infra: false,
  },
  hub: {
    label: "Hub and spokes",
    when: "one thing in the middle and what surrounds it: a product and its integrations, a team and its stakeholders, an ecosystem",
    gives: "the first node in the centre, the rest on rings around it, curved spokes, the centre emphasised, no legend",
    algorithm: "radial",
    routing: "curved",
    legend: false,
    autoEmphasis: false,
    palette: "depth",
    accent: "cyan",
    autoIcons: false,
    infra: false,
  },
  concept: {
    label: "Concept map",
    when: "ideas and how they relate, without one direction or one centre: a domain model sketch, a knowledge map, comparisons",
    gives: "an organic (force) layout with labelled curved links, one accent colour, no legend",
    algorithm: "force",
    routing: "curved",
    spacing: 70,
    legend: false,
    autoIcons: false,
    autoEmphasis: false,
    palette: "mono",
    accent: "purple",
    infra: false,
  },
};

/** Hues for the branches of a mind map / phases of a timeline, in order: distinct and readable as a set. */
export const BRANCH_HUES = ["blue", "tangerine", "green", "violet", "rose", "teal", "amber", "indigo", "lime", "cyan", "fuchsia", "brown"] as const;

const shade = (hue: string, n: number) => resolveColor(`${hue}-${n}`) ?? resolveColor(`blue-${n}`) ?? "#868e96";

/** What a preset filled in, so the stored spec stays what the caller wrote. */
export interface PresetTrace {
  /** Top-level spec keys set by the preset. */
  top: string[];
  /** Node id -> keys set on that node. */
  nodes: Map<string, string[]>;
  /** Edge id -> keys set on that edge. */
  edges: Map<string, string[]>;
}

/** The type that applies: the spec's own; none = today's architecture behaviour without presets. */
export function typeOf(spec: Pick<DiagramSpec, "type">): DiagramType | undefined {
  return isDiagramType(spec.type) ? spec.type : undefined;
}

/** Whether design rules that expect an architecture diagram (role colours, a legend, icons) apply. */
export function isInfraType(type: DiagramType | undefined | null): boolean {
  return !type || TYPE_PRESETS[type].infra;
}

// ---------- graph helpers ----------

/** Edges between nodes (zone ends and self-loops left out). */
function nodeEdges(spec: DiagramSpec): DiagramEdge[] {
  const ids = new Set(spec.nodes.map((n) => n.id));
  return (spec.edges ?? []).filter((e) => e.from !== e.to && ids.has(e.from) && ids.has(e.to));
}

/** The root(s): nodes nothing points at (in node order); none (a cycle) = the first node. */
export function rootsOf(spec: DiagramSpec): string[] {
  const edges = nodeEdges(spec);
  const into = new Set(edges.map((e) => e.to));
  const roots = spec.nodes.filter((n) => !into.has(n.id)).map((n) => n.id);
  return roots.length ? roots : spec.nodes.length ? [spec.nodes[0].id] : [];
}

/**
 * Depth of each node (breadth-first from the roots, edges either way once the directed walk is
 * done, so a node only reached against the arrows still gets a depth) and the first-level branch
 * each node belongs to.
 */
export function depthsOf(spec: DiagramSpec, roots = rootsOf(spec)): { depth: Map<string, number>; branch: Map<string, number> } {
  const edges = nodeEdges(spec);
  const out = new Map<string, string[]>();
  const both = new Map<string, string[]>();
  for (const e of edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    both.set(e.from, [...(both.get(e.from) ?? []), e.to]);
    both.set(e.to, [...(both.get(e.to) ?? []), e.from]);
  }
  const depth = new Map<string, number>();
  const branch = new Map<string, number>();
  let nextBranch = 0;
  const walk = (adj: Map<string, string[]>) => {
    const queue = [...depth.keys()];
    while (queue.length) {
      const id = queue.shift()!;
      for (const c of adj.get(id) ?? []) {
        if (depth.has(c)) continue;
        const d = depth.get(id)! + 1;
        depth.set(c, d);
        branch.set(c, d === 1 ? nextBranch++ : (branch.get(id) ?? 0));
        queue.push(c);
      }
    }
  };
  for (const r of roots) depth.set(r, 0);
  walk(out);
  walk(both);
  // Unconnected nodes: roots of their own.
  for (const n of spec.nodes) if (!depth.has(n.id)) depth.set(n.id, 0);
  return { depth, branch };
}

// ---------- the preset ----------

const DECISION = /\?\s*$|^(is|are|has|have|does|do|can|should|if|whether|approved|valid)\b/i;
const START = /^(start|begin|initial|\[\*\]|●)$/i;
const END = /^(end|stop|done|finish|final|exit|\(\*\)|◉)$/i;
const TERMINAL_WORD = /^(start|begin|end|stop|done|finish)\b/i;

/** Crow's-foot heads for a cardinality shorthand ("1-n" = one to many). */
export function cardinalityHeads(c: string): { tail: NonNullable<DiagramEdge["tail"]>; head: NonNullable<DiagramEdge["head"]> } | null {
  const m = /^\s*(0|1|n|m|\*|0\.\.1|1\.\.\*|0\.\.\*)\s*[-:]\s*(0|1|n|m|\*|0\.\.1|1\.\.\*|0\.\.\*)\s*$/i.exec(c);
  if (!m) return null;
  const end = (s: string): NonNullable<DiagramEdge["head"]> => {
    const x = s.toLowerCase();
    if (x === "1") return "crowfoot_one";
    if (x === "0..1") return "crowfoot_one";
    if (x === "1..*") return "crowfoot_one_or_many";
    return "crowfoot_many"; // n, m, *, 0, 0..*
  };
  return { tail: end(m[1]), head: end(m[2]) };
}

/**
 * The spec with what its type decides filled in (explicit fields win), and what was filled. A spec
 * without a type comes back unchanged.
 */
export function applyTypePreset(spec: DiagramSpec): { spec: DiagramSpec; trace: PresetTrace } {
  const trace: PresetTrace = { top: [], nodes: new Map(), edges: new Map() };
  const type = typeOf(spec);
  if (!type) return { spec, trace };
  const p = TYPE_PRESETS[type];
  const out: DiagramSpec = { ...spec };
  const setTop = <K extends keyof DiagramSpec>(k: K, v: DiagramSpec[K] | undefined) => {
    if (v === undefined || out[k] !== undefined) return;
    out[k] = v;
    trace.top.push(k);
  };
  // A swimlane process keeps its pool; grids and lanes keep the layered algorithm.
  const structured = !!(spec.grid || spec.zones?.some((z) => z.pool));
  if (!structured || p.algorithm === "layered") setTop("algorithm", p.algorithm);
  // A pool's lanes are laid out as blocks along the flow and then tiled as rows (horizontal pool) or
  // columns (vertical): the flow has to run across them, so rows need "down" and columns "right".
  // A network of sites round a core (a WAN): the hub layout, core in the middle, sites around it.
  if (type === "network" && !structured && siteHub(spec)) {
    setTop("algorithm", "radial");
    setTop("routing", "straight");
  }
  const pool = spec.zones?.find((z) => z.pool);
  setTop("direction", pool ? (pool.pool === "vertical" ? "right" : "down") : p.direction);
  setTop("routing", p.routing);
  setTop("spacing", p.spacing);
  setTop("legend", p.legend);
  setTop("titleRule", p.titleRule);
  setTop("autoIcons", p.autoIcons);
  setTop("autoEmphasis", p.autoEmphasis);

  const nodeSet = (n: DiagramNode, k: keyof DiagramNode, v: unknown) => {
    if (v === undefined || n[k] !== undefined) return n;
    trace.nodes.set(n.id, [...(trace.nodes.get(n.id) ?? []), k]);
    return { ...n, [k]: v } as DiagramNode;
  };
  const edgeSet = (e: DiagramEdge, k: keyof DiagramEdge, v: unknown) => {
    if (v === undefined || e[k] !== undefined) return e;
    trace.edges.set(e.id!, [...(trace.edges.get(e.id!) ?? []), k]);
    return { ...e, [k]: v } as DiagramEdge;
  };

  const edges = nodeEdges(spec);
  const hasIn = new Set(edges.map((e) => e.to));
  const hasOut = new Set(edges.map((e) => e.from));
  let nodes = spec.nodes;
  // Shapes that carry meaning.
  if (type === "flowchart" || type === "process") {
    nodes = nodes.map((n) => {
      if (n.icon || n.table || n.fields) return n;
      const label = (n.label ?? n.id).trim();
      if (DECISION.test(label)) return nodeSet(n, "shape", "diamond" satisfies NodeShape);
      if (TERMINAL_WORD.test(label) && (!hasIn.has(n.id) || !hasOut.has(n.id))) return nodeSet(n, "shape", "ellipse" satisfies NodeShape);
      return n;
    });
  } else if (type === "state") {
    nodes = nodes.map((n) => {
      if (n.icon || n.table || n.fields) return n;
      const label = (n.label ?? n.id).trim();
      if (START.test(label) && !hasIn.has(n.id)) return nodeSet(n, "shape", "start" satisfies NodeShape);
      if (END.test(label) && !hasOut.has(n.id)) return nodeSet(n, "shape", "end" satisfies NodeShape);
      return n;
    });
  }

  // Colours.
  const mode = spec.palette ?? p.palette;
  const accent = spec.accent ?? p.accent;
  if (mode !== "role") {
    const roots = type === "hub" && spec.nodes.length ? [hubOf(spec)] : type === "mindmap" && spec.nodes.length ? [spec.nodes[0].id] : rootsOf(spec);
    const { depth, branch } = depthsOf(spec, roots);
    // A timeline's phases: its zones in order, else one hue for all.
    const zoneIndex = new Map((spec.zones ?? []).map((z, i) => [z.id, i]));
    const colourOf = (n: DiagramNode): { fill: string; stroke: string } => {
      const d = depth.get(n.id) ?? 0;
      if (mode === "mono") return n.emphasis === "primary" ? { fill: shade(accent, 100), stroke: shade(accent, 800) } : { fill: shade(accent, 50), stroke: shade(accent, 600) };
      if (mode === "depth") {
        if (d === 0) return { fill: shade(accent, 200), stroke: shade(accent, 800) };
        if (d === 1) return { fill: shade(accent, 100), stroke: shade(accent, 700) };
        return { fill: shade(accent, 50), stroke: shade(accent, 500) };
      }
      // branch
      if (type === "timeline") {
        const i = n.zone !== undefined ? (zoneIndex.get(n.zone) ?? 0) : 0;
        const hue = zoneIndex.size ? BRANCH_HUES[i % BRANCH_HUES.length] : accent;
        return { fill: shade(hue, 50), stroke: shade(hue, 600) };
      }
      if (d === 0) return { fill: shade(accent, 800), stroke: shade(accent, 900) };
      const hue = BRANCH_HUES[(branch.get(n.id) ?? 0) % BRANCH_HUES.length];
      return d === 1 ? { fill: shade(hue, 100), stroke: shade(hue, 600) } : { fill: shade(hue, 50), stroke: shade(hue, 400) };
    };
    nodes = nodes.map((n) => {
      if (n.shape === "start" || n.shape === "end") return n;
      const c = colourOf(n);
      return nodeSet(nodeSet(n, "fill", c.fill), "color", c.stroke);
    });
    // Mind maps: the centre big and bold, first-level topics a size down, the rest smaller.
    if (type === "mindmap") {
      nodes = nodes.map((n) => {
        const d = depth.get(n.id) ?? 0;
        const sized = nodeSet(n, "fontSize", d === 0 ? 24 : d === 1 ? 18 : 15);
        return d === 0 ? nodeSet(sized, "emphasis", "primary") : sized;
      });
    }
    if (type === "hub") {
      const centre = roots[0];
      nodes = nodes.map((n) => (n.id === centre ? nodeSet(nodeSet(n, "emphasis", "primary"), "fontSize", 20) : n));
    }
    if (type === "hierarchy") nodes = nodes.map((n) => ((depth.get(n.id) ?? 0) === 0 ? nodeSet(n, "emphasis", "primary") : n));
    // Branch colours on the branch lines too (mind maps), so a branch reads as one.
    if (mode === "branch" && type !== "timeline") {
      const nodeColour = new Map(nodes.map((n) => [n.id, n.color]));
      out.edges = (spec.edges ?? []).map((e) => (e.kind || e.color ? e : edgeSet(e, "color", (depth.get(e.to) ?? 0) > 0 ? nodeColour.get(e.to) : undefined)));
    }
  }
  // Data models: cardinality -> crow's feet; sequence replies dashed.
  if (spec.edges?.length) {
    out.edges = (out.edges ?? spec.edges).map((e) => {
      let x = e;
      if (e.cardinality) {
        const h = cardinalityHeads(e.cardinality);
        if (h) x = edgeSet(edgeSet(x, "head", h.head), "tail", h.tail);
      }
      if (type === "mindmap") x = edgeSet(x, "arrow", "none");
      return x;
    });
  }
  // Timelines read in date order when every event has a `date` (data.date): ISO dates, years, "Q3 2025".
  if (type === "timeline") {
    const keys = nodes.map((n) => dateKey(n.data?.date));
    if (keys.every((k) => k !== null)) {
      const order = nodes.map((n, i) => ({ n, k: keys[i]!, i })).sort((a, b) => a.k - b.k || a.i - b.i);
      if (order.some((o, i) => o.i !== i)) {
        nodes = order.map((o) => o.n);
        trace.top.push("__order");
      }
    }
  }
  out.nodes = nodes;
  return { spec: out, trace };
}

/** A sortable number for a timeline date: a year, an ISO date, "Q3 2025", "2025-Q3", "Mar 2024"; else null. */
export function dateKey(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v < 10000 ? Date.UTC(v, 0, 1) : v;
  if (typeof v !== "string" || !v.trim()) return null;
  const t = v.trim();
  const q = /^(?:q([1-4])\s*[-/ ]?\s*(\d{4})|(\d{4})\s*[-/ ]?\s*q([1-4]))$/i.exec(t);
  if (q) {
    const year = Number(q[2] ?? q[3]);
    const quarter = Number(q[1] ?? q[4]);
    return Date.UTC(year, (quarter - 1) * 3, 1);
  }
  if (/^\d{4}$/.test(t)) return Date.UTC(Number(t), 0, 1);
  const d = Date.parse(t);
  return Number.isNaN(d) ? null : d;
}

/** The node with the most connections (the first on a tie): the centre of a hub diagram. */
export function hubOf(spec: DiagramSpec): string {
  const deg = new Map(spec.nodes.map((n) => [n.id, 0]));
  for (const e of nodeEdges(spec)) {
    deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
    deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
  }
  let best = spec.nodes[0]?.id ?? "";
  for (const n of spec.nodes) if ((deg.get(n.id) ?? 0) > (deg.get(best) ?? 0)) best = n.id;
  return best;
}

/** The spec without what the preset filled in (what the caller wrote, kept for rebuilds). */
/** Zone kinds that are segments of one network (VLANs, subnets), not sites round a core. */
const SEGMENT_KINDS = /^(network|dmz|vpc|subnet|security-group|az|cluster|namespace|tier)/;

/**
 * The core of a WAN-like network: a node outside every zone linked into 3+ different top-level site
 * zones (not VLAN / subnet segments). Null when the network is not shaped like that.
 */
export function siteHub(spec: Pick<DiagramSpec, "nodes" | "edges" | "zones">): string | null {
  const zones = spec.zones ?? [];
  const parent = new Map(zones.map((z) => [z.id, z.parent]));
  const top = (z: string | undefined): string | undefined => {
    for (let i = 0; z && parent.get(z) && i < 32; i++) z = parent.get(z);
    return z;
  };
  const sites = new Set(zones.filter((z) => !z.parent && !z.pool && !SEGMENT_KINDS.test(z.kind ?? "")).map((z) => z.id));
  if (sites.size < 3) return null;
  const zoneOf = new Map(spec.nodes.map((n) => [n.id, n.zone]));
  const siteOf = (id: string) => {
    const t = sites.has(id) ? id : top(zoneOf.get(id));
    return t && sites.has(t) ? t : undefined;
  };
  let best: string | null = null;
  let bestN = 2;
  for (const n of spec.nodes) {
    // A core outside every zone, or the core of its own site (the data centre's core switch).
    const own = n.zone ? siteOf(n.id) : undefined;
    if (n.zone && !own) continue;
    const reached = new Set<string>();
    for (const e of spec.edges ?? []) {
      const other = e.from === n.id ? e.to : e.to === n.id ? e.from : null;
      const site = other ? siteOf(other) : undefined;
      if (site && site !== own) reached.add(site);
    }
    if (reached.size > bestN) {
      best = n.id;
      bestN = reached.size;
    }
  }
  return best;
}

export function withoutPreset(spec: DiagramSpec, trace: PresetTrace): DiagramSpec {
  if (!trace.top.length && !trace.nodes.size && !trace.edges.size) return spec;
  const out: Record<string, unknown> = { ...spec };
  for (const k of trace.top) delete out[k];
  // Nodes sorted by the preset (timeline dates) are kept in that order: it is the same diagram.
  out.nodes = spec.nodes.map((n) => {
    const keys = trace.nodes.get(n.id);
    if (!keys) return n;
    const c: Record<string, unknown> = { ...n };
    for (const k of keys) delete c[k];
    return c;
  });
  if (spec.edges) {
    out.edges = spec.edges.map((e) => {
      const keys = trace.edges.get(e.id!);
      if (!keys) return e;
      const c: Record<string, unknown> = { ...e };
      for (const k of keys) delete c[k];
      return c;
    });
  }
  return out as unknown as DiagramSpec;
}

// ---------- guessing the type from a request ----------

const CUES: Record<DiagramType, RegExp[]> = {
  architecture: [/\b(architecture|aws|azure|gcp|google cloud|kubernetes|k8s|microservices?|serverless|lambda|ec2|vpc|cloud|platform|infrastructure|deployment|services? talk|backend|frontend|api gateway|load balancer|database|cdn|saas|tech stack|system design|data platform|etl|pipeline)\b/i],
  network: [/\b(network|lan|wan|vlans?|subnets?|firewall|router|switch(es)?|wi-?fi|access points?|homelab|home ?lab|opnsense|pfsense|unifi|topology|ip plan|nas|proxmox|vpn|dmz)\b/i],
  flowchart: [/\b(flow ?chart|decision( tree)?|decides?|if\/else|if-then|yes\/no|troubleshoot(ing)?|algorithm|logic|what happens (if|when)|validation|approval logic|branch(es)? on)\b/i],
  process: [/\b(swim ?lanes?|business process|bpmn|hand-?offs?|who does what|onboarding process|approval process|procurement|hiring process|departments?|responsibilit(y|ies)|raci|workflow between)\b/i],
  hierarchy: [/\b(org(ani[sz]ation(al)?)? ?chart|reports? to|reporting line|hierarchy|hierarchical|team structure|company structure|taxonomy|sitemap|site map|file tree|directory tree|breakdown structure|wbs|family tree|chain of command|parent.{0,12}child)\b/i],
  mindmap: [/\b(mind ?map|brainstorm(ing)?|ideas? (for|about|around)|topics? and sub-?topics|subtopics|study notes|concepts? (for|of) learning|key themes|explore (the )?ideas)\b/i],
  sequence: [/\b(sequence( diagram)?|request.{0,10}response|handshake|call (chain|flow)|calls? between|message flow|interaction between|step[- ]by[- ]step (calls|messages)|oauth( flow)?|token exchange|lifeline)\b/i],
  state: [/\b(state (machine|diagram|chart)|states?\b.{0,20}\btransitions?|transitions? between|statuses|status (flow|changes)|lifecycle of (an?|the) (order|ticket|issue|request|connection)|fsm|finite state)\b/i],
  erd: [/\b(erd|er diagram|entity[- ]relationship|data ?model|database schema|schema|tables? and (their )?relations|foreign keys?|entities|class diagram|domain model|columns)\b/i],
  timeline: [/\b(timeline|roadmap|milestones?|history of|chronolog(y|ical)|over the years|release plan|phases? over time|gantt|quarter(s|ly)? plan|q[1-4] 20\d\d|20\d\d.{0,20}20\d\d)\b/i],
  cycle: [/\b(cycle|lifecycle|life cycle|feedback loop|flywheel|pdca|plan[- ]do[- ]check|loop of|iterative process|continuous (improvement|delivery loop)|devops loop)\b/i],
  hub: [/\b(hub and spokes?|hub-?and-?spoke|integrations|ecosystem|stakeholders?|around (the|a|our)\b|centred on|centered on|connected to everything|partners? of)\b/i],
  concept: [/\b(concept ?map|how .{0,30} relate|relationships? between (ideas|concepts)|knowledge (map|graph)|ontology|compare|comparison|landscape of)\b/i],
};

/** More specific types win a tie with the broad architecture / network / flowchart ones. */
const PRIORITY: DiagramType[] = ["sequence", "state", "erd", "timeline", "mindmap", "hierarchy", "process", "cycle", "hub", "concept", "flowchart", "network", "architecture"];

export interface TypeGuess {
  type: DiagramType;
  /** Words of the request that point at it. */
  cues: string[];
}

/** The diagram type a request reads like (by its words), or null when nothing points anywhere. */
export function classifyRequest(text: string): TypeGuess | null {
  let best: TypeGuess | null = null;
  let bestScore = 0;
  for (const type of PRIORITY) {
    const cues: string[] = [];
    for (const re of CUES[type]) {
      const g = new RegExp(re.source, "gi");
      for (const m of text.matchAll(g)) cues.push(m[0].trim());
    }
    // Specific types count double: one "org chart" outweighs a passing "database".
    const score = new Set(cues.map((c) => c.toLowerCase())).size * (type === "architecture" || type === "network" ? 1 : 2);
    if (score > bestScore) {
      best = { type, cues: [...new Set(cues)].slice(0, 4) };
      bestScore = score;
    }
  }
  return best;
}

// ---------- guessing the feel from a request ----------

/** Style families a request can ask for; each maps to a build_diagram look and a few spec options (FEEL_GUIDE). */
export const FEELS = ["showcase", "blueprint", "netmap", "whiteboard", "handdrawn", "c4", "dark"] as const;
export type Feel = (typeof FEELS)[number];

const FEEL_CUES: Record<Feel, RegExp> = {
  blueprint: /\b(blueprint|formal|reference architecture|landing zone|official|documentation|docs?|well-architected|audit|compliance|for (the )?(wiki|confluence|runbook))\b/gi,
  netmap: /\b(wan|mpls|sd-?wan|topology|circuits?|ip addresses|ips|links? by type|link types?|core (router|switch)|branch offices?|regional (offices|sites)|sites? map|network map)\b/gi,
  whiteboard: /\b(whiteboard|grid paper|graph paper|working (diagram|view)|engineer'?s|draw\.?io|tech(nology)? (stack )?badges|stack badges|for the team|internal)\b/gi,
  handdrawn: /\b(hand-?drawn|sketch(y|ed)?|napkin|doodle|rough|scribble|workshop|explainer|braces?|payloads?|what (each|every) (call|request|message) (carries|sends)|informal)\b/gi,
  showcase: /\b(slides?|deck|presentation|keynote|pitch|showcase|marketing|polished|beautiful|for (the )?(board|execs?|customers))\b/gi,
  c4: /\b(c4( model)?|context diagram|container (diagram|view)|component (diagram|view)|software system|system context)\b/gi,
  dark: /\b(dark( mode| theme| background)?|neon|glow(ing)?|night mode|black background)\b/gi,
};

export interface FeelGuess {
  feel: Feel;
  cues: string[];
}

/** The style family a request's words point at (whiteboard, sketch, WAN, slides, ...), or null. */
export function classifyFeel(text: string): FeelGuess | null {
  let best: FeelGuess | null = null;
  // Showcase last: a specific style (dark, whiteboard) wins a tie with "for a slide".
  for (const feel of [...FEELS.filter((f) => f !== "showcase"), "showcase" as const]) {
    const cues = [...new Set([...text.matchAll(FEEL_CUES[feel])].map((m) => m[0].toLowerCase().trim()))];
    if (cues.length > (best?.cues.length ?? 0)) best = { feel, cues: cues.slice(0, 4) };
  }
  return best;
}

/** The type guide for prompts: one line per type, when to pick it and what it gives. */
export function typeGuideLines(): string[] {
  return DIAGRAM_TYPES.map((t) => `- ${t} (${TYPE_PRESETS[t].label}): ${TYPE_PRESETS[t].when} -> ${TYPE_PRESETS[t].gives}`);
}
