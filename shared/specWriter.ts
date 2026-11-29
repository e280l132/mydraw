// Diagram-as-code (plan-upgrades item 14): a stored DiagramSpec written as code, for the code pane and
// MCP get_diagram_code. YAML is the import_diagram YAML (shared/importers.ts `yamlToSpec` with exact ids
// reads it back); Mermaid is a flowchart (shared/mermaid.ts reads it back, zones as subgraphs). Pure.
import { stringify } from "yaml";
import type { DiagramSpec } from "./diagram";

type Loose = Record<string, unknown>;

/** Fields normalizeSpec fills in that the code should not repeat. */
const NODE_DEFAULTS = new Set(["id"]);
const EDGE_SKIP = new Set(["id", "from", "to", "label"]);

const clean = (o: Loose): Loose => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length) && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v as Loose).length)));

/** The spec as the import YAML: options first, then zones, nodes (by id) and edges ("a -> b: label"). */
export function specToYaml(spec: DiagramSpec): string {
  const { nodes, edges, zones, x: _x, y: _y, origin: _o, ...options } = spec as DiagramSpec & Loose;
  void _x;
  void _y;
  void _o;
  const doc: Loose = clean(options as Loose);
  if (zones?.length) {
    doc.zones = Object.fromEntries(
      zones.filter((z) => !(z as unknown as Loose).grid).map((z) => {
        const { id, label, ...rest } = z as Loose & { id: string; label?: string };
        const r = clean(rest);
        return [id, Object.keys(r).length ? { label: label ?? id, ...r } : (label ?? id)];
      }),
    );
  }
  doc.nodes = Object.fromEntries(
    nodes.map((n) => {
      const rest = clean(Object.fromEntries(Object.entries(n as unknown as Loose).filter(([k]) => !NODE_DEFAULTS.has(k) && k !== "label")));
      const label = n.label ?? n.id;
      return [n.id, Object.keys(rest).length ? { label, ...rest } : label];
    }),
  );
  if (edges?.length) {
    doc.edges = edges.map((e) => {
      const rest = clean(Object.fromEntries(Object.entries(e as unknown as Loose).filter(([k]) => !EDGE_SKIP.has(k))));
      // An id with ":" would be read as the start of a label in the short form.
      const plain = !Object.keys(rest).length && !/[:]/.test(e.from) && !/[:]/.test(e.to) && !/[:\n]/.test(e.label ?? "");
      if (plain) return `${e.from} -> ${e.to}${e.label ? `: ${e.label}` : ""}`;
      return { from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}), ...rest };
    });
  }
  return stringify(doc, { lineWidth: 0 });
}

/** A Mermaid id: letters, digits and _ only. */
const mid = (id: string, used: Map<string, string>): string => {
  const hit = used.get(id);
  if (hit) return hit;
  let base = id.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "n";
  if (/^\d/.test(base) || /^(end|subgraph|graph|flowchart|style|class|click|direction)$/i.test(base)) base = `n_${base}`;
  let out = base;
  for (let i = 2; [...used.values()].includes(out); i++) out = `${base}_${i}`;
  used.set(id, out);
  return out;
};
const quote = (s: string) => `"${s.replace(/"/g, "#quot;").replace(/\n/g, "<br/>")}"`;

const SHAPES: Record<string, [string, string]> = { ellipse: ["([", "])"], diamond: ["{", "}"], cylinder: ["[(", ")]"], hexagon: ["{{", "}}"], rounded: ["(", ")"] };

/** The spec as a Mermaid flowchart (zones = subgraphs). Ids that are not Mermaid-safe are rewritten. */
export function specToMermaid(spec: DiagramSpec): string {
  const used = new Map<string, string>();
  const dir = spec.direction === "down" ? "TD" : spec.direction === "up" ? "BT" : spec.direction === "left" ? "RL" : "LR";
  const lines = [`flowchart ${dir}`];
  const node = (n: DiagramSpec["nodes"][number], pad: string) => {
    const [a, b] = SHAPES[(n as unknown as Loose).shape as string] ?? ["[", "]"];
    lines.push(`${pad}${mid(n.id, used)}${a}${quote(n.label ?? n.id)}${b}`);
  };
  const zones = (spec.zones ?? []).filter((z) => !(z as unknown as Loose).grid);
  const write = (parent: string | undefined, pad: string) => {
    for (const z of zones.filter((x) => x.parent === parent)) {
      lines.push(`${pad}subgraph ${mid(z.id, used)}[${quote(z.label ?? z.id)}]`);
      for (const n of spec.nodes.filter((x) => x.zone === z.id)) node(n, `${pad}  `);
      write(z.id, `${pad}  `);
      lines.push(`${pad}end`);
    }
  };
  for (const n of spec.nodes.filter((x) => !x.zone || !zones.some((z) => z.id === x.zone))) node(n, "  ");
  write(undefined, "  ");
  for (const e of spec.edges ?? []) {
    const arrow = (e as unknown as Loose).arrow === "none" ? "---" : (e as unknown as Loose).arrow === "both" ? "<-->" : "-->";
    lines.push(`  ${mid(e.from, used)} ${arrow}${e.label ? `|${quote(e.label)}|` : ""} ${mid(e.to, used)}`);
  }
  return `${lines.join("\n")}\n`;
}
