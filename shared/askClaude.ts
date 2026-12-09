// Ask Claude box (Phase 10), pure parts: the request the renderer sends, the prompts, the
// `claude -p` arguments, the MCP config that points Claude at THIS app, and the parser for
// `--output-format stream-json` lines. The process itself runs in app/src/askClaude.ts, the panel is
// web/src/AskClaude.tsx. Tested in tests/askClaude.test.ts.
import { conventionsFor } from "./conventions";
import { exemplarForType, exemplarText } from "./exemplars";
import { classifyFeel, classifyRequest, isInfraType, TYPE_PRESETS, type TypeGuess } from "./diagramTypes";
import { helpForQuestion, isHowToQuestion } from "./helpTopics";
import { READ_ONLY_TOOLS } from "./agent";
import { ARCHITECTURE_GUIDE, DESIGN_GUIDE, DOCUMENT_RECIPE, IMAGE_RECIPE, POLISH_RECIPE, TIDY_RECIPE, TYPE_GUIDE } from "./recipes";
import { besideImage, imageUserMessage, normalizeAskImage, type AskImage } from "./imageInput";

/** Model aliases `claude --model` accepts. Default Sonnet: fast and cheap for drawing edits. */
export const ASK_MODELS = ["sonnet", "opus", "haiku"] as const;
export type AskModel = (typeof ASK_MODELS)[number];
export const DEFAULT_ASK_MODEL: AskModel = "sonnet";
export const ASK_MODEL_LABELS: Record<AskModel, string> = { sonnet: "Sonnet", opus: "Opus", haiku: "Haiku" };

export interface AskSettings {
  model: AskModel;
  /** Flash the elements Claude (Ask box or any MCP client) changes. */
  showActivity: boolean;
  /** Scroll / zoom to each change as Claude makes it. */
  follow: boolean;
  /** How long a change stays highlighted (see HIGHLIGHT_MS); "sticky" = until the user clicks or presses Esc. */
  highlight: HighlightTime;
}

export const HIGHLIGHTS = ["short", "normal", "long", "sticky"] as const;
export type HighlightTime = (typeof HIGHLIGHTS)[number];
/** Milliseconds each highlight stays (sticky: until a click or Esc). */
export const HIGHLIGHT_MS: Record<HighlightTime, number> = { short: 1500, normal: 4000, long: 10000, sticky: Infinity };
export const HIGHLIGHT_LABELS: Record<HighlightTime, string> = { short: "1.5 s", normal: "4 s", long: "10 s", sticky: "Until click" };

export const DEFAULT_ASK_SETTINGS: AskSettings = { model: DEFAULT_ASK_MODEL, showActivity: true, follow: false, highlight: "normal" };

export function normalizeAskSettings(raw: unknown, base: AskSettings = DEFAULT_ASK_SETTINGS): AskSettings {
  const out = { ...DEFAULT_ASK_SETTINGS, ...base };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (ASK_MODELS.includes(r.model as AskModel)) out.model = r.model as AskModel;
  if (typeof r.showActivity === "boolean") out.showActivity = r.showActivity;
  if (typeof r.follow === "boolean") out.follow = r.follow;
  if (HIGHLIGHTS.includes(r.highlight as HighlightTime)) out.highlight = r.highlight as HighlightTime;
  return out;
}

export const MAX_PROMPT = 8000;
export const MAX_SELECTION = 500;

/** What the panel asks for. `prompt` is the question (ask) or what matters most (tidy / polish, optional). */
export interface AskRequest {
  /**
   * ask = the typed request; tidy = TIDY_RECIPE; polish = POLISH_RECIPE (restyle, no moves);
   * document = DOCUMENT_RECIPE (read-only: Claude explains the drawing in Markdown, the app writes the file);
   * image = IMAGE_RECIPE (item 17: rebuild the attached picture as an editable diagram).
   */
  mode: "ask" | "tidy" | "polish" | "document" | "image";
  prompt: string;
  /** The drawing: tab id (the MCP `drawing` parameter) and its title. */
  drawing: { id: string; title: string };
  /** Selected element ids; empty = the whole drawing. */
  selection: string[];
  /** Tidy only: keep the current arrangement (no whole-drawing auto_layout). */
  keep: boolean;
  model: AskModel;
  /** Session id of the previous run in this box: the request continues that conversation (`claude --resume`). */
  resume?: string;
  /** Ask only: reply with an outline first and change nothing (the user answers "build it" in a follow-up). */
  plan?: boolean;
  /** Propose as draft (item 31): `drawing` is a draft tab of this drawing; the changes stay in the draft. */
  draftOf?: { id: string; title: string };
  /**
   * A picture sent with the message (item 17): mode image rebuilds it; an ask can carry one too.
   * Sent as an image content block (`--input-format=stream-json`, see shared/imageInput.ts).
   */
  image?: AskImage;
  /**
   * Set by main for the app's check round (never from the renderer): the user message is this text
   * instead of the mode's recipe, in the resumed session.
   */
  followUp?: string;
}

/** Session ids as claude prints them (uuids); anything else is ignored. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,79}$/;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Validates a request from the renderer; throws on anything unusable. */
export function normalizeAskRequest(raw: unknown): AskRequest {
  if (!raw || typeof raw !== "object") throw new Error("invalid request");
  const r = raw as Record<string, unknown>;
  const mode = r.mode === "tidy" || r.mode === "ask" || r.mode === "polish" || r.mode === "document" || r.mode === "image" ? r.mode : null;
  if (!mode) throw new Error("invalid request");
  const image = (mode === "ask" || mode === "image") && r.image ? normalizeAskImage(r.image) : undefined;
  if (mode === "image" && !image) throw new Error("Paste, drop or pick a picture first.");
  const prompt = str(r.prompt, MAX_PROMPT).trim();
  if (mode === "ask" && !prompt) throw new Error("Type what you want Claude to do first.");
  const d = (r.drawing ?? {}) as Record<string, unknown>;
  const id = str(d.id, 200);
  if (!id) throw new Error("No drawing is open.");
  const selection = Array.isArray(r.selection) ? r.selection.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 200).slice(0, MAX_SELECTION) : [];
  const resume = typeof r.resume === "string" && SESSION_ID.test(r.resume) ? r.resume : undefined;
  return {
    mode,
    prompt,
    drawing: { id, title: str(d.title, 200) },
    selection,
    keep: r.keep === true,
    model: normalizeAskSettings({ model: r.model }).model,
    ...(resume ? { resume } : {}),
    ...(mode === "ask" && r.plan === true ? { plan: true } : {}),
    ...(mode !== "document" && r.draftOf && typeof r.draftOf === "object" && str((r.draftOf as Record<string, unknown>).id, 200)
      ? { draftOf: { id: str((r.draftOf as Record<string, unknown>).id, 200), title: str((r.draftOf as Record<string, unknown>).title, 200) } }
      : {}),
    ...(image ? { image } : {}),
  };
}

const quote = (s: string) => JSON.stringify(s);

function scopeLine(req: AskRequest): string {
  if (!req.selection.length) return "The user has nothing selected: the request is about the whole drawing.";
  return `The user has ${req.selection.length} element${req.selection.length === 1 ? "" : "s"} selected; work on those (and what belongs to them: labels, groups, zone contents) unless the request says otherwise. Selected ids: ${req.selection.join(", ")}.`;
}

/** Appended to Claude Code's system prompt: where it runs and the rules for working in the app. */
export function askSystemPrompt(req: AskRequest): string {
  if (req.mode === "document") {
    return [
      "You are running inside the mydraw app (a local Excalidraw editor), started from its Ask Claude box to document a drawing. The user cannot answer questions during this run.",
      `Work only with the mydraw MCP tools, on the drawing ${quote(req.drawing.id)}${req.drawing.title ? ` (titled ${quote(req.drawing.title)})` : ""}: pass drawing: ${quote(req.drawing.id)} on every call.`,
      scopeLine(req).replace("work on those", "document those"),
      "READ-ONLY RUN: only read the drawing (get_scene, get_inventory, get_diagram_spec, get_diagram_code, screenshot, lint_diagram without fix). Never change, select, zoom, save or export anything; the app refuses such calls. The app writes the document file from your answer.",
      "Your final answer is the document's text: Markdown with the level-2 sections the request lists, nothing before or after them.",
    ].join("\n");
  }
  return [
    "You are running inside the mydraw app (a local Excalidraw editor), started from its Ask Claude box. The user watches the drawing change live and cannot answer follow-up questions during this run.",
    `Work only with the mydraw MCP tools, on the drawing ${quote(req.drawing.id)}${req.drawing.title ? ` (titled ${quote(req.drawing.title)})` : ""}: pass drawing: ${quote(req.drawing.id)} on every call. Do not touch other drawings.`,
    req.mode === "image" ? "The request is about the attached picture: rebuild it beside what is in the drawing; leave the existing elements as they are." : scopeLine(req),
    ...(req.mode === "ask" && req.image ? ["The user attached a picture to the message (a sketch, photo or screenshot): use it to answer the request."] : []),
    ...(req.draftOf
      ? [
          `PROPOSE AS DRAFT: ${quote(req.drawing.id)} is a draft of the drawing ${quote(req.draftOf.id)}${req.draftOf.title ? ` (${quote(req.draftOf.title)})` : ""}, opened for this request. Make every change in the draft (drawing: ${quote(req.drawing.id)}); the user reviews it (Diff) and applies or discards it. Never edit the drawing itself and never call apply_draft or discard_draft.`,
        ]
      : []),
    "Look before you change: get_scene (and screenshot when the layout matters). Each tool call is one undo step for the user, so prefer a few well-aimed calls over many tiny ones.",
    "Do not save, export, copy to the clipboard, open or create drawings, or change the stencil library, themes or presets unless the user asked for exactly that.",
    "If the request is unclear, make the smallest reasonable change and say what you assumed. Finish with 1-3 short plain sentences for the user (no headings, no lists): what you changed, or why you changed nothing.",
    ...typeLines(req),
    "Make every diagram you build or touch look good as what it is: the right type and layout first, then a clear title, emphasis on what matters and a look chosen for the audience. Follow this guide:",
    DESIGN_GUIDE,
    ...(infraLikely(req) ? ["", ARCHITECTURE_GUIDE] : []),
    ...exampleLines(req),
    ...domainLines(req),
    ...howToLines(req),
    ...(req.resume ? ["This continues the conversation in the Ask box: the user's new message refers to what you did or proposed before. Look at the drawing again (get_scene) before changing it: the user may have edited it meanwhile."] : []),
    ...(req.plan
      ? [
          "PLAN FIRST: do not change the drawing in this turn (reading it is fine). Reply with a short outline the user can check: the diagram type and layout you chose (and why, in a few words), the zones and how they nest, the nodes per zone, the main flow(s) and arrow kinds, and the look, in at most about 12 short lines (plain lines, no headings). End by asking whether to build it or what to change. The user's next message in this box continues from your outline.",
        ]
      : []),
  ].join("\n");
}

/** The diagram type the request reads like (from its words, then the drawing's title), or null. */
export function requestType(req: Pick<AskRequest, "prompt" | "drawing" | "mode">): TypeGuess | null {
  if (req.mode !== "ask" && req.mode !== "image") return null;
  return classifyRequest(req.prompt) ?? classifyRequest(req.drawing.title);
}

/** Whether the architecture rules go into the prompt: the request reads like one, or like nothing in particular. */
function infraLikely(req: AskRequest): boolean {
  const guess = requestType(req);
  return !guess || isInfraType(guess.type);
}

/**
 * Ask and image runs: what kind of diagram to draw (the type guide), the guess from the request's
 * words, and how to treat a diagram that is already there (keep its type unless the request changes
 * what it is).
 */
function typeLines(req: AskRequest): string[] {
  if (req.mode !== "ask" && req.mode !== "image") return [];
  const guess = requestType(req);
  return [
    TYPE_GUIDE,
    guess
      ? `The request reads like a ${guess.type} diagram (${TYPE_PRESETS[guess.type].label}; from the words ${guess.cues.map((c) => JSON.stringify(c)).join(", ")}): a guess from the wording, so confirm it or choose a better type.`
      : "Nothing in the request's wording names a diagram type: choose the one that fits what the reader must understand.",
    feelLine(req),
    "Changing a diagram that is already there: get_diagram_spec shows its `type` (none = architecture). Keep the type for small edits; when the request changes what the diagram IS (it now shows a hierarchy, a sequence of calls, a timeline; it grew too wide or too tangled for its layout), change `type` / `algorithm` / `direction` in the spec and rebuild with build_diagram {replace}. A drawing not built by build_diagram: auto_layout with the fitting algorithm (orgchart, mindmap, radial, circle, timeline, layered + direction).",
  ];
}

/** The feel the request's words point at (design guide "Feel"), as a guess Claude confirms. */
function feelLine(req: AskRequest): string {
  const feel = classifyFeel(`${req.prompt}\n${req.drawing.title}`);
  return feel
    ? `Its feel reads like ${feel.feel} (from the words ${feel.cues.map((c) => JSON.stringify(c)).join(", ")}): follow that family in the design guide's Feel step unless the drawing already has a look to keep.`
    : "No feel is named: use the showcase feel for a new diagram, or keep the look a drawing already has.";
}

/** Ask and image runs: the example spec for the request's type (shared/exemplars.ts); more from get_examples. */
function exampleLines(req: AskRequest): string[] {
  if (req.mode !== "ask" && req.mode !== "image") return [];
  const text = `${req.prompt}\n${req.drawing.title}`;
  const guess = requestType(req);
  const ex = guess ? exemplarForType(guess.type, text) : null;
  return ex ? ["", exemplarText(ex), "(More examples, one per type: get_examples {type}.)"] : ["", "(Example specs, one per type: get_examples {type}.)"];
}

/** A "how do I …?" question: mydraw's own help on it, so Claude explains the app (menus, keys) and can offer to do it. */
function howToLines(req: AskRequest): string[] {
  if (req.mode !== "ask" || !isHowToQuestion(req.prompt)) return [];
  const help = helpForQuestion(req.prompt);
  return help
    ? ["", "The user may be asking how to do something in mydraw itself. If so, answer from mydraw's help below (name the menu path or shortcut), and do it for them only if they asked you to. mydraw help:", help]
    : [];
}

/** Conventions of the domains the request (or the drawing's title) is about: AWS, Kubernetes, networks, ... */
function domainLines(req: AskRequest): string[] {
  if (req.mode !== "ask" || !infraLikely(req)) return [];
  const text = conventionsFor(`${req.prompt}\n${req.drawing.title}`);
  return text ? ["", text, "(More domains: the get_conventions tool.)"] : ["", "Domain conventions (AWS, Azure, GCP, Kubernetes, networks, flows) are available from the get_conventions tool when the drawing is about one of them."];
}

/** The user message for `claude -p`. */
export function askPrompt(req: AskRequest): string {
  if (req.followUp) return req.followUp;
  if (req.mode === "ask") return req.prompt;
  if (req.mode === "image") {
    const focus = req.prompt ? `, with the focus on: ${req.prompt}` : "";
    return IMAGE_RECIPE(quote(req.drawing.id), focus, { attached: !!req.image, id: req.image?.sourceId, at: besideImage(req.image?.bounds) });
  }
  if (req.mode === "document") {
    const focus = [req.prompt ? `, with the focus on: ${req.prompt}` : "", req.selection.length ? ` (only the selected part: ids ${req.selection.join(", ")})` : ""].join("");
    return DOCUMENT_RECIPE(quote(req.drawing.id), focus);
  }
  if (req.mode === "polish") {
    const focus = [req.prompt ? `, with the focus on: ${req.prompt}` : "", req.selection.length ? ` (only the selected elements: ids ${req.selection.join(", ")}; leave the rest as it is)` : ""].join("");
    return POLISH_RECIPE(quote(req.drawing.id), focus);
  }
  const focus = [req.prompt ? `, with the focus on: ${req.prompt}` : "", req.selection.length ? ` (only the selected part: ids ${req.selection.join(", ")}; leave the rest where it is)` : ""].join("");
  return TIDY_RECIPE(quote(req.drawing.id), focus, req.keep || req.selection.length > 0);
}

/**
 * What `claude -p` reads on stdin: the prompt as plain text, or (with a picture) one stream-json user
 * message carrying the text and an image content block.
 */
export function askStdin(req: AskRequest): string {
  const text = askPrompt(req);
  return req.image ? imageUserMessage(text, req.image) : text;
}

/** MCP tools Claude may not call from the box: they change app-wide data, not the drawing. */
export const ASK_DISALLOWED_TOOLS = ["delete_stencil", "delete_style_preset", "delete_theme", "add_stencil_file"].map((t) => `mcp__mydraw__${t}`);
/** A run proposing a draft may not apply or discard it: the user decides. */
export const ASK_DRAFT_DISALLOWED_TOOLS = ["apply_draft", "discard_draft"].map((t) => `mcp__mydraw__${t}`);
/** Tidy and Polish also may not edit raw elements or replace the scene: those leave arrows unbound and badges behind. */
export const ASK_RECIPE_DISALLOWED_TOOLS = ["raw_update", "set_scene"].map((t) => `mcp__mydraw__${t}`);

export interface McpLaunch {
  /** The Electron binary (run in Node mode). */
  execPath: string;
  /** The MCP server script: Resources/mcp/index.js (packaged) or <checkout>/mcp/dist/index.js. */
  script: string;
  /** The app's userData folder, so the server finds THIS app's control.json. */
  userData: string;
  /** Document runs: the server refuses every tool that changes something (MYDRAW_READ_ONLY). */
  readOnly?: boolean;
}

/** `--mcp-config` JSON: one server named mydraw, run by the app's own binary in Node mode, never launching another app. */
export function mcpConfigFor(l: McpLaunch): string {
  return JSON.stringify({
    mcpServers: {
      mydraw: { type: "stdio", command: l.execPath, args: [l.script], env: { ELECTRON_RUN_AS_NODE: "1", MYDRAW_USER_DATA: l.userData, MYDRAW_NO_LAUNCH: "1", ...(l.readOnly ? { MYDRAW_READ_ONLY: "1" } : {}) } },
    },
  });
}

/**
 * Arguments for `claude`. The prompt goes in on stdin: several of these options take a list of
 * values and would swallow a trailing positional prompt.
 */
export function claudeArgs(req: AskRequest, mcpConfig: string): string[] {
  return [
    "-p",
    "--output-format=stream-json",
    "--verbose",
    // A picture goes in as an image content block inside a stream-json user message (askStdin).
    ...(req.image ? ["--input-format=stream-json"] : []),
    `--model=${req.model}`,
    `--mcp-config=${mcpConfig}`,
    "--strict-mcp-config",
    // No built-in tools (files, shell, web): the box only edits the drawing.
    "--tools=",
    // Document runs only read: just the read tools are allowed (and the server refuses the rest too).
    req.mode === "document" ? `--allowedTools=${READ_ONLY_TOOLS.map((t) => `mcp__mydraw__${t}`).join(",")}` : "--allowedTools=mcp__mydraw",
    `--disallowedTools=${[...ASK_DISALLOWED_TOOLS, ...(req.mode === "ask" ? [] : ASK_RECIPE_DISALLOWED_TOOLS), ...(req.draftOf ? ASK_DRAFT_DISALLOWED_TOOLS : [])].join(",")}`,
    `--append-system-prompt=${askSystemPrompt(req)}`,
    // Sessions are kept (in Claude Code's own store, under the box's working folder) so a follow-up
    // in the box can continue the conversation.
    ...(req.resume ? [`--resume=${req.resume}`] : []),
  ];
}

// ---------- the stream ----------

/** What the panel shows while Claude works. */
export type AskEvent =
  | { type: "started"; runId: number; mode: AskRequest["mode"]; model: AskModel }
  | { type: "init"; runId: number; model: string; mcp: "connected" | "failed" | "missing"; sessionId?: string }
  | { type: "tool"; runId: number; id: string; name: string; label: string }
  | { type: "toolError"; runId: number; id: string; message: string }
  | { type: "toolDone"; runId: number; id: string }
  | { type: "text"; runId: number; text: string }
  | { type: "done"; runId: number; ok: boolean; text: string; tools: number; costUsd?: number; seconds?: number; sessionId?: string }
  | { type: "error"; runId: number; message: string; noClaude?: boolean }
  | { type: "cancelled"; runId: number };

/** One tool call as the user should read it. */
const TOOL_LABELS: Record<string, string> = {
  list_drawings: "Finding the drawing",
  get_scene: "Reading the drawing",
  get_selection: "Reading the selection",
  get_element: "Reading an element",
  screenshot: "Looking at the drawing",
  add_elements: "Adding shapes",
  update_elements: "Changing elements",
  delete_elements: "Deleting elements",
  move: "Moving",
  connect: "Connecting",
  place_stencil: "Placing an icon",
  search_stencils: "Searching icons",
  build_diagram: "Building a diagram",
  get_image: "Reading the picture",
  clean_up_sketch: "Cleaning up the sketch",
  auto_layout: "Laying out",
  tidy: "Tidying",
  align: "Aligning",
  distribute: "Spacing evenly",
  route_around: "Re-routing arrows",
  lint_diagram: "Checking the diagram",
  zoom_to_fit: "Zooming to fit",
  create_zone: "Making a zone",
  add_legend: "Adding a legend",
  recolor: "Recoloring",
  apply_theme: "Applying a theme",
  apply_style_preset: "Applying a style",
  group: "Grouping",
  ungroup: "Ungrouping",
  select: "Selecting",
  undo: "Undoing",
  redo: "Redoing",
};

export function toolLabel(name: string): string {
  const short = name.replace(/^mcp__mydraw__/, "");
  return TOOL_LABELS[short] ?? short.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (isObj(c) && typeof c.text === "string" ? c.text : "")).join(" ");
  return "";
}

/** Events in one stream-json line (none for lines the panel doesn't need, or non-JSON noise). */
export function parseStreamLine(line: string, runId: number): AskEvent[] {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return [];
  }
  if (!isObj(msg)) return [];
  const out: AskEvent[] = [];
  if (msg.type === "system" && msg.subtype === "init") {
    const servers = Array.isArray(msg.mcp_servers) ? msg.mcp_servers.filter(isObj) : [];
    const mine = servers.find((s) => s.name === "mydraw");
    out.push({
      type: "init",
      runId,
      model: typeof msg.model === "string" ? msg.model : "",
      mcp: !mine ? "missing" : mine.status === "connected" ? "connected" : "failed",
      ...(typeof msg.session_id === "string" && SESSION_ID.test(msg.session_id) ? { sessionId: msg.session_id } : {}),
    });
  } else if (msg.type === "assistant" && isObj(msg.message) && Array.isArray(msg.message.content)) {
    for (const c of msg.message.content) {
      if (!isObj(c)) continue;
      if (c.type === "text" && typeof c.text === "string" && c.text.trim()) out.push({ type: "text", runId, text: c.text.trim() });
      else if (c.type === "tool_use" && typeof c.name === "string") out.push({ type: "tool", runId, id: String(c.id ?? ""), name: c.name, label: toolLabel(c.name) });
    }
  } else if (msg.type === "user" && isObj(msg.message) && Array.isArray(msg.message.content)) {
    for (const c of msg.message.content) {
      if (!isObj(c) || c.type !== "tool_result") continue;
      if (c.is_error === true) out.push({ type: "toolError", runId, id: String(c.tool_use_id ?? ""), message: resultText(c.content).trim().slice(0, 300) });
      else out.push({ type: "toolDone", runId, id: String(c.tool_use_id ?? "") });
    }
  } else if (msg.type === "result") {
    const ok = msg.is_error !== true && (msg.subtype === undefined || msg.subtype === "success");
    const text = typeof msg.result === "string" ? msg.result.trim() : ok ? "" : String(msg.subtype ?? "error").replace(/_/g, " ");
    out.push({
      type: "done",
      runId,
      ok,
      text,
      tools: 0,
      ...(typeof msg.total_cost_usd === "number" ? { costUsd: msg.total_cost_usd } : {}),
      ...(typeof msg.duration_ms === "number" ? { seconds: Math.round(msg.duration_ms / 1000) } : {}),
      ...(typeof msg.session_id === "string" && SESSION_ID.test(msg.session_id) ? { sessionId: msg.session_id } : {}),
    });
  }
  return out;
}

/** The last lines of stderr, for an error message when claude exits without a result. */
export function stderrSummary(stderr: string): string {
  const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.slice(-3).join(" ").slice(0, 400);
}

// ---------- the app's check round ----------

/** Lint / design rules whose findings the check round sends back (besides every warning). */
export const CHECK_INFO_RULES: readonly string[] = ["design-title", "design-legend", "design-hierarchy", "design-plain"];
/** At most this many findings go back to Claude. */
export const MAX_CHECK_ISSUES = 8;

/** Did a run change the drawing? (a tool outside the read-only list was called). */
export function changedDrawing(toolNames: readonly string[], readOnly: readonly string[]): boolean {
  return toolNames.some((n) => {
    const t = n.replace(/^mcp__mydraw__/, "");
    return n.startsWith("mcp__mydraw__") && !readOnly.includes(t) && t !== "zoom_to_fit" && t !== "select";
  });
}

/** Did a run build (or rebuild) a diagram with build_diagram? */
export function builtDiagram(toolNames: readonly string[]): boolean {
  return toolNames.some((n) => n === "mcp__mydraw__build_diagram");
}

/** Whether a finished run gets the app's check round. */
export function wantsCheck(req: AskRequest, ok: boolean, changed: boolean): boolean {
  return ok && changed && !req.followUp && !req.plan && req.mode !== "document";
}

export interface CheckIssue {
  rule: string;
  severity: string;
  id: string;
  label?: string;
  message: string;
}

/**
 * The findings worth another round: every warning and the design rules above; with a selection,
 * only findings on selected elements. Messages, one per line.
 */
export function checkFindings(issues: readonly CheckIssue[], selection: readonly string[]): string[] {
  const sel = new Set(selection);
  return issues
    .filter((i) => i.severity === "warning" || CHECK_INFO_RULES.includes(i.rule))
    .filter((i) => !sel.size || sel.has(i.id))
    .slice(0, MAX_CHECK_ISSUES)
    .map((i) => `- ${i.rule} on ${i.label ? `"${i.label}" ` : ""}(${i.id}): ${i.message}`);
}

/** The check round's message to Claude. */
export function checkPrompt(findings: readonly string[]): string {
  return [
    findings.length ? "The mydraw app checked the drawing after your changes (lint_diagram with its design rules) and found:" : "The mydraw app checked the drawing after your changes: lint_diagram found nothing to fix.",
    ...findings,
    "Take a screenshot and look at it as the reader would: does the KIND of diagram and its layout fit the request (a hierarchy top down, a sequence of calls as lifelines, a cycle round a ring, a mind map from its centre, a flow in one direction)? Is the one thing that matters readable at a glance? If not, change `type` / `algorithm` / `direction` in the spec and rebuild once with build_diagram {replace}.",
    findings.length
      ? "Fix the findings within what the request allows (a rebuild from the spec with build_diagram {replace} is fine for a diagram you built), then screenshot again to confirm. If one should stay as it is, say why in a few words. Finish with one short sentence on what you fixed."
      : "If it already fits, change nothing. Finish with one short sentence: what you changed, or that it fits.",
  ].join("\n");
}

// ---------- model advice ----------

const BIG_TOPIC = /\b(architecture|aws|azure|gcp|google cloud|kubernetes|k8s|multi[- ]?az|infrastructure|microservices?|vpc|topology|data ?center|network map|platform)\b/i;
const BUILDS = /\b(draw|build|create|make|design|diagram|redo|redraw|rebuild|map out|lay ?out|visuali[sz]e)\b/i;

/**
 * Whether Opus is worth suggesting for a request (the Ask box shows a hint; Sonnet stays the
 * default). Opus judges layout and looks better on big or open-ended diagram work: rebuilding a
 * picture, polishing or tidying a big drawing, and building an architecture from a description.
 */
export function suggestModel(o: { mode: AskRequest["mode"]; prompt: string; nodeCount: number; hasImage?: boolean }): AskModel | null {
  if (o.mode === "document") return null;
  if (o.mode === "image" || (o.mode === "ask" && o.hasImage && BUILDS.test(o.prompt))) return "opus";
  if ((o.mode === "tidy" || o.mode === "polish") && o.nodeCount > 15) return "opus";
  if (o.mode !== "ask") return null;
  const words = o.prompt.trim().split(/\s+/).filter(Boolean).length;
  if (BUILDS.test(o.prompt) && (BIG_TOPIC.test(o.prompt) || words > 40)) return "opus";
  if (o.nodeCount > 25 && /\b(polish|redesign|restyle|clean ?up|improve|better|nicer|prettier|beautiful|amazing)\b/i.test(o.prompt)) return "opus";
  return null;
}
