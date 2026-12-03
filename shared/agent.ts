// Agent control protocol: the MCP server talks to the app's control server (HTTP on 127.0.0.1),
// which runs some methods in the main process and forwards the rest to the renderer over IPC.

/** File written by the app on startup (chmod 600) so the MCP server can find and authenticate to it. */
export interface ControlInfo {
  port: number;
  key: string;
  pid: number;
  version: string;
  /** Build of the code this instance started with, and where it runs from (shared/buildId.ts). */
  build?: string | null;
  appPath?: string;
}

export const CONTROL_FILE = "control.json";

export interface RpcRequest {
  method: string;
  params?: Record<string, unknown>;
}

export type RpcResponse = { ok: true; result: unknown } | { ok: false; error: string };

/** Command forwarded from the main process to the renderer. */
export interface AgentCommand {
  id: number;
  method: string;
  params: Record<string, unknown>;
  /** Epoch ms after which the main process no longer waits for the result. */
  deadline: number;
  /** Started by the user's own click (template, import, code pane), not by an agent: no activity flash. */
  quiet?: boolean;
}

export type AgentReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** Formats the `export` tool can write, and the file extension each gets by default. */
export const AGENT_EXPORT_FORMATS = ["png", "jpg", "webp", "svg", "html", "pdf", "pptx", "drawio", "mermaid", "csv", "markdown", "doc", "excalidrawlib", "excalidraw"] as const;
export type AgentExportFormat = (typeof AGENT_EXPORT_FORMATS)[number];

export const AGENT_EXPORT_EXTENSION: Record<AgentExportFormat, string> = {
  png: "png",
  jpg: "jpg",
  webp: "webp",
  svg: "svg",
  html: "html",
  pdf: "pdf",
  pptx: "pptx",
  drawio: "drawio",
  mermaid: "mmd",
  csv: "csv",
  markdown: "md",
  // .md + .svg; exportFormatForPath still reads .md as markdown (it comes first).
  doc: "md",
  excalidrawlib: "excalidrawlib",
  excalidraw: "excalidraw",
};

export const AGENT_EXPORT_SCOPES = ["all", "selection", "frame", "frames"] as const;

/**
 * Formats with pages: with scope "frames" they write ONE file with a page (PDF), slide (PPTX) or
 * diagram page (draw.io) per frame, instead of one file per frame.
 */
export const PAGED_FORMATS = ["pdf", "pptx", "drawio"] as const;
export const isPagedFormat = (f: string): boolean => (PAGED_FORMATS as readonly string[]).includes(f);

/** Format implied by a file name (`.mmd`/`.mermaid` -> mermaid, `.md` -> markdown, `.jpeg` -> jpg). */
export function exportFormatForPath(p: string): AgentExportFormat | null {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === "jpeg") return "jpg";
  if (ext === "mermaid") return "mermaid";
  if (ext === "htm") return "html";
  if (ext === "markdown") return "markdown";
  if (ext === "dio" || ext === "xml") return "drawio";
  return (Object.keys(AGENT_EXPORT_EXTENSION) as AgentExportFormat[]).find((f) => AGENT_EXPORT_EXTENSION[f] === ext) ?? null;
}

/**
 * MCP tools that only read (plan-upgrades item 16): the only ones a read-only Ask run ("Document")
 * may call. The MCP server refuses every other tool, and lint_diagram with fix, when started with
 * MYDRAW_READ_ONLY=1 (shared/askClaude.ts mcpConfigFor).
 */
export const READ_ONLY_TOOLS = [
  "list_drawings",
  "get_scene",
  "get_selection",
  "get_element",
  "get_image",
  "get_inventory",
  "get_diagram_spec",
  "get_diagram_code",
  "get_color",
  "screenshot",
  "lint_diagram",
  "get_conventions",
  "list_rules",
  "list_data_sources",
  "list_versions",
  "compare_versions",
  "list_fonts",
  "list_palettes",
  "list_themes",
  "list_templates",
  "list_collections",
  "search_stencils",
  // View state only: a trace dims the canvas, never changes the drawing.
  "trace",
  "clear_trace",
  // Flows (item 29): reading them and playing one dims the canvas, never changes the drawing.
  "list_flows",
  "play_flow",
  // Components (item 19): reading them.
  "list_components",
  // Drafts (item 31): what a draft would change.
  "diff_draft",
] as const;

/** Why a read-only run may not make this call, or null when it may. */
export function readOnlyRefusal(tool: string, args: Record<string, unknown>): string | null {
  if (!(READ_ONLY_TOOLS as readonly string[]).includes(tool)) return `${tool} is not allowed: this run is read-only (it may only read the drawing)`;
  if (tool === "lint_diagram" && args.fix) return "lint_diagram with fix is not allowed: this run is read-only (call it without fix)";
  return null;
}
