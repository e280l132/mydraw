#!/usr/bin/env node
// mydraw MCP server (stdio). Bridges Claude Code to the running mydraw app's local control server.
// Finds the app through <userData>/control.json (port + key) and launches the app if needed.
// Ships inside the app (Contents/Resources/mcp/index.js, started by `mydraw mcp`):
//   claude mcp add --scope user mydraw -- /Applications/mydraw.app/Contents/Resources/bin/mydraw mcp
// (the app's Set up window, "Connect Claude Code", runs exactly that)
// From a checkout (development): claude mcp add mydraw -- node ~/Projects/mydraw/mcp/dist/index.js
import { EXEMPLARS, exemplarFor, exemplarText } from "../../shared/exemplars";
import { DIAGRAM_TYPES, typeGuideLines } from "../../shared/diagramTypes";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { AGENT_EXPORT_FORMATS, CONTROL_FILE, readOnlyRefusal, type ControlInfo, type RpcResponse } from "../../shared/agent";
import { APP_VERSION } from "../../shared/appVersion";
import { buildId } from "../../shared/buildId";
import { defaultUserData, exeOf, platformOf, resourcesOf } from "../../shared/platform";
import { DOCUMENT_RECIPE, IMAGE_RECIPE, POLISH_RECIPE, TIDY_RECIPE } from "../../shared/recipes";
import { CONVENTION_DOMAINS, conventionText, matchConventions } from "../../shared/conventions";

const VERSION = APP_VERSION;
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const os_ = platformOf(process.platform);
/**
 * The installed app this server ships in (`/Applications/mydraw.app`, Windows
 * `…\Programs\mydraw`), or null when run from a checkout.
 */
const ownBundle =
  (os_ === "win"
    ? /^(.*)\\resources\\mcp\\[^\\]+$/i.exec(fileURLToPath(import.meta.url))?.[1]
    : /^(.*?\.app)\/Contents\/Resources\/mcp\/[^/]+$/.exec(fileURLToPath(import.meta.url))?.[1]) ?? null;
/** The app.asar of an installed app (what control.json's appPath names). */
const ownAsar = ownBundle ? path.join(resourcesOf(ownBundle, os_), "app.asar") : null;
const userData = process.env.MYDRAW_USER_DATA || defaultUserData(platformOf(process.platform), os.homedir(), process.env);
const controlFile = path.join(userData, CONTROL_FILE);
const LAUNCH_TIMEOUT = 45_000;

// ---------- talking to the app ----------

class NotRunning extends Error {}

function readInfo(): ControlInfo | null {
  try {
    const info = JSON.parse(fs.readFileSync(controlFile, "utf8")) as ControlInfo;
    return typeof info.port === "number" && typeof info.key === "string" ? info : null;
  } catch {
    return null;
  }
}

function post(info: ControlInfo, method: string, params: Record<string, unknown>, timeout = 180_000): Promise<unknown> {
  const body = JSON.stringify({ method, params });
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: info.port,
        path: "/rpc",
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.key}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          let parsed: RpcResponse;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            return reject(new Error(`bad response from mydraw (HTTP ${res.statusCode})`));
          }
          if (res.statusCode === 401) return reject(new NotRunning("stale control key"));
          if (parsed.ok) resolve(parsed.result);
          else reject(new Error(parsed.error));
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`${method} timed out`)));
    // Only a refused connection proves the command never ran; a reset may come after it ran, so
    // retrying then could apply it twice.
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ECONNREFUSED" ? new NotRunning(e.message) : e));
    req.end(body);
  });
}

async function alive(info: ControlInfo | null): Promise<boolean> {
  if (!info) return false;
  try {
    const r = (await post(info, "ping", {}, 3000)) as { ready?: boolean };
    return !!r?.ready;
  } catch {
    return false;
  }
}

async function launchApp(): Promise<void> {
  if (process.env.MYDRAW_NO_LAUNCH === "1") throw new Error("mydraw is not running (auto-launch disabled)");
  const cleanEnv = { ...process.env };
  delete cleanEnv.MYDRAW_TEST;
  delete cleanEnv.MYDRAW_DEV_URL;
  delete cleanEnv.ELECTRON_RUN_AS_NODE;

  // Shipped in an app: launch that app. From a checkout: $MYDRAW_APP, else the checkout's own build
  // (never an installed copy: it would silently run older code than the one being developed).
  const appBundle = ownBundle ?? process.env.MYDRAW_APP ?? "";
  if (appBundle) {
    if (os_ === "win") spawn(exeOf(appBundle, "win"), [], { detached: true, stdio: "ignore", env: cleanEnv, windowsHide: false }).unref();
    else spawn("open", ["-a", appBundle], { detached: true, stdio: "ignore", env: cleanEnv }).unref();
    return;
  }
  // Development checkout: run the built app with the branded Electron binary.
  if (!fs.existsSync(path.join(repoRoot, "app", "dist", "main.cjs")) || !fs.existsSync(path.join(repoRoot, "web", "dist", "index.html"))) {
    throw new Error(`mydraw is not running and is not built (run "npm run build" in ${repoRoot})`);
  }
  const launcher = pathToFileURL(path.join(repoRoot, "scripts", "electron-app.mjs")).href;
  const { electronBinary } = (await import(launcher)) as { electronBinary(): string };
  spawn(electronBinary(), [repoRoot], { detached: true, stdio: "ignore", env: cleanEnv, cwd: repoRoot }).unref();
}

let connecting: Promise<ControlInfo> | null = null;

/** Control info for a running, ready app; launches the app when it isn't running. */
function connect(): Promise<ControlInfo> {
  connecting ??= (async () => {
    const existing = readInfo();
    if (await alive(existing)) return existing!;
    await launchApp();
    const start = Date.now();
    while (Date.now() - start < LAUNCH_TIMEOUT) {
      await new Promise((r) => setTimeout(r, 300));
      const info = readInfo();
      if (await alive(info)) return info!;
    }
    throw new Error("mydraw did not start in time");
  })().finally(() => {
    connecting = null;
  });
  return connecting;
}

let cached: ControlInfo | null = null;

async function rpc(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    cached ??= await connect();
    try {
      return await post(cached, method, params);
    } catch (e) {
      if (e instanceof NotRunning && attempt === 0) {
        cached = null; // app restarted or quit: reconnect (and relaunch) once
        continue;
      }
      throw e;
    }
  }
}

// ---------- stale code ----------

// The app (and this server) read their code once, at startup. After a rebuild they keep running the
// OLD code, which looks like fixes not working or tools missing. Say so, once per kind of problem.
const ownFile = fileURLToPath(import.meta.url);
const ownStamp = stampOf(ownFile);

function stampOf(file: string): string {
  try {
    const s = fs.statSync(file);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return "";
  }
}

/** Reasons to restart the app or reconnect this server, from comparing what runs with what is on disk. */
export function staleNotes(info: ControlInfo | null): string[] {
  const notes: string[] = [];
  if (ownStamp && stampOf(ownFile) !== ownStamp) {
    notes.push("This MCP server was rebuilt after it started: reconnect it (/mcp in Claude Code) to get the new tools and descriptions.");
  }
  if (ownBundle && info?.appPath && info.appPath !== ownAsar) {
    notes.push(
      `Connected to a different mydraw (${info.appPath}, version ${info.version ?? "?"}) than the one this MCP server ships in (${ownBundle}). Quit it and make any tool call to start ${ownBundle}.`,
    );
  }
  if (!ownBundle && info?.appPath && info.appPath !== repoRoot && /(\.app\/Contents\/Resources|\\resources)[\\/]app\.asar$/i.test(info.appPath)) {
    notes.push(
      `Connected to the installed mydraw ${info.version ?? ""} (${info.appPath}), not to the development build in ${repoRoot}. Quit it to work on this checkout.`,
    );
  }
  if (info?.build && info.appPath === repoRoot) {
    const onDisk = buildId(repoRoot);
    if (onDisk && onDisk !== info.build) {
      notes.push(
        "The running mydraw app started before the latest build, so it does not have the newest fixes. Save any unsaved drawings and restart the app (quit it, then make any tool call: it relaunches).",
      );
    }
  }
  return notes;
}

const shownNotes = new Set<string>();

// ---------- tools ----------

const server = new McpServer(
  { name: "mydraw", version: VERSION },
  {
    instructions: [
      "mydraw is a local Excalidraw desktop app. These tools edit the open drawings live.",
      "Workflow: list_drawings / new_drawing / open_drawing -> get_scene to see ids -> add_elements, place_stencil, connect -> screenshot and lint_diagram to check the result -> save / export.",
      "Coordinates are scene pixels (y grows downward). Each tool call is one undo step for the user.",
      "For a whole diagram use build_diagram (nodes, edges, zones -> automatic layout, icons, connectors, legend) or mermaid_to_scene / apply_template; then refine with the element tools.",
      `Pick the KIND of diagram first and give build_diagram its \`type\`: the type decides the layout (algorithm, direction), connectors, colours, meaningful shapes and whether there is a legend, so a mind map, an org chart, a timeline and a cloud architecture each look like what they are. Types:\n${typeGuideLines().join("\n")}\nExplicit spec fields (algorithm, direction, routing, look, palette, accent, legend) still win. With no type, build_diagram behaves as an architecture diagram but also tries a radial / circle / tree layout when the graph is clearly a hub, a ring or a branching tree (quality.shapeLayout).`,
      "Icons (AWS, Azure, GCP, Kubernetes, network, logos) come from the stencil library: search_stencils then place_stencil (or `icon` on a build_diagram node); connect arrows to the returned node id. Icons can be hand-drawn: iconStyle hand-drawn on place_stencil / update_elements / build_diagram nodes (build_diagram look sketch does it for every icon).",
      "Zones (VPC, subnet, VLAN, ...) are locked tinted boxes; moving a zone moves what is inside it. Give zones a `kind` (vpc, az, subnet-public, subnet-private, cluster, network, ...) for conventional colours; subnets per availability zone go in a build_diagram `grid` (rows = tiers, columns = AZs). get_conventions has the drawing conventions for AWS, Azure, GCP, Kubernetes, networks and software flows.",
      "Tidying: `tidy` keeps the arrangement (lines up rows/columns, evens gaps, fixes overlaps); auto_layout re-lays out (onlyIfBetter: true keeps a drawing that is already good); align (edge left|center|right|top|middle|bottom, optional `to`) and distribute (axis, optional gap) for peers. Each id moves with its group, label or zone contents. Judge by meaning too (entry points first, data stores last, peers in a row): the tidy_diagram prompt has the full recipe.",
      "Pins: `pin {ids}` (or pinned: true on add_elements / update_elements / build_diagram nodes and zones) keeps a shape, icon node, group or zone where it is: auto_layout, tidy, align, distribute, snap and build_diagram rebuilds never move or resize it (a pinned zone keeps its contents too) and arrange the rest around it; align uses a pinned element as the reference. get_scene shows pinned: true; layout results list `kept`. Pin what the user placed by hand before re-laying out; move / update_elements still move pinned elements when asked, and pin a node of a built diagram they place (result `pinned`), so a rebuild keeps it.",
      "Draw clean diagrams: about 40 arrows at most, one arrow to a zone instead of many to its nodes, labels only on short arrows, one colour per kind of relationship. After build_diagram read `quality` (and `advice`), run lint_diagram (it finds arrows on top of each other or through nodes, labels in the way; fix:true repairs labels and re-routes) and look at a screenshot before telling the user it is done. Save the drawing to a file when it is finished: an unsaved drawing is lost if the app quits.",
      "Styling beyond Excalidraw's own: fillStyle patterns (hachure, cross-hatch, solid, zigzag, zigzag-line, dots, dashed; fillPattern {weight, gap} sets the hatch line width and spacing apart from the border), gradient fills on rectangles/diamonds/ellipses (`gradient`: a preset like \"sky\" or {from, to, kind: linear|radial, angle}), extra dash styles (strokeStyle short-dash, long-dash, dash-dot, dash-dot-dot, fine-dot, sparse-dot), shadow kinds (drop, inner, layered, extrude = 3D, contact = ground; presets soft, drop, lifted, hard, glow, long, inner, elevated, neon, extrude, float) and text outlines. They work in add_elements, update_elements, build_diagram nodes/edges/zones and style presets, and show in every export.",
      "Make diagrams look good, in the way their type calls for: architecture and network diagrams get colour by role (give `role` when the guess would be wrong), icons for named products (search_stencils {queries} once), arrow kinds with a legend and a hero path (weight primary); other types get their own look from `type` (branch colours, levels, one accent, start/end markers) and need no icons or legend. Every diagram gets a title (a subtitle when it helps). Vary the look (the feel) by audience, tone and medium: look blueprint for formal cloud docs (zone icons, gateways mounted on zone edges, captions right), a network map for WANs (algorithm radial with zones: hub centre, sites around, link-type kinds), look whiteboard for engineers' working views (grid paper, mono, pastel groups, icon rows with labelPosition right, tech badges), look sketch for workshops (sequence with actor heads and edge notes for payloads), look c4 for software architecture (node c4 + tech, zone c4 boundaries), look dark for dark-mode docs and slides, professional + a serif title for reports, polished for slides; palette / accent change the colours, paper grid|dots puts any diagram on paper. To restyle an existing drawing without moving anything, follow the polish_diagram prompt. get_examples {type} has an example spec per type, and build_diagram's `design` (and lint_diagram's design-* rules) say what still looks off.",
      "Copy a look from one element to others with copy_look {from, to, parts}: the fill (with its gradient or pattern) by default; add stroke, effects (shadow, opacity) or text (font, size, colour, outline of text or labels).",
      "Fonts: list_fonts, then fontFamily by name (\"Inter Bold\", \"Caveat\") on text, labels, update_elements and style presets. Node data (ip, hostname, vlan, role, owner, url, notes): set_properties / build_diagram `data`; review with get_inventory. A label may hold `%key%` placeholders (\"web-1\\n%ip%\", or build_diagram labelTemplate \"{label}\\n%ip%\"): the canvas shows the property value and updates when it changes (get_scene labelTemplate).",
      "Live status diagrams: set_rules (conditional formatting from properties: status = down -> red fill, badges), badges on nodes (status dots, value pills, progress bars), add_data_source (a CSV / JSON file or URL whose rows fill node properties live). Real infrastructure: import_infra (docker-compose, Docker, Portainer, Kubernetes, Terraform, Proxmox; refresh re-imports keeping the layout). A built diagram can be edited as code: get_diagram_code / set_diagram_code (YAML or Mermaid; also D2 and Structurizr), keeping what the user moved.",
      "Impact and dependency questions (\"what breaks if the DB is down\", \"what depends on X\", \"how does A reach B\"): trace {from, direction down|up|both, depth?, kinds?} or trace {from, to} for the paths between two nodes; read-only, answers with node labels and depths; show: true highlights it in the app (clear_trace ends it).",
      "Walkthroughs (\"show how a request flows\", \"explain step by step\", a story for a presentation): flows are named lists of steps (caption + node / zone / arrow ids) saved in the drawing; playing one dims everything but the step and shows the caption. set_flow {name, steps} (or build_diagram `flows`; numbered edge `step`s make a flow by themselves), list_flows, play_flow {flow} (returns a screenshot per step; the user presses ← → to step, Esc ends). Presentation mode and HTML export play them too.",
      "Network links and ER diagrams: put ports / interfaces / cardinality at the arrow ends with startLabel / endLabel (add_elements, connect, update_elements; build_diagram edge fromLabel / toLabel; CSV columns from_port / to_port); the middle label stays for the link itself (10G, VLAN 20). get_scene shows startLabel / endLabel on arrows.",
      "Crossing arrows: jump: \"arc\" | \"gap\" (or {style, size 6-16}) on add_elements / connect / update_elements arrows and build_diagram edges (or diagram-wide `jump`) makes the upper arrow hop over (arc) or break at (gap) the arrows below it; use it when build_diagram's quality reports crossings you can't lay out away. set_jumps {style: \"arc\"} turns jumps on for EVERY crossing in the drawing (also arrows added later). get_scene shows `jump` on arrows and `jumps` for the drawing.",
      "Animated flow: flow: true | a speed (slow | normal | fast) | a style (dashes, reverse, both, packets, pulse, comet, breathe, draw) | {style, speed} on arrows (add_elements, connect, update_elements, build_diagram edges and kinds) animates the arrow on screen, in presentations and in SVG / HTML exports; other formats show it still. Use it on the one path the viewer should follow; get_scene shows flow on those arrows.",
      "Explain a drawing: the document_diagram prompt reads it without changes and writes Markdown (overview, zones, roles, data flows, dependencies, single points of failure, open questions); export {format: \"doc\", path: \"x.md\"} writes a template document (zones, inventory table, connections, steps) as x.md + the x.svg it links.",
      "Repeated parts (\"a standard server node: icon, label, status badge\"): make a component once and place linked copies. create_component {ids, name} turns elements into a component (they become its first instance); place_component {name, label, properties, x/y | right_of...} adds a copy (connect arrows to its `node`); build_diagram nodes take `component`. To change every copy: edit one instance's elements (update_elements, recolor, ...) then update_component {name, ids: [that instance's ids]}; each copy keeps its own label, properties and colours. list_components lists them; get_scene shows `instanceOf` on instance members.",
      "Title block / page numbers on every page: set_master {template: \"engineering\" | \"simple\" | \"network\", anchor: {corner, dx, dy}, fields: {title, author}} (or ids of elements you drew, with {page} / {pages} / {date} / {title} / {file} / {version} / {author} in their text) puts one locked copy on every frame; export {master: false} leaves it out; get_scene shows `master` and `masterOf` (the frame) on the copies.",
      "Layers: set_layer {layer: \"Physical\"} creates one; put things in it with layer on add_elements / update_elements / build_diagram nodes and zones; set_layer {layer, visible: false} hides it (left out of exports unless export layers: \"all\"); tags on elements + set_layer {tagFilter} show a subset. get_scene shows layer and tags per element.",
      "Sequence diagrams: build_diagram {type: \"sequence\"} draws one directly (nodes = participants in order, edges = messages top to bottom, reply: true = dashed answer). sequence_from_flow {flow} draws an existing flow (set_flow) as a sequence diagram in a frame beside the drawing: a lifeline per node, one message per step (direction from the step's arrow, caption as label), sub-flows as boxes; it is redrawn when the flow changes. Give each step one arrow (or its two nodes) for a clean message.",
      "Swimlanes (process / cross-functional flows: who does what): create_swimlanes {lanes: [\"Customer\", \"Sales\", \"Warehouse\"], orientation: \"horizontal\" (rows) | \"vertical\" (columns), title} makes a pool of lanes (zones of kind lane inside a zone of kind pool); put shapes in a lane with add_elements zone: <lane id> (or by position), or build the whole thing with build_diagram lanes {title, orientation, lanes: [{id, label}]} + node lane. update_swimlanes {pool, add | remove | move | resize | size | orientation} changes lanes (later lanes shift, contents move with their lane). get_scene shows `pool` {orientation, lanes} and `laneOf`.",
      "Big diagrams: fold_zone {id, folded: true} collapses a zone to its title bar (contents hidden, arrows end on the zone); build_diagram zones take folded: true; get_scene marks folded zones and hidden members.",
      "Tabular facts (IP plans, port maps, VLAN lists, host inventories, revision tables) go in a table, not a grid of boxes: add_table {rows, header?, x/y | right_of...} (or build_diagram `tables`), update_table {id, set: [{r, c, text}] | insertRow | deleteCol | rows | style...}. get_scene shows a table as one element of type \"table\" with `cells` and `cellIds` (style single cells with update_elements on those ids).",
      "Proposals / future state (\"what would adding a NAS backup look like\", changes the user should review first): create_draft {name} opens a draft of the drawing in its own tab and returns its tab id; pass that as `drawing` to every editing tool so the real drawing stays untouched. diff_draft shows what the draft adds / changes / removes (and conflicts with edits made in the drawing since); apply_draft puts it into the drawing (one undo step + a named version; conflicts need resolve {id: draft|current} or prefer); discard_draft throws it away. Apply only when the user asks. get_scene of a draft tab shows `draft` (its drawing and base); of a drawing, its `drafts`.",
      "Clickable diagrams (drill-down network maps, prototypes, \"click the VPC to see its subnets\"): give a shape an `action` on add_elements / update_elements: page (go to a frame), layer (show / hide / toggle a layer), rules (switch a conditional formatting rule set), flow (play a flow) or link (a URL or another .excalidraw). It runs on click in presentation mode and in the exported HTML (export {format: \"html\"}), and on ⌘-click in the app. get_scene shows `action`.",
      "Hand sketches drawn with the pen (freedraw): clean_up_sketch {ids?} turns the clear strokes into rectangles, ellipses, diamonds, triangles, lines, curves and bound arrows in place; handwriting stays freehand (left / text in the result).",
      "Pictures in the drawing (a whiteboard photo, hand sketch, screenshot of an old Visio / draw.io diagram): get_image {id} returns the image so you can read it; to rebuild one as an editable diagram follow the image_to_diagram prompt (read it, search_stencils for icons, one build_diagram beside the picture, screenshot and compare, fix with replace). Leave the picture itself alone.",
      "Every tool takes an optional `drawing` (tab id, file path or title); default is the active drawing.",
    ].join("\n"),
  },
);

const drawing = z.string().optional().describe("Tab id, file path or title of an open drawing. Default: the active drawing.");
/** Hand-drawn icons (shared/iconSketch.ts normalizeIconSketch validates in the app). */
const ICON_LOOKS = ["pen", "marker", "pencil", "crayon", "ink", "line-art", "hatch", "wobble"] as const;
const iconStyle = z
  .union([
    z.enum(["original", "hand-drawn", ...ICON_LOOKS]),
    z.object({
      preset: z.enum(ICON_LOOKS).optional(),
      roughness: z.number().optional().describe("0.2-3"),
      fill: z.enum(["solid", "hachure", "cross-hatch", "zigzag", "dashed", "none"]).optional(),
      outline: z.enum(["shade", "ink", "same", "none"]).optional().describe("pen line around coloured areas: darker shade, near-black ink, same colour, none"),
      weight: z.number().optional().describe("pen width multiplier 0.5-3"),
      offset: z.number().optional().describe("fill drawn 0-4 px off its outline"),
      hatchGap: z.number().optional().describe("2-10 px"),
      hatchAngle: z.number().optional().describe("-90..90 degrees"),
      doubleStroke: z.boolean().optional(),
      texture: z.enum(["none", "pencil", "paper"]).optional(),
      mode: z.enum(["rough", "wobble"]).optional(),
      seed: z.number().optional(),
    }),
  ])
  .describe(
    "Icon look: original, or pen (sketchy outlines, colours kept; = hand-drawn), marker (bold ink, fill off the lines), pencil (graphite hatching), crayon (scribbled, grainy), ink (black pen, cross-hatching), line-art (outlines only), hatch, wobble (shaky; for PNG/complex icons); or {preset, ...fields to tweak}",
  );
const ids = z.array(z.string()).describe("Element ids");
// tables (item 20): shared by add_table, update_table and build_diagram tables
const tableStyleArg = z
  .object({
    headerFill: z.string().optional().describe("Header row fill (hex), default #e9ecef"),
    stripe: z.union([z.string(), z.boolean(), z.null()]).optional().describe("Zebra fill for every other body row (hex, true = light grey, null/false = none)"),
    border: z.string().optional().describe("Cell border colour (hex)"),
    fill: z.string().optional().describe("Body cell fill (hex), default white"),
    textColor: z.string().optional().describe("Text colour (hex)"),
    fontSize: z.number().optional().describe("Font size, default 16"),
  })
  .describe("Table look; on update_table it restyles every cell (fills and borders set by hand are replaced)");
const alignArg = z.array(z.enum(["left", "center", "right"])).describe("Text alignment per column");
const loose = z.record(z.string(), z.any());
const badgeList = z.union([z.string(), z.array(z.union([z.string(), loose]))]);
const jumpArg = z
  .union([z.enum(["arc", "gap", "none", "auto"]), z.object({ style: z.enum(["arc", "gap", "none"]).optional(), size: z.number().min(6).max(16).optional() }), z.null()])
  .optional()
  .describe(
    "Line jump where this arrow/line crosses arrows and lines BELOW it in the stacking order: arc (a small hop), gap (a break), none/null (never, also with set_jumps on), auto (no jump of its own: follows the drawing's set_jumps); {style, size} sets the hop width in px (6-16, default 8). Straight and elbow arrows only; curved ones skip it",
  );
const flowStyleEnum = z.enum(["dashes", "reverse", "both", "packets", "pulse", "comet", "breathe", "draw"]);
const flowArg = z
  .union([z.boolean(), z.enum(["slow", "normal", "fast", "none"]), flowStyleEnum, z.object({ speed: z.enum(["slow", "normal", "fast"]).optional(), style: flowStyleEnum.optional() }), z.null()])
  .optional()
  .describe(
    "Flow animation (arrows only): true | a speed (slow | normal | fast) | a style | {style, speed}. Styles: dashes (default: dashes march toward the arrowhead), reverse (back toward the start), both (two lanes, one each way), packets (dots travelling along it), pulse (a glow runs along it), comet (a head with a fading tail), breathe (the arrow fades in and out), draw (the arrow draws itself, then starts over). Animates on screen, in presentations and in SVG / HTML exports; PNG, PDF and PowerPoint show it still (dash styles are dashed, the others unchanged). false / null / \"none\" stops it. Use it sparingly, on the one path the viewer should follow",
  );
const shadowArg = z
  .union([z.boolean(), z.enum(["soft", "drop", "lifted", "hard", "glow", "long", "inner", "elevated", "neon", "extrude", "float", "none"]), loose, z.null()])
  .optional()
  .describe(
    "Shadow: true (soft), a preset (soft, drop, lifted, hard, glow, long, inner, elevated, neon, extrude = 3D block, float = ground shadow), {preset?, kind (drop | inner | layered | extrude | contact), color (hex), opacity 0-1, blur 0-80, distance 0-80, angle (degrees, 90 = straight down), amount 0-100 (blur + distance)}, or null/none to remove",
  );

function ok(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }] };
}

// Flows (item 29): a step of a walkthrough.
const flowStepArg = z.object({
  caption: z.string().describe("What happens in this step (shown under the picture)"),
  ids: z.array(z.string()).describe("Element ids to highlight: nodes, zones (with their contents), arrows"),
  camera: z.enum(["fit", "keep"]).optional().describe("fit (default): zoom to the step; keep: leave the view"),
  sub: z.string().optional().describe("Name or id of a more detailed flow this step opens"),
});
const walkthroughArg = z.object({ name: z.string(), steps: z.array(flowStepArg) });

type Args = Record<string, unknown>;

function tool(
  name: string,
  description: string,
  shape: z.ZodRawShape,
  run: (args: Args) => Promise<unknown>,
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } = {},
): void {
  server.registerTool(name, { description, inputSchema: shape, annotations }, (async (args: Args) => {
    try {
      // A read-only Ask run ("Document this diagram", item 16) may only read the drawing.
      const refused = READ_ONLY ? readOnlyRefusal(name, args ?? {}) : null;
      if (refused) throw new Error(refused);
      const out = await run(args);
      const result = out && typeof out === "object" && "content" in (out as object) ? (out as ReturnType<typeof ok>) : ok(out);
      // A warning about stale code: once per kind of problem, and always by list_drawings.
      const fresh = staleNotes(cached).filter((n) => name === "list_drawings" || !shownNotes.has(n));
      for (const n of fresh) shownNotes.add(n);
      if (fresh.length) result.content.push({ type: "text" as const, text: `WARNING: ${fresh.join(" ")}` });
      return result;
    } catch (e) {
      return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
    }
  }) as never);
}

const call = (method: string) => (args: Args) => rpc(method, args);
/** Set by the app for document runs (shared/askClaude.ts mcpConfigFor): only read tools work. */
const READ_ONLY = process.env.MYDRAW_READ_ONLY === "1";

// conventions (answered here: no app needed)
tool(
  "get_conventions",
  "How architecture diagrams of a domain are usually drawn, in build_diagram terms (zone kinds and nesting, grid of subnets x availability zones, which icons, arrow kinds, what to leave out). Give `domain`, or `about` (the request text) to get the matching guides. Read it before building a cloud, Kubernetes or network diagram.",
  { domain: z.enum(CONVENTION_DOMAINS).optional(), about: z.string().optional().describe("Text to match domains against, e.g. the user's request") },
  async (args: Args) => {
    const domains = typeof args.domain === "string" ? [args.domain as (typeof CONVENTION_DOMAINS)[number]] : matchConventions(String(args.about ?? ""));
    if (!domains.length) return `No domain matched. Domains: ${CONVENTION_DOMAINS.join(", ")}.`;
    return domains.map(conventionText).join("\n\n");
  },
  { readOnlyHint: true },
);

tool(
  "get_examples",
  `Example build_diagram specs, one or more per diagram type (${[...new Set(EXEMPLARS.map((e) => e.type))].join(", ")}), each with what it demonstrates. Read the one for your type before building to copy its style. Give \`type\`, \`id\` (${EXEMPLARS.map((e) => e.id).join(", ")}) or \`about\` (the request) for the closest one; nothing = all.`,
  {
    type: z.enum(DIAGRAM_TYPES).optional().describe("Examples of this diagram type"),
    id: z.string().optional().describe("One example by id"),
    about: z.string().optional().describe("The request text, to pick the closest example"),
  },
  async (args: Args) => {
    const list =
      typeof args.id === "string"
        ? EXEMPLARS.filter((e) => e.id === args.id)
        : typeof args.type === "string"
          ? EXEMPLARS.filter((e) => e.type === args.type)
          : typeof args.about === "string"
            ? [exemplarFor(args.about)].filter((e): e is NonNullable<typeof e> => !!e)
            : EXEMPLARS;
    return list.length ? list.map(exemplarText).join("\n\n") : "No example matches; call get_examples with a type.";
  },
  { readOnlyHint: true },
);

tool(
  "get_diagram_spec",
  "The spec a diagram was built from (build_diagram keeps it in the drawing), to edit and rebuild with build_diagram {replace: <diagram id>}. Without `diagram` and with several diagrams in the drawing, lists them. Hand edits made after the build are not in the spec.",
  { drawing, diagram: z.string().optional().describe("Diagram id (build_diagram's result `diagram`); default the only one") },
  call("get_diagram_spec"),
  { readOnlyHint: true },
);

// files / drawings
tool("list_drawings", "List open drawings (tabs): id, title, file path, unsaved changes, which is active, element count.", {}, call("list_drawings"), { readOnlyHint: true });
tool("new_drawing", "Open a new empty drawing tab and make it active. Returns its id.", { title: z.string().optional() }, call("new_drawing"));
tool("open_drawing", "Open an .excalidraw file (absolute path) in a tab, or switch to it if already open. A .drawio file is converted into a NEW unsaved drawing (shapes, edges, containers become zones, properties, embedded images; what draw.io has that Excalidraw has not becomes plain rectangles and is reported); save it with `save {path}`.", { path: z.string() }, call("open_drawing"));
tool("activate_drawing", "Switch the app to an open drawing's tab.", { drawing: z.string() }, call("activate_drawing"));
tool(
  "save",
  "Save a drawing. Pass an absolute `path` (.excalidraw added if missing) for a new drawing or to save under a new name.",
  { drawing, path: z.string().optional() },
  call("save"),
);
tool(
  "export",
  [
    "Export a drawing (format from `format` or the path's extension).",
    "Pictures: png, jpg, webp (transparent with background:false), svg, html (one self-contained file: embedded SVG, pan/zoom, clickable links).",
    "Documents: pdf (vector; pageSize fit = page is the drawing's size (default), a4 or letter = scaled to fit the sheet, or actualSize:true = 100% over several sheets), pptx (one picture per slide; slideSize 16:9 or 4:3), drawio (draw.io/diagrams.net file: editable shapes, text, edges, zones as containers, icons as embedded images; approximate, `warnings` lists what was skipped).",
    "Text from the diagram structure: mermaid (flowchart .mmd; zones become subgraphs; re-readable by mermaid_to_scene), csv and markdown (inventory: one row per node with name, kind, type, zone, ip, hostname, notes from customData).",
    "doc (give format: \"doc\" explicitly; a .md path alone means markdown) writes a document that explains the diagram: title, picture, overview counts, zones with their nodes, the inventory table, connections grouped by kind with step numbers, the steps list; as <path>.md plus the <path>.svg it links (result: path and image). Not with scope frames.",
    "excalidrawlib is an Excalidraw library file (the drawing or selection as one item, to share with Excalidraw users; images/icons are left out and reported in `warnings`). excalidraw writes the whole drawing.",
    "Content: scope all (default), selection, frame (+ `frame` name or id) or frames (every frame: pdf/pptx/drawio write ONE file with a page/slide per frame; other formats take a folder as `path`, one file per frame named after it, `format` required). Optional ids export only those elements (with their groups and labels).",
  ].join(" "),
  {
    path: z.string().describe("Absolute output path (a folder when scope is frames, except for pdf/pptx/drawio)"),
    format: z.enum(AGENT_EXPORT_FORMATS).optional(),
    drawing,
    ids: ids.optional(),
    scope: z.enum(["all", "selection", "frame", "frames"]).optional(),
    frame: z.string().optional().describe("Frame name or id (scope frame)"),
    scale: z.number().int().min(1).max(4).optional().describe("PNG/JPG/WebP/PPTX pixel scale, default 2"),
    padding: z.number().optional().describe("Pixels around the content, default 20 (0-500)"),
    background: z.boolean().optional().describe("Include background (default true; JPG always has one; false = transparent PNG/WebP/SVG)"),
    darkMode: z.boolean().optional().describe("Dark theme for png/jpg/webp/svg/html/pdf/pptx"),
    quality: z.number().min(0.1).max(1).optional().describe("JPG/WebP quality, default 0.92"),
    embedScene: z.boolean().optional().describe("Embed the editable scene in PNG/SVG"),
    pageSize: z.enum(["fit", "a4", "letter"]).optional().describe("PDF page size, default fit (page = drawing)"),
    actualSize: z.boolean().optional().describe("PDF on a4/letter at 100% instead of fitted (may span several sheets)"),
    slideSize: z.enum(["16:9", "4:3"]).optional().describe("PPTX slide size, default 16:9"),
    trace: z.boolean().optional().describe("Dim the export like the trace shown in the app (trace {show: true} first); exports ignore a trace otherwise"),
    master: z.boolean().optional().describe("false = leave the master page (title block) out; default true (set_master)"),
    layers: z
      .union([z.enum(["visible", "all"]), z.array(z.string())])
      .optional()
      .describe("Which layers: visible (default: what the screen shows, hidden layers left out), all, or a list of layer names / ids (list_layers)"),
  },
  call("export"),
);
tool(
  "copy_to_clipboard",
  "Put the drawing (or the selection) on the user's system clipboard, ready to paste into a doc or chat: png = a picture, svg / mermaid = text. Replaces whatever they had copied, so use it when they ask for it (or after saying so); to just save a file use export.",
  {
    format: z.enum(["png", "svg", "mermaid"]),
    drawing,
    scope: z.enum(["all", "selection"]).optional().describe("Default all"),
    ids: ids.optional(),
    scale: z.number().int().min(1).max(4).optional().describe("PNG pixel scale, default 2"),
    background: z.boolean().optional(),
    darkMode: z.boolean().optional(),
  },
  call("copy_to_clipboard"),
);
tool(
  "screenshot",
  "Render the drawing (or just some elements) to a PNG and return it as an image, to check layout and looks.",
  { drawing, ids: ids.optional(), maxSize: z.number().optional().describe("Longest side in px, default 1600"), darkMode: z.boolean().optional() },
  async (args) => {
    const r = (await rpc("screenshot", args)) as { png: string };
    return { content: [{ type: "image" as const, data: r.png, mimeType: "image/png" }] };
  },
  { readOnlyHint: true },
);

// reading
tool(
  "get_scene",
  "Describe a drawing's elements compactly: id, type, geometry, label/text, colors, arrow from/to ids, routing, groups, frame, zone, custom data. Labels inside shapes are folded into their shape. Generated parts show as one thing: type icon-node (icon: {image, stencil, color, style}), shape-node (shape, iconStyle), zone (label = title). Effects when set: shadow / labelShadow, gradient, fillPattern (hatch {weight, gap} when set apart from the stroke width), textOutline / labelOutline, strokeStyle by dash name, jump (arrows: arc / gap / {style, size}), kind, subtitle (preset names when they match one). `full` returns raw Excalidraw JSON.",
  { drawing, ids: ids.optional(), type: z.string().optional().describe("Only elements of this type"), full: z.boolean().optional() },
  call("get_scene"),
  { readOnlyHint: true },
);
tool(
  "get_inventory",
  "List every node (labelled shape or icon node) as an inventory row: id, name, kind, type, zone, ip, hostname, vlan, role, owner, url, notes, plus `extra` (other custom properties). Use it to document a diagram (e.g. render a Markdown table) or to find nodes with missing properties; change them with set_properties.",
  { drawing },
  call("get_inventory"),
  { readOnlyHint: true },
);
tool(
  "set_properties",
  "Set node properties (stored in the element's custom data, shown in the app's Properties panel and the inventory table/CSV). properties: {hostname, ip, vlan, role, owner, url, notes, or any other key}: text sets, null or \"\" removes. Works on shapes and icon nodes (give the node id; an icon image/caption id maps to its node). Not undoable with ⌘Z (Excalidraw's undo ignores custom data): to revert, set the old value again.",
  { drawing, id: z.string().optional(), ids: ids.optional(), properties: z.record(z.string(), z.string().nullable()) },
  call("set_properties"),
);
tool("get_selection", "Describe the elements the user has selected.", { drawing }, call("get_selection"), { readOnlyHint: true });
tool(
  "get_element",
  "Full Excalidraw JSON of elements (and their label text elements).",
  { drawing, id: z.string().optional(), ids: ids.optional() },
  call("get_element"),
  { readOnlyHint: true },
);
tool(
  "clean_up_sketch",
  "Turn rough pen (freedraw) strokes into real shapes at the same place and size: rectangles, ellipses, diamonds, triangles, lines, smooth curves (rounded lines) and arrows (a head drawn at a line's end); arrows whose ends touch a shape (new or existing) are bound to it. Keeps the stroke colour and the drawing style (Sketch stays rough). Strokes that look like handwriting or nothing clear stay as they are (listed in left / text). One undo step. Returns the new shapes {id, kind, from?, to?}.",
  {
    drawing,
    ids: ids.optional().describe("The freedraw strokes to clean up (default: every freedraw stroke in the drawing)"),
    minConfidence: z.number().min(0).max(1).optional().describe("How sure a fit must be, 0..1 (default 0.5; higher leaves more strokes as drawn)"),
  },
  call("clean_up_sketch"),
);
tool(
  "get_image",
  "Return the picture of an image element in the drawing (a pasted photo, whiteboard shot, sketch or screenshot; or an icon node's icon) as an image you can look at, plus its id, size and bounds (scene px). Use it to read a picture the user put in the drawing, e.g. to rebuild it as a diagram (the image_to_diagram prompt). SVGs come back as PNG; large pictures scaled down to maxSize.",
  { drawing, id: z.string().describe("The image element (or icon node) id, from get_scene"), maxSize: z.number().optional().describe("Longest side in px, default 1568") },
  async (args) => {
    const r = (await rpc("get_image", args)) as { id: string; mediaType: string; data: string; width?: number; height?: number; bounds?: unknown };
    return {
      content: [
        { type: "image" as const, data: r.data, mimeType: r.mediaType },
        { type: "text" as const, text: JSON.stringify({ id: r.id, width: r.width, height: r.height, bounds: r.bounds }) },
      ],
    };
  },
  { readOnlyHint: true },
);

// building
tool(
  "add_elements",
  [
    "Add elements from Excalidraw element skeletons (all added as one undo step). Each needs type, x, y; id optional (returned).",
    'Shapes: {type:"rectangle"|"ellipse"|"diamond", x, y, width, height, label:"text" or {text, fontSize}, strokeColor, backgroundColor, fillStyle:"solid"|"hachure"|"cross-hatch"|"zigzag"|"zigzag-line"|"dots"|"dashed", strokeWidth, strokeStyle:"solid"|"dashed"|"dotted"|"short-dash"|"long-dash"|"dash-dot"|"dash-dot-dot"|"fine-dot"|"sparse-dot", roundness:{type:3}|null}.',
    'Text: {type:"text", x, y, text, fontSize, fontFamily (a name from list_fonts, e.g. "Inter Bold" or "Caveat"), textAlign, textOutline:{color, width?} (outline around the letters)}; labels take fontFamily too. Any shape, text, line, arrow, freedraw or image takes shadow: true | "soft"|"drop"|"lifted"|"hard"|"glow"|"long"|"inner"|"elevated"|"neon"|"extrude"|"float" | {preset?, kind: drop|inner|layered|extrude|contact, color, opacity, blur, distance, angle, amount}. Rectangles, diamonds and ellipses take gradient: "sky"|"sunset"|"mint"|"grape"|"slate"|"peach"|"glow"|"spot" (preset) or {from, to (names or hex), kind: "linear"|"radial", angle (degrees, 90 = top to bottom)}. Rectangles, diamonds, ellipses and closed lines with a pattern fill (hachure, cross-hatch, ...) take fillPattern: {weight (line width 0.25-8 px), gap (spacing 2-48 px)}; otherwise the hatch follows strokeWidth (weight = strokeWidth/2, gap = strokeWidth*4). Frames: {type:"frame", x, y, width, height, name, children:[ids]}.',
    'Arrows/lines: {type:"arrow"|"line", from:id, to:id, label, startLabel, endLabel, routing:"straight"|"elbow"|"curved"} draws a bound connector edge to edge (ids may be earlier in the same call or already in the drawing); or give x, y, points:[[0,0],[dx,dy],...] for a free line. startLabel / endLabel = small labels beside the arrow\'s ends ("eth0", "port 12", "1..*"), free texts that follow the arrow and go with it. jump: "arc" | "gap" | {style, size} = hop over / break at crossings with arrows below it. flow: true | speed | style | {style, speed} on an arrow animates it.',
    "pinned: true on a shape, text, image or zone keeps it in place for auto_layout, tidy, align, distribute and snap.",
    "zone: <zone or swimlane lane id> on a shape or text puts it in that zone (it moves with it; a lane grows to hold it).",
    'action (click action, run in presentation mode and the exported HTML; ⌘-click in the app): {kind: "page"|"layer"|"rules"|"flow"|"link", target, mode?: "toggle"|"show"|"hide" (layer / rules)} or "page:Overview", "layer:Physical:hide", "flow:Order", "link:https://…". Targets: a frame, layer, rule set, flow (name or id) or an http(s) / .excalidraw link.',
    "layer: a layer name or id (list_layers; a new name creates the layer) puts the element in that layer; tags: [\"prod\", \"phase-2\"] adds free-form tags (the Layers panel filters by them). Default layer: the active one.",
    "badges (data badges drawn on a shape or icon node from its properties, moving and exporting with it: a list of {kind dot|text|progress|icon, key (property shown) or value, position top-right|top-left|bottom-right|bottom-left|top|bottom, colorMap {value: color} for dots/pills (default: up/ok/running green, warn/degraded orange, down/error/stopped red), color, icon (glyph like \"⚠\"), stencil (an icon badge drawn from a stencil: id or \"Collection:query\", e.g. \"Dashboard Icons:grafana\"; the glyph shows until it loads)}; \"status\" = a status dot from the status property; null removes).",
    'Dimension lines: {type:"dimension", start:[x,y], end:[x,y]} = an arrow with bar ends labelled with its length in the drawing\'s units (set_scale); the label follows when it is moved.',
    "Colors are hex. Unset style fields use the drawing's current style.",
  ].join("\n"),
  { drawing, elements: z.array(loose) },
  call("add_elements"),
);
tool(
  "connect",
  "Draw an arrow (or line) between two elements, edge to edge, bound so it follows them when moved. routing: straight (default), elbow (right angles, re-routes itself when shapes move) or curved. avoid: true routes the arrow AROUND the shapes in between (right angles, kept clear of other shapes; the route's middle stays put when the ends move; re-run route_around after big moves).",
  {
    drawing,
    from: z.string(),
    to: z.string(),
    label: z.string().optional(),
    startLabel: z.string().optional().describe("Small label beside the start (e.g. the source port, eth0)"),
    endLabel: z.string().optional().describe("Small label beside the end (e.g. the target port, 1..*)"),
    routing: z.enum(["straight", "elbow", "curved"]).optional().describe("Default elbow in a drawing with a build_diagram diagram, else straight"),
    avoid: z.boolean().optional().describe("Route the arrow around the shapes in between"),
    jump: jumpArg,
    flow: flowArg,
    type: z.enum(["arrow", "line"]).optional(),
    id: z.string().optional(),
    startArrowhead: z.enum(["arrow", "bar", "dot", "circle", "triangle", "diamond"]).nullable().optional(),
    endArrowhead: z.enum(["arrow", "bar", "dot", "circle", "triangle", "diamond"]).nullable().optional(),
    style: z
      .object({
        strokeColor: z.string().optional(),
        strokeWidth: z.number().optional(),
        strokeStyle: z.enum(["solid", "dashed", "dotted", "short-dash", "long-dash", "dash-dot", "dash-dot-dot", "fine-dot", "sparse-dot"]).optional(),
        roughness: z.number().optional(),
        opacity: z.number().optional(),
      })
      .optional(),
  },
  call("connect"),
);
tool(
  "update_elements",
  [
    "Change elements: [{id, ...fields}]. Fields: x, y, dx, dy, width, height, angle, strokeColor, backgroundColor, fillStyle (solid|hachure|cross-hatch|zigzag|zigzag-line|dots|dashed), strokeWidth, strokeStyle (solid|dashed|dotted|short-dash|long-dash|dash-dot|dash-dot-dot|fine-dot|sparse-dot), roughness, opacity, roundness, text, fontSize, fontFamily, textAlign, link, locked, name (frames), startArrowhead, endArrowhead,",
    "label (shape/arrow label text, icon-node caption or zone title; null removes it), startLabel / endLabel (arrows and lines: the small labels beside the start / end, e.g. ports; null removes), data (merged into custom properties, e.g. {ip, hostname}), routing (arrows: straight|elbow|curved), jump (arrows and lines: arc | gap | none, or {style, size 6-16 px}: hop over / break at crossings with arrows below), flow (arrows: true | slow | normal | fast | a style such as packets, pulse, comet | {style, speed} animates the arrow; false stops it), textOutline ({color, width?} = a colored outline around the letters, width 0.5-16 px, default 2, drawn at most fontSize/4; on a shape or arrow it outlines the label; null removes it),",
    "shadow (true = soft, a preset soft|drop|lifted|hard|glow|long|inner|elevated|neon|extrude|float, or {preset?, kind drop|inner|layered|extrude|contact, color hex, opacity 0-1, blur 0-80, distance 0-80, angle degrees with 90 = down, amount 0-100}; null removes; on an icon node it goes under the icon), shadowLabel (true: the label or caption gets the same shadow; false removes it). gradient (rectangles/diamonds/ellipses: preset sky|sunset|mint|grape|slate|peach|glow|spot, or {from, to, kind linear|radial, angle}; null = flat fill). fillPattern (pattern fills: {weight?, gap?} px = hatch line width and spacing; null = follow the stroke width again; changing strokeWidth alone keeps the hatch as it was). iconStyle (icons, icon nodes and drawn shapes: original | pen | marker | pencil | crayon | ink | line-art | hatch | wobble, or {preset, roughness, fill, outline, weight, offset, hatchGap, hatchAngle, doubleStroke, texture, seed}; a new seed redraws the strokes). pinned (true/false: keep it in place for auto_layout, tidy, align, distribute and snap; on a label or icon image it pins the shape or node). badges (data badges drawn on a shape or icon node from its properties, moving and exporting with it: a list of {kind dot|text|progress|icon, key (property shown) or value, position top-right|top-left|bottom-right|bottom-left|top|bottom, colorMap {value: color} for dots/pills (default: up/ok/running green, warn/degraded orange, down/error/stopped red), color, icon (glyph like \"⚠\"), stencil (an icon badge drawn from a stencil: id or \"Collection:query\", e.g. \"Dashboard Icons:grafana\"; the glyph shows until it loads)}; \"status\" = a status dot from the status property; null removes).",
    "layer (a layer name or id; new names create the layer) and tags (a list; null clears) go on the shape or node (a label counts as its shape). Layer changes are not undo steps.",
    'action: a click action {kind page|layer|rules|flow|link, target, mode?} or "kind:target[:mode]" (null removes it), on the shape or node; runs in presentation mode and the HTML export.',
    "Moved or resized shapes keep their label centred and their arrows attached.",
  ].join(" "),
  { drawing, updates: z.array(loose) },
  call("update_elements"),
);
tool(
  "get_diagram_code",
  "A built diagram as code (YAML = the import_diagram / build_diagram spec with `a -> b: label` edges, or a Mermaid flowchart), including the edits the user made on the canvas (renames, deleted or added nodes and arrows, moves between zones). Edit it and send it back with set_diagram_code: often easier than many element edits.",
  { drawing, diagram: z.string().optional().describe("Diagram id (default: the only one)"), format: z.enum(["yaml", "mermaid"]).optional() },
  call("get_diagram_code"),
);
tool(
  "set_diagram_code",
  "Rebuild a diagram from code (yaml, mermaid, d2 or structurizr): nodes that are still there keep the place and the size the user gave them, new ones are laid out, removed ones go. One undo step. Without a diagram in the drawing (or with `diagram` naming none), builds a new one. YAML keeps node ids exactly as written.",
  { drawing, code: z.string(), format: z.enum(["yaml", "mermaid", "d2", "structurizr"]).optional(), diagram: z.string().optional(), adopt: ids.optional().describe("Loose shapes (and the arrows between them) to turn into this diagram in place: their ids are the code's node ids") },
  call("set_diagram_code"),
);
tool(
  "import_infra",
  [
    "Draw real infrastructure as a diagram (zones, icons, arrows, properties such as ip / status / image / ports), built like build_diagram:",
    "source compose (docker-compose.yml: services, networks, depends_on), docker (local docker inspect, or a saved docker API / inspect JSON), portainer (url + token: containers), kubernetes (kubectl get -o json, or the local kubectl with filters.namespace / context: workloads, services, ingresses per namespace), terraform (terraform show -json or a state file: VPC / subnet zones, resources, depends_on), proxmox (url + API token USER@REALM!ID=SECRET: hosts, VMs, LXCs, storage, bridges); auto detects files.",
    "Give path (a file) or text, else it reads the live source. Tokens are kept in the OS keychain, never in the drawing.",
    "Re-import: replace (the diagram id) or refresh (diagram id: read its source again): nodes keep the place and look the user gave them, new ones are laid out, removed ones stay greyed with a \"removed\" badge until a re-import with dropRemoved.",
  ].join(" "),
  {
    drawing,
    source: z.enum(["auto", "compose", "docker", "portainer", "kubernetes", "terraform", "proxmox"]).optional(),
    path: z.string().optional().describe("A file to read (compose YAML, JSON from docker / kubectl / terraform / Proxmox)"),
    text: z.string().optional().describe("The same, inline"),
    url: z.string().optional().describe("Portainer or Proxmox server, e.g. https://pve.lan:8006"),
    token: z.string().optional().describe("API token (remembered encrypted for that server)"),
    insecure: z.boolean().optional().describe("Accept a self-signed certificate for this server"),
    context: z.string().optional().describe("kubectl context"),
    filters: z
      .object({
        namespace: z.union([z.string(), z.array(z.string())]).optional(),
        label: z.string().optional().describe("key=value"),
        onlyRunning: z.boolean().optional(),
        exclude: z.string().optional().describe("Leave out names containing this"),
        pods: z.boolean().optional().describe("Kubernetes: show pods too"),
        icons: z.boolean().optional().describe("false = shapes only"),
      })
      .optional(),
    title: z.string().optional(),
    replace: z.union([z.string(), z.boolean()]).optional(),
    refresh: z.string().optional().describe("Diagram id: read its source again (same filters)"),
    dryRun: z.boolean().optional().describe("true = only report what the import would add, remove and keep (counts, ids); nothing is built"),
    liveStatus: z.boolean().optional().describe("Also add a data source that reads this source again every `every` seconds and updates the nodes' properties (status, ip, ...) without a re-layout; pair with set_rules / badges for a live status view"),
    every: z.number().optional().describe("Seconds between live status reads (default 60, min 10)"),
    dropRemoved: z.boolean().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  },
  call("import_infra"),
);
tool(
  "add_data_source",
  [
    "Link a CSV or JSON file (or an http(s) URL) to the drawing: each row matches a node (by key column vs the node's id, hostname / name property or label first line) and its other columns become the node's properties, updated live when the file changes (watched) or every `every` seconds (URLs).",
    "Combine with label placeholders (%status%), set_rules and badges for a live status diagram. Returns rows, matched count, unmatched keys and columns.",
  ].join(" "),
  {
    drawing,
    path: z.string().optional().describe("CSV / JSON file (absolute)"),
    url: z.string().optional().describe("http(s) URL instead of a file"),
    id: z.string().optional(),
    name: z.string().optional(),
    format: z.enum(["csv", "json"]).optional().describe("Default: from the extension"),
    key: z.string().optional().describe("Key column (default: id, hostname, host, name or label, else the first)"),
    match: z.enum(["auto", "id", "hostname", "name", "label"]).optional().describe("What the key is compared with (default auto = any)"),
    columns: z.array(z.string()).optional().describe("Only these columns become properties"),
    refresh: z.enum(["watch", "interval", "manual"]).optional().describe("Default: watch for files, interval for URLs"),
    every: z.number().optional().describe("Seconds between fetches for refresh interval (min 10, default 60)"),
  },
  call("add_data_source"),
);
tool("list_data_sources", "The drawing's live data sources with their last status (rows, matched, unmatched, error).", { drawing }, call("list_data_sources"));
tool("refresh_data", "Read the drawing's data sources again now (all, or one by id).", { drawing, id: z.string().optional() }, call("refresh_data"));
tool("remove_data_source", "Unlink a data source; the properties it set stay as they are.", { drawing, id: z.string() }, call("remove_data_source"));
tool(
  "list_rules",
  "The drawing's conditional formatting rules (in order; later rules win where they set the same field) and how many nodes each matches now.",
  { drawing },
  call("list_rules"),
);
tool(
  "set_rules",
  [
    "Replace the drawing's conditional formatting rules (saved in the drawing). Rules restyle shapes live from their properties (set_properties, build_diagram data, live data):",
    "{id?, name?, enabled?, set? (a group name, switched together), when: [{key, op = != > < >= <= contains empty notEmpty, value}], match all|any, style {fill, stroke, strokeWidth, strokeStyle solid|dashed|dotted, fillStyle, opacity}, badges [...]}.",
    "Numbers compare numerically, text case-insensitively; keys accept property aliases (ip = address). The shape's own look is kept and comes back when no rule matches. Example: [{when: [{key: \"status\", op: \"=\", value: \"down\"}], style: {fill: \"red\"}}].",
  ].join(" "),
  { drawing, rules: z.array(loose) },
  call("set_rules"),
);
tool(
  "delete_rule",
  "Delete one conditional formatting rule by id; shapes it styled get their own look back.",
  { drawing, id: z.string() },
  call("delete_rule"),
);
tool(
  "pin",
  "Pin (or with pinned: false unpin) shapes, icon nodes, groups and zones (one step; like properties, not part of undo). Pinned elements stay exactly where they are when auto_layout, tidy, align, distribute, snap to grid or a build_diagram rebuild runs; the rest is arranged around them. A pinned zone keeps its contents in place. The user can still drag them. Returns the ids that now carry the pin.",
  { drawing, ids, pinned: z.boolean().optional().describe("false unpins (default true)") },
  call("pin"),
);
tool(
  "trace",
  [
    "Path tracing (read-only): what a node or zone reaches downstream (what breaks if it is down), what reaches it upstream (what depends on it), or both; or with `to` every path from `from` to `to` (shortest first, at most 20; when there is none it looks the other way and says `reversed`).",
    "Arrow direction comes from the heads (no heads or both heads = both ways). An arrow to a zone reaches the zone and everything in it; a zone's members reach out through the zone's arrows.",
    "Returns {nodes: [{id, label, depth, zone?, upstream?}], arrows: [ids], paths?: [{nodes, labels, arrows}]}: answer impact / dependency questions from it without a screenshot.",
    "show: true also shows it in the app (the rest dims, a bar gives counts) until clear_trace or the user presses Esc; the drawing itself never changes.",
  ].join(" "),
  {
    drawing,
    from: z.union([z.string(), z.array(z.string())]).describe("Node or zone id (a label, icon image or zone title id counts as its node); several = trace from all of them"),
    to: z.string().optional().describe("Second node: paths from `from` to `to` instead of up/downstream"),
    direction: z.enum(["down", "up", "both"]).optional().describe("down (default): what it reaches; up: what reaches it; both"),
    depth: z.number().int().min(0).optional().describe("Arrows away from the start; 0 or omitted = all"),
    kinds: z.array(z.string()).optional().describe("Only follow arrows of these kinds (customData.mydrawKind, build_diagram edge kind)"),
    show: z.boolean().optional().describe("Also show the trace in the app"),
  },
  call("trace"),
);
tool(
  "list_flows",
  "The drawing's flows (walkthroughs): id, name, steps with caption, ids and the labels of what each step shows (missing = ids no longer in the drawing). `playing` when one is shown in the app.",
  { drawing },
  call("list_flows"),
  { readOnlyHint: true },
);
tool(
  "set_flow",
  [
    "Create or replace a flow (a walkthrough of the diagram, saved in the drawing; not part of undo): ordered steps, each a caption and the ids to highlight (nodes, zones = with everything in them, arrows; arrows between highlighted nodes light up by themselves).",
    "Playing it dims everything else, outlines the step's nodes, shows the caption, and zooms to the step (camera fit) or keeps the view (camera keep). A step's `sub` names a more detailed flow it can open (set that flow first).",
    "Same name (or id) replaces that flow. delete: true removes it. Good for: request paths, deployment steps, incident timelines, onboarding tours.",
  ].join(" "),
  {
    drawing,
    name: z.string().optional().describe("Flow name (required unless deleting by id)"),
    id: z.string().optional().describe("Flow id to replace or delete (default: found by name)"),
    steps: z.array(flowStepArg).optional(),
    delete: z.boolean().optional().describe("Delete the flow"),
  },
  call("set_flow"),
);
tool(
  "play_flow",
  "Play a flow in the app (the rest dims, caption bar; the user steps with ← → and ends with Esc) and return a screenshot of every step (at most 20) to check it. step: start at step n (1-based). show: false only returns the screenshots; screenshots: false only shows it; stop: true ends the playback. Never changes the drawing.",
  {
    drawing,
    flow: z.string().optional().describe("Flow name or id (default: the only flow)"),
    step: z.number().int().min(1).optional(),
    show: z.boolean().optional(),
    screenshots: z.boolean().optional(),
    maxSize: z.number().optional().describe("Screenshot longest side in px, default 1000"),
    stop: z.boolean().optional(),
  },
  async (args) => {
    const r = (await rpc("play_flow", args)) as Record<string, unknown> & { screenshots?: { step: number; caption: string; png: string; missing?: string[] }[] };
    if (!r.screenshots) return r;
    const shots = r.screenshots;
    const { screenshots: _drop, ...rest } = r;
    void _drop;
    return {
      content: [
        { type: "text" as const, text: JSON.stringify({ ...rest, steps: shots.map((s) => ({ step: s.step, caption: s.caption, ...(s.missing ? { missing: s.missing } : {}) })) }, null, 2) },
        ...shots.flatMap((s) => [
          { type: "text" as const, text: `Step ${s.step}: ${s.caption}` },
          { type: "image" as const, data: s.png, mimeType: "image/png" },
        ]),
      ],
    };
  },
  { readOnlyHint: true },
);
tool(
  "clear_trace",
  "End the trace shown in the app (trace with show: true). Returns whether one was shown.",
  { drawing },
  call("clear_trace"),
);
tool(
  "move",
  "Move elements together with their groups and labels: by dx/dy, or so their top-left corner is at x/y. Bound arrows follow.",
  { drawing, ids, dx: z.number().optional(), dy: z.number().optional(), x: z.number().optional(), y: z.number().optional() },
  call("move"),
);
tool(
  "align",
  "Line elements up (one undo step). Each id moves as a unit with its group, label, icon caption or zone contents; bound arrows follow. edge: left | center | right (horizontal line-up) or top | middle | bottom (vertical). Aligns on the elements' common box, or on the element `to` (which stays put); a pinned element is the reference when there is no `to`, and a pinned element that would have to move makes it refuse. Returns how far each moved.",
  {
    drawing,
    ids,
    edge: z.enum(["left", "center", "right", "top", "middle", "bottom"]),
    to: z.string().optional().describe("Id of an element to align to; it does not move"),
  },
  call("align"),
);
tool(
  "distribute",
  "Space elements evenly in their current order (one undo step; units and arrows as in align). axis horizontal (left to right) or vertical. Without gap: the first and last stay, the gaps between neighbours become equal (3+ elements). With gap: the first stays and each next one starts `gap` px after the previous one ends (2+ elements). Refuses when a pinned element would have to move (pinned first/last ones are fine).",
  {
    drawing,
    ids,
    axis: z.enum(["horizontal", "vertical"]),
    gap: z.number().optional().describe("Fixed space in px between neighbours"),
  },
  call("distribute"),
);
tool(
  "copy_look",
  "Copy an element's look onto other elements (one undo step), like the app's style brush (Copy look). parts: fill (backgroundColor, fillStyle, gradient and hatch line width/spacing; default), stroke (color, width, style incl. dashes, sloppiness), effects (shadow, opacity), text (font, size, color and outline of a text or a shape's label). Targets that can't take a part are skipped (a fill only goes on rectangles, diamonds and ellipses; on an icon node it recolors the icon). Returns the ids painted.",
  {
    drawing,
    from: z.string().describe("Id of the element whose look is copied"),
    to: z.array(z.string()).describe("Ids of the elements to paint"),
    parts: z.array(z.enum(["fill", "stroke", "effects", "text"])).optional().describe('What to copy. Default ["fill"]'),
  },
  call("copy_look"),
);
tool(
  "delete_elements",
  "Delete elements (and their labels). Arrows bound to them stay but come loose.",
  { drawing, ids },
  call("delete_elements"),
  { destructiveHint: true },
);
tool("group", "Group elements (their existing groups and labels come along). Returns the group id.", { drawing, ids }, call("group"));
tool("ungroup", "Remove a group: by groupId, or the outermost group of each of the given elements.", { drawing, ids: ids.optional(), groupId: z.string().optional() }, call("ungroup"));
tool(
  "select",
  "Select elements in the app (empty list clears the selection). With `where`, select by what things are instead (whole groups, like a click): type shape|arrow|line|text|icon|zone|image|frame|freedraw, kind (legend category), color (stroke, fill or icon color), zone (inside that zone, any depth), pinned, layer (name or id), tag; combined with ids it narrows those. Returns the ids selected.",
  {
    drawing,
    ids: ids.optional(),
    where: z
      .object({
        type: z.enum(["shape", "arrow", "line", "text", "icon", "zone", "image", "frame", "freedraw"]).optional(),
        kind: z.string().optional(),
        color: z.string().optional(),
        zone: z.string().optional(),
        pinned: z.boolean().optional(),
        layer: z.string().optional().describe("Layer name or id"),
        tag: z.string().optional(),
      })
      .optional(),
  },
  call("select"),
);
tool(
  "set_scale",
  "Set the drawing's scale, e.g. {px: 100, units: 1, unit: \"m\"} = 100 px on the drawing are 1 m (unit mm|cm|m|in|ft); scale: null removes it. Dimension lines (add_elements type dimension) and the rulers then show real lengths. Saved in the drawing.",
  { drawing, px: z.number().optional(), units: z.number().optional(), unit: z.enum(["mm", "cm", "m", "in", "ft"]).optional(), scale: z.null().optional() },
  call("set_scale"),
);
tool(
  "set_jumps",
  "Line jumps at EVERY crossing in the drawing (a drawing setting, saved in the file): style arc (the upper arrow hops over the lower one) or gap (it breaks), size 6-16 px (default 8); style none turns it off. Every straight or elbow arrow and line without a jump of its own then jumps where it crosses arrows below it, including arrows added later; an arrow's own jump wins, and jump: \"none\" on an arrow keeps it from ever jumping. get_scene shows `jumps` for the drawing and `jump` {style, auto: true} on the arrows it stamped.",
  { drawing, style: z.enum(["arc", "gap", "none"]), size: z.number().min(6).max(16).optional() },
  call("set_jumps"),
);
tool(
  "replace_shape",
  "Replace shapes or icon nodes with another shape or an icon, keeping each one's id, label, properties, zone, pin and arrows (they re-route). shape: rectangle | rounded | ellipse | diamond | cylinder | cloud | document | queue | actor | server | hexagon | folder; or stencil: id, name or search text (\"Amazon RDS\", \"Network:router\"). One undo step. Centred where the old one was; keepSize (default: true when a shape replaces a plain shape) keeps the old size; icons come at their own size.",
  {
    drawing,
    ids,
    shape: z.enum(["rectangle", "rounded", "ellipse", "diamond", "cylinder", "cloud", "document", "queue", "actor", "server", "hexagon", "folder"]).optional(),
    stencil: z.string().optional(),
    keepSize: z.boolean().optional(),
  },
  call("replace_shape"),
);
tool(
  "save_version",
  "Save the drawing (it must have been saved to a file once) as a named version in its version history, e.g. \"before VLAN change\". Named versions are never pruned. Use before a big change so the user can compare or go back.",
  { drawing, name: z.string() },
  call("save_version"),
);
tool(
  "create_draft",
  "Start a draft of the drawing (or open an existing one with `draft`): a copy in its own tab where changes stay apart from the drawing until applied. Returns `drawing` = the draft tab's id: pass it to add_elements, build_diagram, update_elements ... to edit the draft. Use it for proposals and future states the user should review before they go into the drawing.",
  { drawing, name: z.string().optional().describe("Name of a new draft, e.g. \"Add NAS backup\""), draft: z.string().optional().describe("Id or name of an existing draft to open instead") },
  call("create_draft"),
);
tool(
  "diff_draft",
  "What a draft changes compared with the drawing now: added, removed and changed elements (with labels and what changed), and conflicts (elements the drawing changed since the draft took them). `drawing` = the draft tab, or the drawing + `draft` (id or name; the only draft when omitted).",
  { drawing, draft: z.string().optional().describe("Draft id or name (when `drawing` is the drawing itself)") },
  call("diff_draft"),
  { readOnlyHint: true },
);
tool(
  "apply_draft",
  "Put a draft's changes into its drawing as ONE undo step, save a named version \"Draft: <name>\" (drawings saved to a file) and close the draft. Fails while there are conflicts unless resolve or prefer says which side wins. Only when the user asked to apply it.",
  {
    drawing,
    draft: z.string().optional().describe("Draft id or name (when `drawing` is the drawing itself)"),
    resolve: z.record(z.string(), z.enum(["draft", "current"])).optional().describe("Per conflicting element id: keep the draft's version or the drawing's (current)"),
    prefer: z.enum(["draft", "current"]).optional().describe("Who wins the conflicts resolve does not name"),
  },
  call("apply_draft"),
);
tool(
  "discard_draft",
  "Throw a draft away (its tab closes; the drawing is unchanged). `drawing` = the draft tab, or the drawing + `draft`.",
  { drawing, draft: z.string().optional().describe("Draft id or name") },
  call("discard_draft"),
  { destructiveHint: true },
);
tool(
  "list_versions",
  "The drawing's version history, newest first: id, name (named versions), kept (never pruned), time. Versions are made on save (autosaves at most every 2 minutes) and by save_version.",
  { drawing },
  call("list_versions"),
  { readOnlyHint: true },
);
tool(
  "compare_versions",
  "What changed between two versions of the drawing: added, removed and changed elements (with their labels and what changed: position, size, style, text, properties). a and b are version ids or names from list_versions, or \"current\" (the open drawing; default for b). Use it to explain what changed since a version.",
  { drawing, a: z.string().describe("Older version: id, name, or current"), b: z.string().optional().describe("Newer version (default current)") },
  call("compare_versions"),
  { readOnlyHint: true },
);
tool(
  "match_size",
  "Make shapes the same width, height or size (one undo step): each keeps its centre; labels re-fit and arrows follow. Reference: `to`, else a pinned one, else the largest. Shapes, images and frames; icon nodes keep their size; a pinned shape is never resized (it can be the reference).",
  { drawing, ids, dimension: z.enum(["width", "height", "both"]).optional().describe("Default both"), to: z.string().optional().describe("Id whose size the others take") },
  call("match_size"),
);
tool("zoom_to_fit", "Scroll and zoom the view to fit the whole drawing or the given elements.", { drawing, ids: ids.optional() }, call("zoom_to_fit"));
tool("undo", "Undo the last change(s) in a drawing (each tool call is one step).", { drawing, steps: z.number().int().optional() }, call("undo"));
tool("redo", "Redo undone change(s).", { drawing, steps: z.number().int().optional() }, call("redo"));

// diagrams
const lineStyle = z.enum(["solid", "dashed", "dotted", "short-dash", "long-dash", "dash-dot", "dash-dot-dot", "fine-dot", "sparse-dot"]);
const node = z
  .object({
    id: z.string().describe("Your id for the node (becomes the element id)"),
    label: z.string().optional().describe("Text in the shape, or the icon's caption. Default: the id. \n for line breaks"),
    icon: z.string().optional().describe('Stencil id, name or search ("Amazon EC2", "AWS:Amazon RDS", "Network:router"). Falls back to a shape if not found'),
    iconColor: z.string().optional().describe("Recolor an SVG icon (hex)"),
    component: z.string().optional().describe("Name or id of a component of this drawing (list_components): the node becomes a linked instance of it; label = its own label, data = its own properties"),
    iconStyle: iconStyle.optional().describe("Hand-drawn icon or drawn shape: original, pen, marker, pencil, crayon, ink, line-art, hatch, wobble, or {preset, ...tweaks}. Default: pen when look is sketch, else original"),
    shape: z
      .enum(["rectangle", "ellipse", "diamond", "start", "end", "cylinder", "cloud", "document", "queue", "actor", "server", "hexagon", "folder"])
      .optional()
      .describe("For nodes without an icon (default rectangle). diamond = decision, ellipse = start/end of a flowchart, start / end = a state machine's initial dot / final ring (no label), cylinder = database, cloud = internet/SaaS, queue = message queue, document = file/report, actor = person (label under it), server = server (label under it), hexagon = service, folder = storage"),
    fields: z.array(z.string()).optional().describe('Data models (type erd): the entity\'s fields listed under its name, e.g. ["id PK", "user_id FK", "email varchar"]'),
    emphasis: z.enum(["primary", "muted"]).optional().describe("primary: thicker border and bold label (the main components); muted: grey and thin (external or less important)"),
    mount: z
      .object({ zone: z.string(), side: z.enum(["top", "bottom", "left", "right"]).optional(), at: z.number().min(0).max(1).optional() })
      .optional()
      .describe("Sit ON a zone's outline instead of inside it: an internet / NAT / VPN gateway or a peering endpoint on the VPC edge. side default top, at = 0-1 along the side (default 0.5). Keep such nodes to icons."),
    labelPosition: z.enum(["below", "right", "left"]).optional().describe("Icon nodes (and actor / server shapes): caption under the icon (default) or beside it, right or left. Beside = icon + text rows in a zone (a list of storage accounts, a stack of services), a load balancer with its name and host next to it; the subtitle stays the caption's second line"),
    c4: z.enum(["person", "system", "container", "component", "database", "external"]).optional().describe("C4 model element (use with look c4): sets the standard C4 colours and shape (person = actor, database = cylinder, external = grey dashed)"),
    textColor: z.string().optional().describe("Label / subtitle colour inside the node (default: readable on the fill)"),
    tech: z.string().optional().describe("C4 technology (\"Spring Boot\", \"PostgreSQL\"): drawn as a \"[Spring Boot]\" line above the subtitle, which is the element's one-line description"),
    subtitle: z.string().optional().describe("Second, smaller grey line under the label, e.g. an IP address or a role"),
    shadow: shadowArg,
    gradient: z
      .union([z.string(), loose, z.null()])
      .optional()
      .describe('Shape nodes: gradient fill, a preset (sky, sunset, mint, grape, slate, peach, glow, spot) or {from, to (names or hex), kind: "linear"|"radial", angle (90 = top to bottom)}; overrides fill'),
    fillStyle: z.enum(["solid", "hachure", "cross-hatch", "zigzag", "zigzag-line", "dots", "dashed"]).optional().describe("Shape nodes: fill pattern (default solid)"),
    fillPattern: z
      .object({ weight: z.number().optional(), gap: z.number().optional() })
      .optional()
      .describe("Shape nodes with a pattern fill: hatch line width (weight 0.25-8 px) and spacing (gap 2-48 px), apart from the border width"),
    strokeStyle: lineStyle.optional().describe("Shape nodes: border style (default solid)"),
    zone: z.string().optional().describe("Id of the zone the node sits in"),
    lane: z.string().optional().describe("Id of the swimlane (build_diagram lanes) the node sits in; same as zone"),
    cell: z.string().optional().describe('Place in the grid instead of zone: "rowId/columnId" (e.g. "web/az-a"); "rowId/*" across a whole row or "*/columnId" across a whole column (a load balancer spanning the AZs: drawn between the two middle AZs)'),
    color: z.string().optional().describe("Stroke/text color (hex)"),
    fill: z.string().optional().describe("Fill color (hex), default white"),
    width: z.number().optional(),
    height: z.number().optional(),
    kind: z.string().optional().describe('Category for the legend, e.g. "Server"'),
    role: z
      .enum(["entry", "edge", "compute", "service", "data", "queue", "storage", "security", "monitoring", "external"])
      .optional()
      .describe("What the node is; the polished look colours it by role (entry blue, edge violet, compute teal, service sky, data green, queue orange, storage emerald, security red, monitoring slate, external gray dashed). Default: guessed from shape, kind, icon and label"),
    data: z.record(z.string(), z.any()).optional().describe("Custom properties, e.g. {ip, hostname}"),
    link: z.string().optional(),
    pinned: z.boolean().optional().describe("Keep this node in place: auto_layout, tidy, align and rebuilds (replace) don't move it"),
    badges: badgeList.optional().describe("Data badges from the node's data, e.g. [{kind: \"dot\", key: \"status\"}, {kind: \"text\", key: \"vlan\", position: \"top\"}]"),
    layer: z.string().optional().describe("Layer name or id (a new name creates the layer), e.g. \"Physical\" / \"Logical\""),
    tags: z.array(z.string()).optional().describe("Free-form tags, e.g. [\"prod\"]"),
    fontFamily: z.string().optional().describe('Label font, a name from list_fonts (e.g. "Montserrat Bold"); default: the look\'s (or typography.body)'),
    fontSize: z.number().min(8).max(96).optional().describe("Label size in px; default: the look's"),
    textOutline: z.union([z.object({ color: z.string(), width: z.number().optional() }), z.null()]).optional().describe("Halo around the label's letters, e.g. {color: \"white\", width: 3} for text over a busy fill"),
    strokeWidth: z.number().min(0.5).max(12).optional().describe("Border width in px (overrides emphasis)"),
    opacity: z.number().min(5).max(100).optional().describe("0-100"),
  })
  .describe("A node: a shape with a label, or an icon with a caption (polished look: icons sit on a rounded card in their role colours)");
const zone = z.object({
  id: z.string(),
  label: z.string().optional().describe("Title shown in the zone's top-left corner"),
  parent: z.string().optional().describe("Enclosing zone id (zones nest: cloud > VPC > subnet)"),
  icon: z.string().optional().describe("Small header icon left of the title: a stencil id or \"Collection:query\" (the AWS group icons for account / region / VPC / subnet, a cloud or product logo). Formal cloud diagrams put one on every container"),
  c4: z.enum(["system", "container", "enterprise"]).optional().describe("C4 boundary (look c4): dashed grey box, label suffixed [Software System] / [Container] / [Enterprise]"),
  color: z.string().optional().describe("Border/title color (hex); fill defaults to a light tint of it"),
  fill: z.string().optional(),
  style: lineStyle.optional(),
  locked: z.boolean().optional().describe("Default true (users can't drag it by accident)"),
  pinned: z.boolean().optional().describe("Keep the zone and its contents in place for auto_layout, tidy and rebuilds"),
  layer: z.string().optional().describe("Layer name or id (a new name creates the layer)"),
  tags: z.array(z.string()).optional(),
  folded: z.boolean().optional().describe("Build the zone folded to its title bar (contents hidden, arrows to them end on the zone); fold_zone opens it"),
  shadow: shadowArg.describe("Shadow under the zone (none by default), e.g. \"soft\" to lift a highlighted zone"),
  gradient: z.union([z.string(), loose, z.null()]).optional().describe("Gradient fill: a preset or {from, to, kind, angle}; null = flat. Polished zones fade softly by default"),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch", "zigzag", "zigzag-line", "dots", "dashed"]).optional().describe("Fill pattern, e.g. hachure for an untrusted or planned area"),
  pool: z.enum(["horizontal", "vertical"]).optional().describe("Make this zone a swimlane pool; its child zones of kind lane are stacked as rows (horizontal) or columns. build_diagram `lanes` is the short way"),
  kind: z
    .enum(["cloud", "region", "az", "vpc", "subnet-public", "subnet-private", "security-group", "autoscaling", "cluster", "namespace", "network", "dmz", "onprem", "trust", "tier", "group", "pool", "lane"])
    .optional()
    .describe(
      "What the zone is; sets its colour and dash the way architecture diagrams do (AWS: cloud dark outline, region/az dashed outlines, vpc violet, subnet-public green, subnet-private teal; cluster/namespace blue; network/onprem slate; trust red dashed; group plain dashed). Guessed from the label when absent; zones with no kind are neutral grey. Prefer kinds over colours.",
    ),
});
const arrowhead = z.enum(["arrow", "triangle", "triangle_outline", "dot", "circle", "circle_outline", "diamond", "diamond_outline", "bar", "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many", "none"]);
const kindStyle = z.object({
  color: z.string().optional(),
  style: lineStyle.optional(),
  weight: z.enum(["primary", "normal", "secondary"]).optional(),
  head: arrowhead.optional(),
  tail: arrowhead.optional(),
  flow: flowArg.describe("Flow animation for every arrow of this kind (dashes march toward the arrowhead); an edge's own flow wins"),
});
const edge = z.object({
  id: z.string().optional(),
  from: z.string().describe("Node or zone id; in a grid also a column band grid.<column> or a cell grid.<row>.<column> (rows have no zone of their own)"),
  to: z.string().describe("Node or zone id (grid zones as for from)"),
  label: z.string().optional(),
  color: z.string().optional(),
  style: lineStyle.optional(),
  width: z.number().optional().describe("Stroke width in px (overrides weight)"),
  weight: z.enum(["primary", "normal", "secondary"]).optional().describe("primary = thick (main flows), normal (default), secondary = thin and faded (management, optional paths)"),
  arrow: z.enum(["end", "both", "none"]).optional().describe("Arrowheads shortcut, default end"),
  head: arrowhead.optional().describe("Arrowhead at the end (overrides arrow)"),
  tail: arrowhead.optional().describe("Arrowhead at the start"),
  routing: z.enum(["elbow", "straight", "curved"]).optional(),
  kind: z.string().optional().describe('Relationship type, e.g. "Traffic", "Replication": every arrow of a kind is drawn the same (see kinds) and the legend lists it'),
  step: z.number().int().min(1).max(99).optional().describe("Step number in a request/data flow: a numbered badge on the arrow (describe the steps in the diagram's `steps`); numbered steps also make a playable flow"),
  fromLabel: z.string().optional().describe("Small label beside the arrow's start: the source port / interface (eth0, ge-0/0/1) or cardinality (1)"),
  toLabel: z.string().optional().describe("Small label beside the arrow's end: the target port / interface or cardinality (1..*)"),
  cardinality: z.string().optional().describe('Data models: "1-1", "1-n", "n-n", "0-n" (start-end): crow\'s-foot ends'),
  reply: z.boolean().optional().describe("Sequence diagrams: this message answers an earlier one (dashed, open head)"),
  note: z.string().optional().describe("Sequence diagrams: a note under the message held by a curly brace, e.g. the payload it carries (\"userId=9876\\nrole=admin\"); several lines are fine"),
  jump: jumpArg,
  flow: flowArg.describe("Flow animation: the dashes of this arrow march toward the arrowhead (also via the edge's kind); false = none even if its kind flows"),
  shadow: shadowArg.describe("Shadow under the arrow, e.g. \"glow\" on the one path the diagram is about"),
  labelSize: z.number().min(8).max(48).optional().describe("Label font size in px"),
});
const layoutOpts = {
  direction: z.enum(["right", "down", "left", "up"]).optional().describe("Flow direction, default right. A diagram that lays out poorly is also tried the other way (right <-> down) and switched when that is clearly cleaner (result quality.directionSwitched); keepDirection: true prevents that"),
  keepDirection: z.boolean().optional().describe("Never switch the flow direction (see direction)"),
  layoutChoice: z.number().int().min(0).max(99).optional().describe("0 (default): the best-measuring layout; n: the n-th next distinct candidate layout (result quality.layouts says how many there are; wraps). What the Other layout button sets; kept in the spec for rebuilds"),
  algorithm: z
    .enum(["layered", "tree", "radial", "force", "grid", "circle", "orgchart", "mindmap", "timeline"])
    .optional()
    .describe("Default: the type's (layered without a type: best for flows and networks). tree: a hierarchy; radial: rings around the first node; force: organic; grid: packed rows; circle: everything on one ring (cycles, peer meshes); orgchart: top-down tree with compact subtrees; mindmap: the first node in the centre, branches balanced left and right; timeline: nodes in order along an axis, cards above and below"),
  spacing: z.number().optional().describe("Space between nodes, default 60"),
  routing: z.enum(["elbow", "straight", "curved"]).optional().describe("Connector style. Default: the type's; else elbow for layered / tree / org chart, curved for radial, force, circle and mind maps, straight for timelines"),
};
const placeOpts = {
  type: z
    .enum(DIAGRAM_TYPES)
    .optional()
    .describe(`What kind of diagram this is; it sets the layout, connectors, colours, shapes and legend the spec leaves open (explicit fields win). ${DIAGRAM_TYPES.join(", ")}. Leave it out only for architecture diagrams`),
  palette: z.enum(["role", "branch", "depth", "mono"]).optional().describe("Node colours: role (architecture: one hue per role), branch (each branch of a mind map its own hue), depth (levels of a hierarchy, strongest at the top), mono (one accent hue). Default: the type's"),
  accent: z.string().optional().describe("Accent hue for depth / mono / branch palettes: blue, sky, cyan, teal, emerald, green, lime, amber, orange, tangerine, red, rose, pink, fuchsia, purple, violet, indigo, brown, slate, gray"),
  x: z.number().optional().describe("Top-left corner; default right of the existing content"),
  y: z.number().optional(),
  title: z.string().optional().describe("Title text above the diagram"),
  subtitle: z.string().optional().describe("A smaller line under the title"),
  labelPosition: z.enum(["below", "right", "left"]).optional().describe("Caption position for every icon node without its own labelPosition (below = default, right / left = beside the icon)"),
  look: z.enum(["polished", "professional", "sketch", "blueprint", "whiteboard", "c4", "dark"]).optional().describe("The feel. c4: C4 model context / container / component views (give nodes `c4` and `tech`, boundaries zone `c4`, arrow labels 'what [protocol]'); dark: a dark rounded panel with neon zone outlines, light text and glowing main path (dark-mode docs, slides, dashboards). polished (default): showcase for slides, colour by node role on cards, soft shadows, gradient zones; professional: plain white nodes, no shadows (reports); blueprint: formal cloud / architecture documentation (bare icons, crisp kind-coloured containers, dark main arrows, no shadows or cards; pair with labelPosition right on key nodes); whiteboard: an engineer's working diagram (grid paper, pastel groups, monospace text, thin blue arrows, curved dotted side links, title card; pair with icon+text rows via labelPosition right and tech badges); sketch: hand-drawn lines and handwriting fonts (workshops, napkin explainers)"),
  lifelines: z.enum(["line", "column"]).optional().describe("Sequence diagrams: line (default) = head + dashed lifeline (UML); column = each participant a tall box and the messages run between them (service-to-service data flows, explainers; pairs well with look sketch, an actor shape for the user and edge notes for payloads)"),
  paper: z.enum(["grid", "dots", "dark", "none"]).optional().describe("Paper behind the diagram (part of the drawing and every export): grid, dots, dark (a dark rounded panel) or none. Default: the look's (whiteboard = grid, dark = dark)"),
  kinds: z.record(z.string(), kindStyle).optional().describe('Style per relationship kind, e.g. {"Traffic": {"color": "#1971c2", "weight": "primary"}, "Async": {"style": "dashed", "head": "triangle_outline"}}; kinds without an entry get a distinct colour'),
  legend: z.union([z.boolean(), z.string()]).optional().describe("Legend: true or its title; false = none. Default: the polished look adds one when there are 2+ roles or arrow kinds"),
  typography: z
    .object({
      title: z.string().optional(),
      subtitle: z.string().optional(),
      heading: z.string().optional().describe("Zone titles"),
      body: z.string().optional().describe("Node labels"),
      caption: z.string().optional().describe("Icon captions (default body)"),
      mono: z.string().optional().describe("Node subtitles (IPs, ids)"),
      edge: z.string().optional().describe("Arrow labels"),
      scale: z.number().min(0.75).max(1.5).optional().describe("Multiplies every text size"),
    })
    .optional()
    .describe('Fonts per text role, names from list_fonts. Default (polished): Montserrat Bold title, Inter body, IBM Plex Mono subtitles. E.g. {title: "Merriweather Bold"} for an editorial look, {title: "Bangers"} for a playful one; keep to 2-3 families'),
  titleColor: z.string().optional().describe("Title colour (name or hex); default slate-900 in polished"),
  titleRule: z.boolean().optional().describe("Hairline under the title block across the diagram (polished default true)"),
  autoIcons: z.boolean().optional().describe("Default true: a node with no icon or shape whose label is exactly an icon's name (\"Amazon S3\", \"Redis\", \"nginx\") gets that icon; the result lists them in autoIcons. false = keep plain shapes"),
  autoEmphasis: z.boolean().optional().describe("Default true: when no edge or kind sets a weight, the main path (entry points to data stores) becomes primary and monitoring/management arrows secondary; the result lists them in emphasis"),
  showData: z.array(z.string()).optional().describe('Node `data` keys shown as each node\'s subtitle when it has none, e.g. ["instanceType", "ip"]'),
  badges: badgeList.optional().describe("Badges for every node that has none of its own (e.g. a status dot on each)"),
  labelTemplate: z.string().optional().describe('Every node\'s label through a template: {label} = its label, %key% = a data value kept live (re-rendered when the property changes), e.g. "{label}\\n%ip%"'),
  views: z
    .array(
      z.object({
        name: z.string().describe('Page name, e.g. "Request flow"'),
        kinds: z.array(z.string()).optional().describe("Arrow kinds kept at full strength"),
        weights: z.array(z.enum(["primary", "normal", "secondary"])).optional().describe('Arrow weights kept, e.g. ["primary"] for the main path'),
        steps: z.boolean().optional().describe("Keep the numbered steps' arrows"),
        nodes: z.array(z.string()).optional().describe("Node ids kept besides the ends of kept arrows"),
      }),
    )
    .optional()
    .describe("Extra pages: the whole diagram becomes the first frame, and each view a copy below it where everything outside the view is faded (e.g. one page per flow). Frames export as PDF/PPTX pages."),
  steps: z.array(z.string()).optional().describe('What each numbered step does, steps[0] = step 1 (e.g. "User resolves app.example.com in Route 53"); listed with badges under the diagram'),
  legendIcons: z.enum(["auto", "all", "none"]).optional().describe("Icon rows in the legend: auto (default; captioned icons explain themselves, so only icons with a kind), all, none"),
  zoom: z.boolean().optional().describe("Zoom the view to the new diagram (default true)"),
};
tool(
  "build_diagram",
  [
    "Build a whole diagram in one step (one undo step): nodes (shapes or stencil icons with captions), edges (bound arrows) and zones (nested tinted boxes like VPC > subnet),",
    "laid out automatically and connected with arrows that re-route when nodes move. The main 'draw me X' tool. Set `type` (architecture, network, flowchart, process, hierarchy, mindmap, sequence, state, erd, timeline, cycle, hub, concept): it picks the layout (layered flow, org chart, mind map, timeline, radial, circle, force, sequence lifelines), the connectors (elbow, curved, straight) and the colours (by role, branch, level or one accent) that suit that kind of diagram.",
    "Ids you give become element ids. It tries several layouts, keeps the cleanest (arrows moved apart, labels on free stretches) and returns ids, bounds, warnings (e.g. icons not found) and `quality`:",
    "score (lower is better), arrowsOnTopOfEachOther, arrowsThroughNodes, labelsColliding, crossings and `advice` (what to change in the spec if it is crowded), and `design` {score 0-100 (higher is better), issues [{rule, message, fix}]}: how it looks (title, legend, arrow hierarchy, fonts, contrast, text that doesn't fit). Read `quality` and `design`, then check the result with screenshot.",
    "Looks: look polished (default, the showcase look: nodes coloured by `role` (tint fill + deeper stroke of one hue per role), icons on rounded role-coloured cards, soft shadows (elevated on primary nodes, which also get a soft gradient), zones fading softly, a title block with a hairline, secondary arrows dashed, and a legend added automatically when there are 2+ roles or kinds), professional (plain white nodes) or sketch (when the user asks for hand-drawn); title + subtitle; node shapes include cylinder (database), cloud, queue, document, actor (person), server, hexagon, folder; node emphasis primary/muted and subtitle (IP, role); arrows have weight primary/normal/secondary, head/tail arrowheads (triangle, dot, diamond, crowfoot_many for ER), and a kind whose style is shared (kinds) and shown in the legend.",
    "Drawing well: keep to about 40 arrows or fewer; mark the main path's arrows primary and management or optional ones secondary; draw one arrow to a ZONE (from/to may be a zone id) instead of one per node; give a label only to short arrows; one colour per kind of relationship (use `kind` and a legend); if `advice` says a node has many arrows or an arrow is very long, change the spec and build again rather than accepting it.",
    "Changing a built diagram: the diagram keeps its spec (result `diagram` id). To change its structure (nodes, zones, grid, edges, steps, views), get_diagram_spec, edit the spec and call build_diagram with it and `replace: <diagram id>`: a clean rebuild in the same place, one undo step. This beats many move / update / raw_update calls, which leave arrows and badges out of place.",
  ].join(" "),
  {
    drawing,
    nodes: z.array(node),
    edges: z.array(edge).optional(),
    zones: z.array(zone).optional(),
    lanes: z
      .object({
        id: z.string().optional().describe('Pool id (default "pool")'),
        title: z.string().optional().describe("Pool title, e.g. \"Order process\""),
        orientation: z.enum(["horizontal", "vertical"]).optional().describe("horizontal (default) = lanes are rows and the flow runs left to right (use direction right); vertical = columns, flow top to bottom (direction down)"),
        parent: z.string().optional().describe("Zone the pool sits in"),
        lanes: z.array(z.union([z.string(), z.object({ id: z.string(), label: z.string().optional() })])).describe("Lanes in order (top to bottom / left to right): who or what does the steps (Customer, Sales, Warehouse)"),
      })
      .optional()
      .describe("Swimlanes: one pool split into lanes; nodes join a lane with `lane`. Lanes are stacked in this order and each keeps the nodes' positions along the flow, so a process reads across the lanes"),
    grid: z
      .object({
        id: z.string().optional().describe('Default "grid"; zone ids become "<id>.<column>" and "<id>.<row>.<column>"'),
        label: z.string().optional().describe("Title of a zone drawn around the whole grid (none = no outer zone)"),
        parent: z.string().optional().describe("Zone the grid sits in, e.g. the VPC"),
        rows: z.array(z.union([z.string(), z.object({ id: z.string(), label: z.string().optional(), kind: zone.shape.kind })])).describe("Top to bottom. Usually tiers (public / web / app / data subnets; kind subnet-public / subnet-private is read from the label); or the AZs when the tiers are the columns"),
        columns: z.array(z.union([z.string(), z.object({ id: z.string(), label: z.string().optional(), kind: zone.shape.kind })])).describe("Left to right, drawn as full-height bands. Usually availability zones (kind az: dashed); for a left-to-right flow make the tiers the columns and the AZs the rows"),
        cells: z.record(z.string(), z.string()).optional().describe('Cell titles that differ from the row label, by "row/column", e.g. {"public/az-a": "Public 10.0.1.0/24"}'),
        fixed: z.boolean().optional().describe("Keep rows and columns as given. By default a grid that runs against the flow (AZ columns in a left-to-right diagram, AZ rows in a top-down one) is also tried swapped, and the swap is kept when it scores clearly better (quality.gridSwapped; zone ids then follow the swapped grid)"),
      })
      .optional()
      .describe(
        "Rows x columns of zones laid out as an aligned grid: the way to draw subnets per availability zone (AWS: VPC > AZ columns > one subnet per tier). Nodes join a cell with `cell`; draw each AZ's instances in its own cell (web-a, web-b) and arrows from a spanning node (ALB) to both.",
      ),
    ...layoutOpts,
    iconSize: z.number().optional().describe("Icon size (longest side), default 64"),
    shadow: shadowArg.describe("Default shadow for every node (a node's own shadow wins); e.g. \"soft\" for a card look. Same values as node shadow"),
    jump: jumpArg.describe("Default line jump for every arrow (an edge's own jump wins): arc or gap where arrows cross; good when quality.crossings stays above 0"),
    replace: z.union([z.string(), z.boolean()]).optional().describe("Rebuild an earlier diagram in its place (its `diagram` id, or true when the drawing has only one): the old elements go, the new ones take its spot, one undo step"),
    flows: z.array(walkthroughArg).optional().describe("Named walkthroughs saved with the drawing (see set_flow): steps name node, zone and edge ids of this spec. Numbered edge `step`s also make a flow \"<title> steps\" by themselves"),
    tables: z
      .array(
        z.object({
          id: z.string().describe("Node id of the table: edges may connect to it"),
          rows: z.array(z.array(z.union([z.string(), z.number()]))).describe("Cell texts, row by row"),
          header: z.boolean().optional(),
          columnWidths: z.array(z.number()).optional(),
          style: tableStyleArg.optional(),
          zone: z.string().optional(),
          cell: z.string().optional(),
          pinned: z.boolean().optional(),
        }),
      )
      .optional()
      .describe("Tables laid out with the nodes (a VLAN list beside the network, a port map in its zone); each is one box in the layout"),
    ...placeOpts,
  },
  call("build_diagram"),
);
tool(
  "mermaid_to_scene",
  "Turn Mermaid text into a diagram. Flowcharts (flowchart/graph: shapes, labelled links, subgraphs -> zones, style/classDef colors) get the same ELK layout and elbow arrows as build_diagram; other Mermaid types (sequence, class, ...) are converted by Mermaid itself.",
  { drawing, mermaid: z.string(), ...layoutOpts, ...placeOpts },
  call("mermaid_to_scene"),
);
tool(
  "import_diagram",
  [
    "Build a diagram from text in a file or inline. format csv | yaml | mermaid (guessed from the path extension .csv/.tsv, .yaml/.yml, .mmd).",
    "CSV host list: columns name (or device/host), type or icon (stencil search text, e.g. Firewall), kind, zone (\"Prod / DMZ\" nests), connects_to (names separated by ; or |), and any other column as a property (ip, hostname, vlan, role, owner, url, notes, ...). CSV connection list: columns from, to, optional label, from_port / to_port (labels beside the arrow ends).",
    "YAML: the build_diagram spec written as YAML (nodes list or map, zones, edges, direction) with shortcuts: a node can be just a name; an edge can be a string like `web -> db: SQL`, `a <-> b`, `a -- b`.",
    "Mermaid: same as mermaid_to_scene. Same layout, zones, icons and elbow arrows as build_diagram; returns warnings (icons not found, nodes created from links). One undo step.",
  ].join(" "),
  { drawing, format: z.enum(["csv", "yaml", "mermaid", "d2", "structurizr"]).optional(), text: z.string().optional(), path: z.string().optional().describe("Absolute path of a .csv/.yaml/.mmd/.d2/.dsl file (D2 and Structurizr DSL: a common subset)"), ...layoutOpts, ...placeOpts },
  call("import_diagram"),
);
tool(
  "route_around",
  "Re-route arrows so they go around the shapes in their way (right angles, a steady distance from other shapes), keeping the sides they leave and arrive on. ids: these arrows (default: every arrow in the drawing). Use after moving things or when arrows cross shapes. One undo step.",
  { drawing, ids: ids.optional() },
  call("route_around"),
);
tool("list_templates", "List starter diagram templates (3-tier web app, AWS VPC, GCP project, home network, k8s cluster, homelab).", {}, call("list_templates"), {
  readOnlyHint: true,
});
tool(
  "apply_template",
  "Insert a starter diagram template (see list_templates). Icons come from the stencil library; missing packs fall back to plain shapes (reported in warnings). Edit the result with the element tools.",
  { drawing, name: z.string(), ...layoutOpts, ...placeOpts },
  call("apply_template"),
);
tool(
  "create_zone",
  "Draw a zone (VPC, subnet, VLAN, rack, ...): a tinted box with a title, around the given elements (ids, with padding) or at x/y/width/height. Placed behind its contents and locked; moving the zone moves its contents. Nested automatically when the members share a zone, or via parent.",
  {
    drawing,
    label: z.string().optional(),
    ids: ids.optional(),
    id: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    parent: z.string().optional(),
    kind: zone.shape.kind,
    color: z.string().optional().describe("Border/title color (hex); default from kind (or the label), else blue"),
    fill: z.string().optional().describe("Fill (hex), default a light tint of color"),
    style: lineStyle.optional(),
    padding: z.number().optional().describe("Space around the members, default 24"),
    locked: z.boolean().optional(),
  },
  call("create_zone"),
);
tool(
  "add_legend",
  "Add (or replace) a legend: one row per arrow kind, shape kind and node role, and icon rows as `icons` says (captioned icons explain themselves, so by default only icons with a kind are listed). More than 8 rows go in two columns. Default position: under the diagram, right-aligned.",
  {
    drawing,
    ids: ids.optional().describe("Only these elements (default all)"),
    title: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    replace: z.boolean().optional(),
    icons: z.enum(["auto", "all", "none"]).optional().describe("Icon rows: auto (default: icons with a kind or no caption), all, none"),
  },
  call("add_legend"),
);
tool(
  "auto_layout",
  "Re-arrange existing shapes, icon nodes, groups and zones with ELK, using their arrows as edges (keeps the top-left corner). Follows the drawing: flow direction read from the arrows when clear, nodes kept in their reading order, notes next to a shape travel with it. Like build_diagram it picks the cleanest of several layouts and returns `quality` (score, arrows on top of each other or through nodes, colliding labels, advice). Optional ids limit it to part of the drawing; routing switches all affected arrows. Pinned elements (pin) keep their exact boxes: the rest is laid out and kept clear of them; result `kept` lists them.",
  {
    drawing,
    ids: ids.optional(),
    ...layoutOpts,
    type: z.enum(DIAGRAM_TYPES).optional().describe("Lay it out as this kind of diagram: the type's algorithm, direction and connectors (hierarchy = org chart, mindmap, timeline, cycle = circle, hub = radial, concept = force, flowchart = flow down, ...); explicit algorithm / direction / routing win"),
    onlyIfBetter: z.boolean().optional().describe("Leave the drawing as it is unless the new layout scores clearly better than the current one (result has unchanged: true, scoreBefore)"),
    makeRoom: z.boolean().optional().describe("With ids: push the shapes around a selection that grew out of its way (default true)"),
    force: z.boolean().optional().describe("Run even on a grid diagram (which it would flatten; rebuild grids with build_diagram {replace} instead)"),
  },
  call("auto_layout"),
);
tool(
  "tidy",
  "Tidy a drawing WITHOUT re-laying it out (one undo step): keeps the arrangement, lines up rows and columns that nearly line up, evens nearly even gaps, pushes overlapping nodes apart, grows zones to fit, re-routes the arrows of moved shapes. Applied only if it measures no worse (overlap fixes always apply). Pinned elements never move: rows line up on them and overlaps are pushed off them (result `kept`). Returns counts (rows, columns, evened, overlaps), scoreBefore/score, or unchanged: true. Use it after hand edits or small agent edits; use auto_layout for a full re-layout.",
  { drawing, ids: ids.optional().describe("Only these (with their groups, labels, zone contents); default the whole drawing") },
  call("tidy"),
);

// stencils
tool(
  "search_stencils",
  'Search the stencil library (vendor icon packs + the user\'s own stencils), e.g. "ec2", "cloud run", "router", "firewall". Empty query lists a collection. For a diagram, pass `queries` (one per node kind) to get the best hits for all of them in one call.',
  { query: z.string().optional(), queries: z.array(z.string()).max(60).optional().describe('Several searches at once, e.g. ["postgres", "redis", "nginx", "kafka"]: returns {results: {query: [up to 5 hits]}}'), collection: z.string().optional(), limit: z.number().int().optional() },
  call("search_stencils"),
  { readOnlyHint: true },
);
tool("list_collections", "List stencil collections (AWS, Azure, GCP, Kubernetes, Network, Logos, My Stencils, ...) with item counts.", {}, call("list_collections"), { readOnlyHint: true });
tool(
  "place_stencil",
  [
    "Insert a stencil by id (from search_stencils). Icons become an icon node: icon + caption (item name, custom text, or false for none); arrows connect to the node so they never cross the caption.",
    "Position: x/y (centre of the icon), or right_of/left_of/above/below an element id (gap default 80, icon centres aligned), or inside a frame/zone id. Default: right of everything.",
    "Optional color (hex, recolors SVG icons) and size (icon's longest side, default 64). iconStyle: \"original\" or a hand-drawn look (pen, marker, pencil, crayon, ink, line-art, hatch, wobble) or {preset, ...tweaks}; default follows the user's icon setting (hand-drawn in Sketch style). The caption's font follows the user's names setting (by default handwritten, Excalifont, under hand-drawn icons). A node placed across a zone border gets a canvas-colored backing so the border line doesn't cross it (mask:false to turn off).",
    "Returns `node` (connect arrows to it), `icon` (the image) and `label`.",
  ].join(" "),
  {
    drawing,
    id: z.string(),
    x: z.number().optional(),
    y: z.number().optional(),
    right_of: z.string().optional(),
    left_of: z.string().optional(),
    above: z.string().optional(),
    below: z.string().optional(),
    inside: z.string().optional(),
    gap: z.number().optional(),
    label: z.union([z.string(), z.literal(false)]).optional(),
    color: z.string().optional(),
    size: z.number().optional(),
    mask: z.boolean().optional(),
    iconStyle: iconStyle.optional(),
  },
  call("place_stencil"),
);
// components (item 19)
tool(
  "list_components",
  "The drawing's components (linked reusable parts): id, name, version, element count, size, default label and how many instances are placed.",
  { drawing },
  call("list_components"),
  { readOnlyHint: true },
);
tool(
  "create_component",
  "Turn elements (with their groups and labels) into a component of this drawing; they become its first instance. Copies placed with place_component stay linked: update_component changes them all, each keeps its own label, properties and colours. Saved in the drawing (not in the stencil library). Returns the component and the instance's ids.",
  { drawing, ids, name: z.string().describe("Component name, unique in the drawing (e.g. \"Server\")") },
  call("create_component"),
);
tool(
  "place_component",
  "Place a linked instance of a component. Position like place_stencil: x/y (centre of its main shape), right_of/left_of/above/below an element id (gap default 80), inside a frame/zone; default right of everything. label: the instance's own label text; properties: its own properties (ip, hostname, ...); scale: uniform size factor. Returns ids, `node` (connect arrows to it) and `label`.",
  {
    drawing,
    name: z.string().describe("Component name or id"),
    x: z.number().optional(),
    y: z.number().optional(),
    right_of: z.string().optional(),
    left_of: z.string().optional(),
    above: z.string().optional(),
    below: z.string().optional(),
    inside: z.string().optional(),
    gap: z.number().optional(),
    label: z.string().optional(),
    properties: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    scale: z.number().positive().optional(),
  },
  call("place_component"),
);
tool(
  "update_component",
  "Save an edited instance as the component's new definition (version + 1) and update every instance (one undo step). ids: elements of the instance you edited (any one member finds it); extra plain element ids are added to the component. Instances keep their position, size, label, properties, colours and arrows; fields an instance overrides (placed with its own label/properties) are not taken into the definition.",
  { drawing, name: z.string().describe("Component name or id"), ids },
  call("update_component"),
);
// master page (item 21)
const anchor = z
  .object({
    corner: z.enum(["tl", "tr", "bl", "br"]).optional().describe("Frame corner (default br = bottom right)"),
    dx: z.number().optional().describe("px in from the corner's side (default 20)"),
    dy: z.number().optional().describe("px in from the corner's top/bottom (default 20)"),
  })
  .describe("Where on every frame: a corner plus an inward offset");
tool(
  "set_master",
  "Master page: a title block (or logo, legend, footer) drawn once and shown on every frame (page) as a locked copy, and in every export. Give ids (those elements become the master and leave the canvas; their place in their frame becomes the anchor), template (simple | engineering | network starter title block) or component (an existing component's name or id). Without any of those it changes the current master (anchor, fields, enabled). Texts of the master may hold fields filled per page: {title} {page} {pages} {date} {file} {version} {author}; pages are frames in reading order. New frames get it, deleted frames lose it, moved / resized frames keep it at the anchor. Drawings without frames show it in exports only. One undo step. To change its look, edit one copy's elements and call update_component with the master's name.",
  {
    drawing,
    ids: ids.optional(),
    template: z.enum(["simple", "engineering", "network"]).optional(),
    component: z.string().optional(),
    anchor: anchor.optional(),
    fields: z.object({ title: z.string().optional(), author: z.string().optional() }).optional().describe("{title} (default: the file name) and {author}; \"\" clears"),
    enabled: z.boolean().optional().describe("false hides it on every page (kept for later)"),
    frame: z.string().optional().describe("With show: a frame name or id to switch the master on/off for that page alone"),
    show: z.boolean().optional(),
  },
  call("set_master"),
);
tool(
  "remove_master",
  "Remove the master page: every frame loses its title block (one undo step). The component stays in the drawing as a plain component.",
  { drawing },
  call("remove_master"),
);
// sequence view (item 30)
tool(
  "sequence_from_flow",
  "Draw a flow as a sequence diagram in a frame beside the drawing (one undo step): a lifeline per participant node in order of first appearance (with its icon or colours), one message per step between its two nodes (the step's arrow gives the direction; one node = a message to it from the last participant; no node = a note), the caption as the message label, a message straight back marked as a reply, sub-flows as nested boxes. Drawn again in place when called again or when the flow changes. Returns the frame id, participants and messages.",
  {
    drawing,
    flow: z.string().describe("Flow name or id (list_flows)"),
    x: z.number().optional().describe("Frame top-left (default right of the drawing; an existing frame keeps its place)"),
    y: z.number().optional(),
  },
  call("sequence_from_flow"),
);
// swimlanes (item 24)
tool(
  "create_swimlanes",
  "Insert a swimlane pool: a titled zone (kind pool) split into lanes (zones of kind lane), stacked as rows (orientation horizontal, default) or columns (vertical). Shapes put in a lane (zone: <lane id>, or dropped there by hand) belong to it and move with it; lanes grow to hold what is in them. One undo step. Returns the pool id and each lane's id and box. Default place: the middle of the view; default sizes 760 x 160 per row, 240 x 480 per column.",
  {
    drawing,
    lanes: z.union([z.number(), z.array(z.string())]).optional().describe("Lane names in order, or a count (default 3)"),
    orientation: z.enum(["horizontal", "vertical"]).optional(),
    title: z.string().optional().describe('Pool title (default "Pool"; "" for none)'),
    id: z.string().optional().describe("Pool id; lanes get <id>.lane1, <id>.lane2, ..."),
    x: z.number().optional(),
    y: z.number().optional(),
    laneSize: z.number().optional().describe("Each lane's size along the stacking direction (row height / column width)"),
    size: z.number().optional().describe("Size across the lanes (row width / column height)"),
  },
  call("create_swimlanes"),
);
tool(
  "update_swimlanes",
  "Change a swimlane pool, one change per call (one undo step): add {label?, before? | after?: lane id} (default after the last lane), remove (lane id; its contents and their arrows go with it), move {lane, to: position 0..n-1}, resize {lane, size} (later lanes shift), size (px across all lanes), orientation (rows <-> columns). Lanes keep their contents in place relative to the lane. Rename a lane with update_elements {id: <lane>, label}; fold one with fold_zone.",
  {
    drawing,
    pool: z.string().describe("The pool's id (or its title or one of its lanes)"),
    add: z.object({ label: z.string().optional(), before: z.string().optional(), after: z.string().optional() }).optional(),
    remove: z.string().optional(),
    move: z.object({ lane: z.string(), to: z.number() }).optional(),
    resize: z.object({ lane: z.string(), size: z.number() }).optional(),
    size: z.number().optional(),
    orientation: z.enum(["horizontal", "vertical"]).optional(),
  },
  call("update_swimlanes"),
);
// collapsible zones (item 23)
tool(
  "fold_zone",
  "Fold a zone to its title bar (folded: true) or open it again (false; omitted = toggle). Folded: the zone keeps its width, its title reads \"▸ Title (n)\", everything inside is hidden (not drawn, not selectable, left out of exports and lint), arrows from outside to hidden shapes end on the zone; unfolding restores the size, the title and each arrow's old end (routed again). One undo step. id may be the zone or its title; {all: true, folded: false} unfolds every zone. auto_layout and tidy lay folded zones out open and fold them again.",
  { drawing, id: z.string().optional(), folded: z.boolean().optional(), all: z.boolean().optional() },
  call("fold_zone"),
);
// layers and tags (item 22)
tool(
  "list_layers",
  "The drawing's layers, top first: id, name, visible, locked, element count, which one is active (new shapes go there); plus every tag in use with its count and the tag filter if one is on.",
  { drawing },
  call("list_layers"),
);
tool(
  "set_layer",
  "Create or change a layer (a new name creates it). visible false hides its elements (not drawn, not selectable, left out of exports by default); locked true keeps them shown but unselectable; name renames; index moves it (0 = top); active true makes new shapes land in it; ids moves those elements into it; delete true removes it (its elements go to the default layer). tagFilter (a list of tags, or null) shows only elements with one of those tags (layer optional then). Saved with the drawing; not undo steps.",
  {
    drawing,
    layer: z.string().optional().describe("Layer name or id"),
    name: z.string().optional(),
    visible: z.boolean().optional(),
    locked: z.boolean().optional(),
    index: z.number().optional().describe("Position, 0 = top"),
    active: z.boolean().optional(),
    ids: ids.optional().describe("Elements to move into the layer (whole groups, labels and zone titles follow)"),
    delete: z.boolean().optional(),
    tagFilter: z.union([z.array(z.string()), z.null()]).optional(),
  },
  call("set_layer"),
);
// tables (item 20)
tool(
  "add_table",
  "Add a table (IP plans, port maps, VLAN lists, host inventories, revision tables, ER entities): real rows x columns of cells, the first row a header by default. Rows grow with wrapped text. Position: x/y = top-left, or right_of/left_of/above/below an element id (gap default 80), inside a frame/zone; default right of everything. Returns the table id (connect arrows to it; update_table changes it). get_scene lists it as type \"table\" with its cells.",
  {
    drawing,
    rows: z.array(z.array(z.union([z.string(), z.number()]))).describe("Cell texts, row by row (first row = header unless header: false); short rows are padded"),
    header: z.boolean().optional().describe("First row is a header (default true)"),
    columnWidths: z.array(z.number()).optional().describe("Column widths in px (default: fitted to the text, 80-320)"),
    align: alignArg.optional(),
    style: tableStyleArg.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    right_of: z.string().optional(),
    left_of: z.string().optional(),
    above: z.string().optional(),
    below: z.string().optional(),
    inside: z.string().optional(),
    gap: z.number().optional(),
  },
  call("add_table"),
);
tool(
  "update_table",
  "Change a table (id = the table, or any of its cells) in one undo step. Applied in this order: rows (replace all cell texts; the table takes their size), insertRow / deleteRow / insertCol / deleteCol (index, 0 = first; -1 inserts at the end; count = how many), set (cell texts), columnWidths, header, align, style, cellStyle (per-cell fill, text colour, font size, font, alignment). Cells keep their ids, colours and arrows where they still exist. Returns the cells and the table as Markdown.",
  {
    drawing,
    id: z.string().describe("The table's id (or one of its cells)"),
    rows: z.array(z.array(z.union([z.string(), z.number()]))).optional(),
    insertRow: z.number().int().optional(),
    deleteRow: z.number().int().optional(),
    insertCol: z.number().int().optional(),
    deleteCol: z.number().int().optional(),
    count: z.number().int().min(1).optional().describe("How many rows / columns insertRow, insertCol, deleteRow and deleteCol add or remove (default 1)"),
    set: z.array(z.object({ r: z.number().int(), c: z.number().int(), text: z.union([z.string(), z.number()]) })).optional().describe("Cell texts to set, by row r and column c (0-based)"),
    columnWidths: z.array(z.number()).optional(),
    header: z.boolean().optional(),
    align: alignArg.optional(),
    style: tableStyleArg.optional(),
    cellStyle: z
      .array(
        z.object({
          r: z.number().int(),
          c: z.number().int(),
          toR: z.number().int().optional().describe("Last row of a block (default r)"),
          toC: z.number().int().optional().describe("Last column of a block (default c)"),
          fill: z.string().nullable().optional().describe("Cell fill colour (#rrggbb)"),
          textColor: z.string().nullable().optional(),
          fontSize: z.number().nullable().optional(),
          font: z.string().nullable().optional().describe("Font name (list_fonts)"),
          align: z.enum(["left", "center", "right"]).nullable().optional(),
        }),
      )
      .optional()
      .describe("A look of their own for cells or blocks of cells (null = back to the table's). Kept through re-layouts, header toggles and style changes; rows regrow for a bigger font."),
  },
  call("update_table"),
);
tool(
  "save_as_stencil",
  "Save elements (given ids, or the current selection) into the stencil library as a reusable stencil. Collection default: My Stencils.",
  { drawing, name: z.string(), ids: ids.optional(), collection: z.string().optional(), tags: z.array(z.string()).optional() },
  call("save_as_stencil"),
);
tool(
  "add_stencil_file",
  "Copy an SVG/PNG/.excalidrawlib file (or a folder of them) into the stencil library.",
  { path: z.string().describe("Absolute path"), collection: z.string().optional() },
  call("add_stencil_file"),
);
tool("delete_stencil", "Delete a stencil from the library (files go to the Trash; an entry of an imported .excalidrawlib pack is removed from that file for good). Drawings that use it keep their copy.", { id: z.string() }, call("delete_stencil"), {
  destructiveHint: true,
});

// colors
tool(
  "recolor",
  "Recolor elements: SVG icons get the color (null restores their original colors); shapes, text and arrows get it as stroke color (fill:true also sets shape fill).",
  { drawing, ids, color: z.string().nullable(), fill: z.boolean().optional() },
  call("recolor"),
);
tool("get_color", "Read an element's real color (dominant color for icons).", { drawing, id: z.string() }, call("get_color"), { readOnlyHint: true });

// review
tool(
  "lint_diagram",
  [
    "Check a drawing for common diagram problems. Run it after build_diagram, mermaid_to_scene, apply_template or a batch of edits, and when asked to review a diagram (together with screenshot).",
    "Rules: overlap (warning: two nodes' boxes overlap; containment in zones/frames is fine), unconnected-arrow (warning: an arrow with a free start/end; `ends` says which), unlabeled-node (info: shape without label, icon without caption), missing-ip (info: only when some nodes have an ip in their data, the labelled nodes that lack one), off-palette-color (info: a stroke/fill color outside the app palettes and themes), edge-overlap (warning: two arrows run on top of each other), label-collision (warning: an arrow label sits under a node, zone title, another label or arrow; fix moves it to a free stretch), edge-through-node (warning: an arrow runs through a node it does not connect; fix re-routes it around), crowded-node (info: 7+ arrows meet at one node), long-edge (info: an arrow longer than 60% of the diagram), zone-split-flow (warning: the flow leaves a zone and comes back into it, e.g. raw and curated data in one zone with the processing outside between them; regroup by stage), zone-colors (info: more than 4 zone colours without zone kinds), legend-too-big (info: a legend with more than 10 rows). Design rules (how it looks): design-title (info: 4+ nodes and no title), design-legend (info: 2+ arrow kinds or 3+ roles and no legend), design-hierarchy (info: 7+ arrows all the same width and colour), design-fonts (info: more than 3 font families), design-contrast (warning: text below WCAG contrast on its fill), design-tiny-text (warning: text under 11 px), design-text-overflow (warning: a label taller than its shape, a zone title wider than its zone), design-plain (info: every node the same fill and no icons). Each design message ends with the fix.",
    "Each issue: {rule, severity, id, label, message, other? (overlap partner), ends?, fix?}; summary counts per rule; warnings first, then top-left to bottom-right.",
    "fix:true applies every safe fix as ONE undo step (binds free arrow ends to a node within 40px, snaps off-palette colors to the nearest palette color) and returns the issues left plus `fixed`. Overlaps, labels and IPs are never changed automatically: fix them with move / update_elements.",
  ].join(" "),
  {
    drawing,
    fix: z.boolean().optional().describe("Apply all safe fixes (one undo step)"),
    rules: z
      .array(z.enum(["overlap", "unconnected-arrow", "unlabeled-node", "missing-ip", "off-palette-color", "edge-overlap", "label-collision", "edge-through-node", "crowded-node", "long-edge", "zone-split-flow", "zone-colors", "legend-too-big", "design-title", "design-legend", "design-hierarchy", "design-fonts", "design-contrast", "design-tiny-text", "design-text-overflow", "design-plain"]))
      .optional()
      .describe("Only these rules (default all)"),
  },
  call("lint_diagram"),
);

// palettes, themes, style presets
tool(
  "list_fonts",
  "List the fonts you can use as fontFamily (text elements, labels, update_elements, style presets, themes), by name. Categories: excalidraw (built in: Excalifont hand-drawn, Nunito, Comic Shanns, ...), fun (hand-drawn, cartoon, whiteboard: Caveat, Kalam, Permanent Marker, Bangers, ...), professional (Inter, Roboto, Open Sans, Lato, Montserrat, Merriweather, ...), mono (IBM Plex Mono, JetBrains Mono). Weights are separate names: 'Inter Bold', 'Caveat Bold'. Fonts a drawing uses are saved inside the file.",
  {},
  call("list_fonts"),
  { readOnlyHint: true },
);
tool(
  "list_palettes",
  "List color palettes and how to write colors. Everywhere a color is accepted (recolor, add_elements, update_elements, place_stencil, build_diagram) you can use hex (#ff9900), a ramp name (blue-600; plain 'blue' = blue-500; 22 hues x shades 50..900), a basic name (red, navy, mint, charcoal, ...) or 'transparent'. Pass palette:'ramp' to list every ramp name.",
  { palette: z.string().optional().describe("basic | ramp") },
  call("list_palettes"),
  { readOnlyHint: true },
);
tool(
  "list_themes",
  "List themes and style presets, each with its category (built-in and user-saved; they are the same in every drawing).",
  {},
  call("list_themes"),
  { readOnlyHint: true },
);
tool(
  "apply_theme",
  "Restyle a drawing with a theme (one undo step): roughness, corner roundness, font and stroke width of shapes, text and connectors, default-ink strokes re-inked, and (whole drawing only) the canvas background. Custom fills and colors are kept. Also sets defaults for new shapes. ids limits it to those elements (and their groups); background:false keeps the canvas color. Theme names: see list_themes.",
  { drawing, theme: z.string(), ids: ids.optional(), background: z.boolean().optional() },
  call("apply_theme"),
);
tool(
  "apply_style_preset",
  "Apply a named style preset (see list_themes; e.g. 'DMZ', 'Critical') or an inline style to elements. Labels follow. style fields: strokeColor, backgroundColor (names or hex), fillStyle, strokeWidth, strokeStyle (solid|dashed|dotted|short-dash|long-dash|dash-dot|dash-dot-dot|fine-dot|sparse-dot), roughness, opacity (0-100), roundness (sharp|round), fontFamily (slug like cascadia or a list_fonts name like \"Inter Bold\"), fontSize, shadow (preset name or object, null removes), gradient (preset name or {from, to, kind, angle}; rectangles/diamonds/ellipses; null = flat fill), fillPattern ({weight?, gap?} px: hatch line width and spacing; null = follow the stroke width). fillStyle: solid|hachure|cross-hatch|zigzag|zigzag-line|dots|dashed.",
  {
    drawing,
    ids,
    preset: z.string().optional(),
    style: z.record(z.string(), z.unknown()).optional(),
  },
  call("apply_style_preset"),
);
tool(
  "save_style_preset",
  "Save a style preset (kept across sessions, available in every drawing): either from an element's current look (id) or an inline style. Saving under a built-in's name overrides it.",
  {
    drawing,
    name: z.string(),
    category: z.string().optional().describe("Group in the panel (default 'My presets')"),
    id: z.string().optional().describe("Copy the style of this element"),
    style: z.record(z.string(), z.unknown()).optional(),
    description: z.string().optional(),
  },
  call("save_style_preset"),
);
tool("delete_style_preset", "Delete a user-saved style preset (built-ins can only be overridden).", { drawing, name: z.string() }, call("delete_style_preset"), {
  destructiveHint: true,
});
tool(
  "save_theme",
  "Save a custom theme (kept across sessions, available in every drawing). background and ink are colors; fontFamily one of virgil, helvetica, cascadia, excalifont, nunito, lilita-one, comic-shanns, liberation, or a font name from list_fonts (e.g. Inter, Caveat).",
  {
    drawing,
    name: z.string(),
    category: z.string().optional().describe("Group in the panel (default 'My themes')"),
    background: z.string(),
    ink: z.string(),
    fontFamily: z.string().optional(),
    roughness: z.number().optional().describe("0 none, 1 some, 2 lots"),
    roundness: z.enum(["sharp", "round"]).optional(),
    strokeWidth: z.number().optional(),
    description: z.string().optional(),
  },
  call("save_theme"),
);
tool("delete_theme", "Delete a user-saved theme (built-ins can't be deleted).", { drawing, name: z.string() }, call("delete_theme"), {
  destructiveHint: true,
});

// escape hatches
tool(
  "set_scene",
  "Replace all elements of a drawing with raw Excalidraw element JSON (one undo step). files: {fileId: {mimeType, dataURL}} for images.",
  { drawing, elements: z.array(loose), files: z.record(z.string(), loose).optional(), background: z.string().optional() },
  call("set_scene"),
  { destructiveHint: true },
);
tool(
  "raw_update",
  "Patch elements with raw Excalidraw JSON by id (new ids are added as full elements). For fields update_elements doesn't cover.",
  { drawing, elements: z.array(loose), files: z.record(z.string(), loose).optional() },
  call("raw_update"),
);

// ---------- prompts ----------
// Recipes Claude Code shows as /mcp__mydraw__<name>. TIDY_RECIPE (shared/recipes.ts) is also run by
// the app's "Tidy with Claude" through `claude -p`.

server.registerPrompt(
  "polish_diagram",
  {
    title: "Polish a diagram's look",
    description: "Claude restyles the drawing to mydraw's design guide: colour by role, fills, stroke weights, soft shadows, arrow kinds with their own colour and weight, a legend. Nothing is moved or renamed.",
    argsSchema: {
      drawing: z.string().optional().describe("Tab id, file path or title (default: the active drawing)"),
      focus: z.string().optional().describe("What matters most, e.g. 'make the request path stand out' or 'dark, high-contrast'"),
    },
  },
  ({ drawing: d, focus }) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text: POLISH_RECIPE(d ? `"${d}"` : "(the active one)", focus ? `, with the focus on: ${focus}` : "") } }],
  }),
);

server.registerPrompt(
  "document_diagram",
  {
    title: "Document a diagram",
    description:
      "Claude reads the drawing (scene, inventory, spec, screenshot, lint) without changing it and writes Markdown: overview, zones, nodes' roles, data flows, dependencies, single points of failure, open questions. Export format doc (or the app's Document button) adds the picture and the inventory table.",
    argsSchema: {
      drawing: z.string().optional().describe("Tab id, file path or title (default: the active drawing)"),
      focus: z.string().optional().describe("What matters most, e.g. 'the payment flow' or 'for the on-call runbook'"),
    },
  },
  ({ drawing: d, focus }) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text: DOCUMENT_RECIPE(d ? `"${d}"` : "(the active one)", focus ? `, with the focus on: ${focus}` : "") } }],
  }),
);

server.registerPrompt(
  "image_to_diagram",
  {
    title: "Rebuild a picture as a diagram",
    description:
      "Claude reads an image element of the drawing (get_image: a whiteboard photo, hand sketch or screenshot of an old diagram) and rebuilds it beside the picture as an editable diagram: nodes with their labels, icons from the stencil library, zones and arrows in roughly the same arrangement; then compares it with the picture and fixes what differs.",
    argsSchema: {
      drawing: z.string().optional().describe("Tab id, file path or title (default: the active drawing)"),
      image: z.string().describe("The image element's id (get_scene lists images)"),
      focus: z.string().optional().describe("What matters most, e.g. 'only the network part' or 'use AWS icons'"),
    },
  },
  ({ drawing: d, image, focus }) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text: IMAGE_RECIPE(d ? `"${d}"` : "(the active one)", focus ? `, with the focus on: ${focus}` : "", { attached: false, id: image }) } }],
  }),
);

server.registerPrompt(
  "tidy_diagram",
  {
    title: "Tidy a diagram with judgment",
    description: "Claude reads the drawing (scene + screenshot), works out roles and flow, then tidies it with tidy / auto_layout / align / distribute / route_around and checks with lint and a screenshot.",
    argsSchema: {
      drawing: z.string().optional().describe("Tab id, file path or title (default: the active drawing)"),
      focus: z.string().optional().describe("What matters most, e.g. 'the request path' or 'keep the zones where they are'"),
      keep: z.enum(["yes", "no"]).optional().describe("yes = keep the current arrangement (small moves only)"),
    },
  },
  ({ drawing: d, focus, keep }) => ({
    messages: [
      {
        role: "user" as const,
        content: { type: "text" as const, text: TIDY_RECIPE(d ? `"${d}"` : "(the active one)", focus ? `, with the focus on: ${focus}` : "", keep === "yes") },
      },
    ],
  }),
);

await server.connect(new StdioServerTransport());
