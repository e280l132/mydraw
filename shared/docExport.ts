// "Document this diagram" (plan-upgrades item 16), pure: a Markdown document that explains a
// drawing, built from the scene graph (shared/sceneGraph.ts), the inventory (shared/inventory.ts)
// and the numbered steps. Without Claude it is a template (counts, zones, nodes, connections, steps);
// with Claude the prose of an Ask "document" run (parseDocProse) is merged into the same sections.
// Export format "doc" writes it as <stem>.md beside <stem>.svg (linkDocImage names the picture).
// Tested in tests/docExport.test.ts.
import { inventoryRows, toMarkdownTable, type InventoryRow } from "./inventory";
import { siblingPath } from "./names";
import { extractGraph, zonePath, type SceneEl, type SceneGraph } from "./sceneGraph";

/** Stand-in for the picture's file name until the .md file's name is known (main / CLI call linkDocImage). */
export const DOC_IMAGE_TOKEN = "mydraw-doc-image.svg";

/** Claude's text, sorted into the document's sections. Missing sections fall back to the template. */
export interface DocProse {
  overview?: string;
  zones?: string;
  nodes?: string;
  flows?: string;
  dependencies?: string;
  spof?: string;
  questions?: string;
  /** Sections with other headings, kept in their order at the end. */
  other: { heading: string; body: string }[];
}

export interface DocInput {
  title: string;
  graph: SceneGraph;
  rows: InventoryRow[];
  /** The diagram's steps list (build_diagram `steps`), in order; step n = steps[n - 1]. */
  steps: string[];
  /** The picture's file name, relative to the .md file (or DOC_IMAGE_TOKEN). */
  imageFile: string;
  prose?: DocProse;
}

/** Escapes Markdown in one line of label text (line breaks become spaces). */
export function mdText(v: string): string {
  return v
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([`*_[\]|~])/g, "\\$1")
    .replace(/</g, "&lt;")
    .trim();
}

/** A link target that survives spaces and brackets in the file name. */
export function mdLinkTarget(file: string): string {
  return /[\s()<>]/.test(file) ? `<${file.replace(/[<>]/g, "")}>` : file;
}

/** Puts the real picture file name in a document built with DOC_IMAGE_TOKEN. */
export function linkDocImage(markdown: string, imageFile: string): string {
  return markdown.split(`](${DOC_IMAGE_TOKEN})`).join(`](${mdLinkTarget(imageFile)})`);
}

/** The steps list rows of a built diagram (text elements marked mydrawSteps), top to bottom. */
export function stepsListOf(elements: readonly SceneEl[]): string[] {
  return elements
    .filter((e) => !e.isDeleted && e.type === "text" && e.customData?.mydrawSteps && e.customData?.mydrawStep === undefined)
    .sort((a, b) => (a.y ?? 0) - (b.y ?? 0))
    .map((e) => (e.originalText ?? e.text ?? "").trim())
    .filter(Boolean);
}

/** Everything buildDiagramDoc needs, read from scene elements. */
export function docInputFromScene(elements: readonly SceneEl[], title: string, imageFile = DOC_IMAGE_TOKEN, prose?: DocProse): DocInput {
  const graph = extractGraph(elements);
  return { title, graph, rows: inventoryRows(graph), steps: stepsListOf(elements), imageFile, ...(prose ? { prose } : {}) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SECTION_ORDER = ["overview", "zones", "nodes", "flows", "dependencies", "spof", "questions"] as const;
type ProseKey = (typeof SECTION_ORDER)[number];

/** Which section a heading Claude wrote belongs to (forgiving: keywords, any case). */
export function proseSection(heading: string): ProseKey | null {
  const h = heading.toLowerCase();
  if (/overview|summary|purpose|what (it|this) (is|shows)/.test(h)) return "overview";
  if (/single points? of failure|spof|failure|resilien|redundan|risk/.test(h)) return "spof";
  if (/open questions?|questions?|unknowns?|gaps|to clarify/.test(h)) return "questions";
  if (/depend/.test(h)) return "dependencies";
  if (/flow|connection|path|traffic|steps?/.test(h)) return "flows";
  if (/zone|boundar|network segment|tier|layer/.test(h)) return "zones";
  if (/node|component|role|service|element/.test(h)) return "nodes";
  return null;
}

/**
 * Claude's Markdown answer -> sections. `## Heading` (or #, ###) lines split it; text before the
 * first heading is the overview (unless an Overview section exists, then it goes first in it).
 * A leading level-1 title is dropped (the document has its own). Unknown sections are kept.
 */
export function parseDocProse(md: string): DocProse {
  const out: DocProse = { other: [] };
  const lines = md.replace(/\r\n?/g, "\n").replace(/^\s*```(?:markdown|md)?\n([\s\S]*?)\n```\s*$/, "$1").split("\n");
  let heading: string | null = null;
  let buf: string[] = [];
  let first = true;
  const flush = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (!body) return;
    const key = heading === null ? "overview" : proseSection(heading);
    if (key) out[key] = out[key] ? `${out[key]}\n\n${body}` : body;
    else out.other.push({ heading: heading!, body });
  };
  for (const line of lines) {
    const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m && first && m[1] === "#" && heading === null && !buf.join("").trim()) {
      first = false;
      continue; // the answer's own title
    }
    if (m) {
      flush();
      heading = m[2];
      first = false;
      continue;
    }
    if (line.trim()) first = false;
    buf.push(line);
  }
  flush();
  return out;
}

/** True when the answer had any section the document can use. */
export const hasProse = (p: DocProse | undefined): boolean => !!p && (SECTION_ORDER.some((k) => !!p[k]) || p.other.length > 0);

const ARROW: Record<string, string> = { end: "→", both: "↔", none: "—" };

/** The Markdown document. Deterministic: same input, same text. */
export function buildDiagramDoc(input: DocInput): string {
  const { graph, rows, steps, prose } = input;
  const title = input.title.trim() || "Diagram";
  const nodeName = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const out: string[] = [`# ${mdText(title)}`, "", `![${mdText(title)}](${mdLinkTarget(input.imageFile)})`, ""];
  const section = (heading: string, ...body: (string | undefined)[]) => {
    const parts = body.map((b) => b?.trim()).filter((b): b is string => !!b);
    if (!parts.length) return;
    out.push(`## ${heading}`, "", parts.join("\n\n"), "");
  };

  // Overview
  const stepCount = steps.length || new Set(graph.edges.map((e) => e.step).filter((s) => s !== undefined)).size;
  const counts = [plural(graph.nodes.length, "node"), plural(graph.zones.length, "zone"), plural(graph.edges.length, "connection"), ...(stepCount ? [plural(stepCount, "numbered step")] : [])];
  section("Overview", prose?.overview, `${prose?.overview ? "In numbers: " : "The diagram has "}${counts.join(", ")}.`);

  // Zones, each with the nodes directly inside it (nested zones are listed by path).
  if (graph.zones.length) {
    const lines: string[] = [];
    for (const z of graph.zones) {
      const members = graph.nodes.filter((n) => n.zone === z.id);
      const inner = graph.zones.filter((c) => c.parent === z.id);
      lines.push(`### ${mdText(zonePath(graph, z.id))}`, "");
      if (inner.length) lines.push(`Contains: ${inner.map((c) => mdText(c.label)).join(", ")}.`, "");
      lines.push(...(members.length ? members.map((n) => `- ${mdText(n.label)}${n.kind ? ` (${mdText(n.kind)})` : ""}`) : ["_No nodes directly inside._"]), "");
    }
    const loose = graph.nodes.filter((n) => !n.zone);
    if (loose.length) lines.push("### Outside any zone", "", ...loose.map((n) => `- ${mdText(n.label)}${n.kind ? ` (${mdText(n.kind)})` : ""}`), "");
    section("Zones", prose?.zones, lines.join("\n"));
  } else if (prose?.zones) section("Zones", prose.zones);

  // Nodes: the inventory table.
  section("Nodes", prose?.nodes, rows.length ? toMarkdownTable(rows) : "_No nodes: label shapes or use icon nodes to list them._");

  // Data flows (Claude) + the connection list, grouped by kind.
  const connection = (e: SceneGraph["edges"][number]) =>
    `- ${e.step !== undefined ? `**${e.step}.** ` : ""}${mdText(nodeName.get(e.from) ?? e.from)} ${ARROW[e.arrow]} ${mdText(nodeName.get(e.to) ?? e.to)}${e.label ? `: ${mdText(e.label)}` : ""}${e.dashed ? " _(dashed)_" : ""}`;
  const byStep = (a: SceneGraph["edges"][number], b: SceneGraph["edges"][number]) => (a.step ?? Infinity) - (b.step ?? Infinity);
  let connections = "";
  if (graph.edges.length) {
    const kinds = [...new Set(graph.edges.map((e) => e.kind ?? ""))];
    if (kinds.length === 1 && !kinds[0]) connections = [...graph.edges].sort(byStep).map(connection).join("\n");
    else {
      const named = kinds.filter(Boolean).sort((a, b) => a.localeCompare(b));
      connections = [...named, ...(kinds.includes("") ? [""] : [])]
        .map((k) => [`### ${k ? mdText(k) : "Other"}`, "", ...graph.edges.filter((e) => (e.kind ?? "") === k).sort(byStep).map(connection)].join("\n"))
        .join("\n\n");
    }
  }
  section("Data flows", prose?.flows);
  section("Connections", connections);

  // Steps: the steps list, else the numbered arrows.
  const stepLines = steps.length
    ? steps.map((s, i) => `${i + 1}. ${mdText(s)}`)
    : graph.edges
        .filter((e) => e.step !== undefined)
        .sort(byStep)
        .map((e) => `${e.step}. ${mdText(nodeName.get(e.from) ?? e.from)} ${ARROW[e.arrow]} ${mdText(nodeName.get(e.to) ?? e.to)}${e.label ? `: ${mdText(e.label)}` : ""}`);
  section("Steps", stepLines.join("\n"));

  section("Dependencies", prose?.dependencies);
  section("Single points of failure", prose?.spof);
  section("Open questions", prose?.questions);
  for (const o of prose?.other ?? []) section(mdText(o.heading), o.body);

  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/** Document of the given scene elements (template, or with Claude's prose). */
export function docFromScene(elements: readonly SceneEl[], title: string, prose?: DocProse, imageFile = DOC_IMAGE_TOKEN): string {
  const input = docInputFromScene(elements, title, imageFile, prose);
  if (!input.graph.nodes.length) throw new Error("no nodes to document: the document needs labelled shapes or icon nodes");
  return buildDiagramDoc(input);
}

/**
 * The two files of a document written at `mdPath`: the Markdown (picture linked by its file name)
 * and the SVG beside it (<stem>.svg). Throws when both would be the same file.
 */
export function docFiles(mdPath: string, markdown: string, svg: string): { md: { path: string; text: string }; svg: { path: string; text: string } } {
  const svgPath = siblingPath(mdPath, "svg");
  if (svgPath === mdPath) throw new Error("the document needs a file name that does not end in .svg");
  const svgName = svgPath.split(/[\\/]/).pop() ?? svgPath;
  return { md: { path: mdPath, text: linkDocImage(markdown, svgName) }, svg: { path: svgPath, text: svg } };
}
