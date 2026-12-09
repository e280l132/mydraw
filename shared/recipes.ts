import { typeGuideLines } from "./diagramTypes";

// Recipes: step-by-step instructions for Claude. The MCP server offers TIDY_RECIPE as the
// `tidy_diagram` prompt (/mcp__mydraw__tidy_diagram) and the app's "Tidy with Claude" (Phase 10,
// shared/askClaude.ts) runs the same text through `claude -p`.

export const TIDY_RECIPE = (target: string, focus: string, keep: boolean) =>
  [
    `Tidy the mydraw drawing ${target} so it reads clearly${focus}. Work with the mydraw MCP tools.`,
    "",
    "1. Look first: list_drawings, then get_scene (ids, zones, arrows, kinds, properties) and screenshot. Say in one or two sentences what the diagram shows and what makes it hard to read.",
    "1b. If the diagram was built with build_diagram (get_diagram_spec returns its spec) and its structure is the problem (wrong nesting, nodes in the wrong zone, a grid that would read better transposed, too many arrows, the wrong `type` for what it shows), fix the SPEC and rebuild it with build_diagram {replace: <diagram id>} instead of moving elements one by one; then continue with step 5. Mention it in the report (hand edits made after the build are rebuilt from the spec).",
    "2. Understand the roles: entry points (users, internet, DNS, load balancers), the main path, services, data stores (databases, queues, storage), management/monitoring, external systems. Note which nodes are peers (web-1, web-2...) and which zones hold what. Elements with pinned: true were placed on purpose: tidy, auto_layout, align and rebuilds keep them where they are, so arrange the rest around them and never unpin them unless asked.",
    keep
      ? "3. Keep the user's arrangement: do NOT run auto_layout on the whole drawing. Start with `tidy` (small moves only), then fix specific problems by hand."
      : "3. Decide the arrangement that fits the KIND of diagram: a flow or architecture with entry points at the start (top or left), data stores at the end, management off to the side; a hierarchy top down (auto_layout algorithm orgchart); a mind map from its centre (algorithm mindmap); a cycle round a ring (circle); a hub radial; a timeline in order (timeline). A diagram built with build_diagram: set its spec's `type` and rebuild (step 1b). Otherwise, if the arrangement is far from that or messy, run auto_layout (with onlyIfBetter: true first; with the fitting algorithm, or a direction if the flow is clear); else start with `tidy`.",
    "4. Refine by meaning, which the automatic layout can't know: peers in a row with align + distribute (equal gaps), related nodes next to each other, a node into the zone it belongs to (update_elements or move, then tidy), labels only on short arrows, one arrow to a zone instead of many to its nodes, arrows `routing: \"elbow\"` or `route_around` where they cut through shapes.",
    "5. Check: lint_diagram (fix: true for the safe fixes), then screenshot again. Repeat 4-5 at most twice; stop when lint has no warnings and the screenshot reads cleanly.",
    "6. Never delete nodes, rename labels, or change colours or properties unless the user asked; only move, align, resize zones and re-route (or rebuild from the unchanged-in-meaning spec, step 1b). Never edit arrow points or positions with raw elements: use move, tidy, align, distribute and route_around, which keep arrows bound and step badges on their arrows. Each tool call is one undo step, so the user can step back.",
    "7. Finish with zoom_to_fit and a short report: what you changed and why, the lint result, and anything only the user can decide (e.g. a diagram with too many arrows to split).",
  ].join("\n");

/**
 * How a good mydraw diagram looks, whatever its type. Claude follows it in the Ask Claude box
 * (shared/askClaude.ts), in Polish (POLISH_RECIPE) and the MCP's polish_diagram prompt. Architecture
 * and network diagrams add ARCHITECTURE_GUIDE. build_diagram's `type` (shared/diagramTypes.ts)
 * applies the layout, connectors and colours each type calls for.
 */
export const DESIGN_GUIDE = [
  "Design guide for mydraw diagrams (follow it unless the user asks for something else):",
  "- Fit first: what KIND of diagram answers the request decides its shape. Set build_diagram `type` (it picks the layout, connectors, colours, meaningful shapes and whether a legend makes sense). A good fit beats decoration: a mind map has no legend or icons, an org chart no role colours, a timeline no arrows, a sequence no zones. Several things to show (structure AND a flow over time) = two diagrams, or `views`.",
  "- Meaning before layout, silently: the title (what it is), the one thing a reader should see first (the main path, the centre, the top of the hierarchy, the critical state), the groups, and what is a side detail. Then write ONE spec.",
  "- Title block: a `title`; a `subtitle` when it adds scope, a date or the takeaway.",
  "- Words: short node labels (1-4 words), the second fact in `subtitle`; edge labels only where they say something (a protocol, yes / no, an event, a verb in a concept map).",
  "- Emphasis: 1-3 key nodes emphasis primary; peripheral ones muted; side arrows weight secondary or dashed.",
  "- Feel, chosen on purpose from the request's words, audience and medium, never by habit (two diagrams in a row need not look alike):",
  "  * blueprint (formal docs, reference architectures, landing zones, wikis): look blueprint, direction down, nested zones with `kind` and a zone `icon` (account, region, VPC group icons), gateways sitting on their zone's outline (node `mount: {zone, side}`), icon nodes with `labelPosition: \"right\"` and a host/name `subtitle`, a thick dark main path, coloured `kinds` for side links.",
  "  * network map (WAN, MPLS, sites, topology): type network, `algorithm: \"radial\"` with one zone per site around the core (the hub goes in the middle, carriers above), edge `kinds` per link type (colour + weight, the speed as the edge label), leaves with name + address `subtitle`, external networks as `shape: \"cloud\"`, look professional; a title block with set_master when it is a document.",
  "  * whiteboard (an engineer's working view, internal, 'draw.io style'): look whiteboard (grid paper, monospace, pastel groups, a title card, curved dotted side links), icon rows with `labelPosition: \"right\"` inside groups, tech `badges` ({kind: \"icon\", stencil, position: \"top-right\"}) for the language/framework of each service.",
  "  * hand-drawn (workshops, explainers, 'what each call carries'): look sketch; for who-sends-what use type sequence (thin lifelines; `lifelines: \"column\"` only when the user wants tall service columns), `shape: \"actor\"` for people, edge `note` for the payload (drawn with a brace), replies `reply: true`; for structure, sketch with pastel fills.",
  "  * C4 (software architecture: system context, containers, components; developer wikis): look c4, nodes with `c4` (person, system, container, component, database, external), `tech` (\"[Spring Boot]\") and a one-line description as `subtitle`, boundaries as zones with `c4: \"system\" | \"container\"`, arrow labels \"what [protocol]\" (\"Reads orders [JDBC]\"), no icons. One level per diagram (context OR containers OR components).",
  "  * dark (dark-mode docs, dark slides, dashboards, 'neon'): look dark (dark panel, neon zone outlines, light text, glowing main path); icons stay; give the main path weight primary.",
  "  * showcase (slides, executives, customers; the default when nothing says otherwise): look polished, role colours, cards and shadows, a legend.",
  "  Also: look professional with typography {title: \"Merriweather Bold\"} for print reports; `palette` / `accent` set the colours (one accent hue for a calm diagram, branch colours for maps); `paper: \"grid\" | \"dots\"` puts any diagram on paper. At most 3 font families.",
  "- Size: about 40 arrows at most; draw one arrow to a zone instead of many to its nodes; split a crowded diagram (views, or two diagrams) rather than cramming it.",
  "- Change a built diagram by its spec: get_diagram_spec, edit, build_diagram {replace}. Arrangement problems are spec problems: type, algorithm, direction, node order, zones, edge weights. A node you place with move / update_elements is pinned, so later rebuilds keep it there: move only what the layout cannot get right, and say so. Never move arrows or badges with raw elements.",
  "- Check your work before you finish: read build_diagram's `quality` and `design` (fix every design issue it lists), take a screenshot and LOOK at it like a designer, run lint_diagram, and fix what fails, at most twice:",
  "  1. The layout fits what the diagram says: a hierarchy reads top down, a cycle goes round, a timeline runs left to right, a mind map radiates, a flow has one clear direction. If not, change type / algorithm / direction and rebuild.",
  "  2. No text is cut off or too small; text contrasts with its fill.",
  "  3. No arrow loops around the diagram, runs through a node or lies on another one.",
  "  4. Spacing is even: no cramped corner and no large empty area.",
].join("\n");

/** The extra rules for architecture and network diagrams (systems, cloud, infrastructure). */
export const ARCHITECTURE_GUIDE = [
  "For architecture and network diagrams (systems, cloud, infrastructure) also (the colour, card and legend rules are the showcase feel: a blueprint, network map, whiteboard or hand-drawn feel keeps its own look and only uses the ones that fit it):",
  "- Plan the main path in order (entry point -> ... -> data) and the side paths (DNS, monitoring, management, logging, backups): give those weight secondary or a dotted/dashed kind so the layout ignores them when placing nodes. Read left to right (direction right) for request flows, top to bottom (down) for networks and hierarchies.",
  "- Icons first: every node that is a product or a clear kind (AWS/Azure/GCP services, Kubernetes objects, nginx, postgres, redis, kafka, grafana, routers, firewalls, users) gets a stencil icon: search_stencils {queries: [...]} once for all of them, then use each best hit's id as the node's `icon`. Plain nodes named exactly like an icon get it automatically. Generic boxes use the right shape: cylinder for databases, queue, document, cloud for the internet/SaaS, actor for people, hexagon for services.",
  "- Colour by role, one hue per role (build_diagram does it): entry/users blue, network/edge violet, compute teal, services sky, data stores green, queues/streams orange, storage brown, security red, monitoring/management slate, external gray dashed. Give `role` when the guess from label/icon would be wrong.",
  "- Arrows in three weights: the hero path primary, normal, and management/monitoring/optional paths secondary. One `kind` per relationship (Traffic, Async, Replication, Management, Auth, ...), each with its own colour and dash in `kinds`, so the legend explains them. Arrowheads that mean something: triangle_outline for async, `both` for sync replication. Labels only on short arrows (protocol, port). Numbered `step`s + `steps` when the user wants to follow a flow; `views` for several flows.",
  "- Zones: give each zone a `kind` (cloud, region, vpc, az, subnet-public, subnet-private, security-group, cluster, namespace, network, dmz, onprem, trust, tier, group) instead of colours. Subnets per availability zone: build_diagram `grid` (rows = tiers, columns = AZs). Group by stage along the flow: if the flow leaves a zone and comes back into it, give each stage its own zone.",
  "- Model the real topology: one node per AZ instance when Multi-AZ matters, one node per Deployment (replicas in the subtitle) in Kubernetes. A node feeding three or more targets the same way is drawn as one trunk that splits when those arrows share a kind and carry no labels.",
  "- Legend: build_diagram adds one when there are 2+ roles or arrow kinds; keep it to about 8 rows. Effects with intent: an edge `shadow: \"glow\"` or `flow` animation only on the one path a diagram is about; `jump: \"arc\"` when arrows must cross.",
  "- build_diagram also tries the other flow direction for a diagram that lays out badly (quality.directionSwitched; keepDirection: true when the direction matters), and quality.layouts says how many distinct layouts it found: layoutChoice n picks another one.",
].join("\n");

/**
 * What kind of diagram to draw: the types build_diagram knows (shared/diagramTypes.ts) and when
 * each fits. Sent to Claude before a diagram is built or changed.
 */
export const TYPE_GUIDE = [
  "FIRST decide what kind of diagram answers the request and set build_diagram `type` to it. The type picks the layout, connectors, colours and shapes, so do not force everything into a left-to-right box diagram. Types (when to pick it -> what build_diagram does):",
  ...typeGuideLines(),
  "Not sure? Ask what the reader must understand: how things connect (architecture / network), what happens in which order and who decides (flowchart / process / sequence), what belongs under what (hierarchy / mindmap), how something changes (state / timeline / cycle), how data is structured (erd), how ideas relate (hub / concept). get_examples {type} shows an example spec for each.",
].join("\n");

/** Restyle an existing drawing to the design guide without moving anything (the "Polish" button, MCP polish_diagram). */
export const POLISH_RECIPE = (target: string, focus: string) =>
  [
    `Polish the look of the mydraw drawing ${target}${focus}: make it clear and good-looking, following the design guide below. Work with the mydraw MCP tools.`,
    "",
    DESIGN_GUIDE,
    "",
    ARCHITECTURE_GUIDE,
    "",
    "1. Look first: get_scene (ids, types, colours, kinds, zones), get_diagram_spec (its `type`, if it was built) and screenshot. Say in one sentence what KIND of diagram it is (architecture, network, flowchart, org chart, mind map, timeline, sequence, state machine, data model, ...) and what makes it look plain or messy.",
    "2. Polish it as that kind of diagram. Architecture / network: give every node a role (entry, edge, compute, service, data, queue, storage, security, monitoring, external), find the main path and the kinds of arrows, icons for named products. Any other kind: no role colours, icons or legend; its type's own look (branch colours for a mind map, levels for an org chart, one accent for a flowchart or state machine, phases for a timeline) and clear emphasis on what matters.",
    "3. If the drawing was built with build_diagram (get_diagram_spec returns a spec), restyle through the spec: set `type` when it is missing or wrong (that alone gives the right layout and colours), then emphasis, title/subtitle, typography, look, palette / accent, and for architecture also role, kinds + edge weights and icons (search_stencils {queries}); rebuild with build_diagram {replace} (it keeps the place; positions come from the layout again, which is fine for a built diagram). Otherwise restyle in a few batched calls (each call is one undo step): update_elements with strokeColor, backgroundColor, fillStyle solid, strokeWidth, roundness, shadow (and gradient on 1-3 primary nodes) per node (one call for all nodes); zones: kind-like pale tints with a soft top-to-bottom gradient; arrows: strokeColor, strokeWidth and strokeStyle per kind, main path thicker, side paths thin and dashed; fonts: fontFamily \"Inter SemiBold\" on labels and a title in \"Montserrat Bold\" if the drawing uses Excalidraw's handwriting font in a clean diagram. copy_look can repeat one finished node's look onto its peers. Icon nodes: make the node a card (backgroundColor role tint 50, strokeColor role 300, roundness, shadow soft on the node); recolor only monochrome icons that clash; replace_shape a plain box with an icon when its label names a product.",
    "4. Architecture / network only: if there is no legend and there are two or more roles or arrow kinds, add_legend. If there is no title, add one (28-34 px, Montserrat Bold, above the top-left) with a subtitle when the drawing has 4+ nodes.",
    "5. Do NOT move, resize, rename or delete hand-placed elements, or re-route by hand: that is Tidy's job (a spec rebuild of a build_diagram diagram is the exception). Don't change label text or properties.",
    "6. Check: screenshot again, compare with the guide's checklist, lint_diagram (its design-* rules say what still looks plain; fix: true only for colour snaps), fix what is off (at most twice). Finish with zoom_to_fit and 1-3 sentences: what you changed.",
  ].join("\n");

/**
 * "Document this diagram": the Ask box's Document button and the MCP
 * document_diagram prompt. Claude only reads; its answer is Markdown in a fixed set of sections that
 * the app parses (shared/docExport.ts parseDocProse) and merges into the document it writes.
 */
export const DOC_SECTIONS = ["Overview", "Zones", "Nodes", "Data flows", "Dependencies", "Single points of failure", "Open questions"] as const;

export const DOCUMENT_RECIPE = (target: string, focus: string) =>
  [
    `Document the mydraw drawing ${target}${focus}: explain what it shows so someone new can understand the system. Work with the mydraw MCP tools, and ONLY read: do not change the drawing in any way (no add, update, move, delete, style, layout, select, zoom, save or export calls; lint_diagram only WITHOUT fix). This run is read-only and the app refuses tools that change things.`,
    "",
    "1. Read: get_scene (ids, zones, nodes, arrows, kinds, steps, properties), get_inventory (names, kinds, zones, IPs, hostnames, roles), screenshot. If the drawing was built with build_diagram, get_diagram_spec (or get_diagram_code) gives its intent: zones, kinds, steps, views. lint_diagram (no fix) lists unconnected arrows, unlabelled nodes and missing IPs.",
    "2. Work out: what the system is for; each zone's purpose (network boundary, tier, cluster, ...); each node's role (entry point, load balancer, compute, service, data store, queue, storage, security, monitoring, external); the main data flows in order (follow the numbered step badges and the steps list when there are any; otherwise from the entry points along the arrows), with protocols/labels; what depends on what.",
    "3. Single points of failure: a node every path goes through, a lone database / load balancer / gateway / firewall with no peer, a zone or availability zone that holds the only copy, no redundancy across zones. Only claim what the drawing shows; say \"the diagram shows no …\" rather than guessing about reality.",
    "4. Open questions: unlabelled arrows, arrows with no kind on a busy diagram, missing IPs/hostnames where others have them, nodes with no connections, flows that stop mid-way, anything ambiguous only the owner can answer.",
    `5. Reply with Markdown and nothing else, using exactly these level-2 headings in this order (leave out a section only when there is truly nothing to say): ${DOC_SECTIONS.map((h) => `\"## ${h}\"`).join(", ")}. Overview: 2-4 sentences. Zones and Nodes: short bullet lists by name (\"- **web-1**: serves the shop front end\"), roles only, no tables (the app adds the inventory table and the picture). Data flows: numbered lists, one per flow. Dependencies, Single points of failure, Open questions: bullet lists. Use the labels as they appear in the drawing. No title line, no preamble, no closing remarks.`,
  ].join("\n");

/**
 * "Rebuild as diagram": the Ask box with a picture (paste / drop, an image
 * element's right-click menu, Import → From image) and the MCP image_to_diagram prompt. `source`
 * says where the picture is: attached to the message, or an image element to read with get_image.
 */
export const IMAGE_RECIPE = (target: string, focus: string, source: { attached: boolean; id?: string; at?: { x: number; y: number } | null }) =>
  [
    `Rebuild the picture ${source.attached ? "attached to this message" : `in image element ${JSON.stringify(source.id ?? "")} (read it with get_image)`} as an editable diagram in the mydraw drawing ${target}${focus}. It may be a whiteboard photo, a hand sketch or a screenshot of an old Visio / draw.io / Lucidchart diagram. Work with the mydraw MCP tools.`,
    "",
    "1. Read the picture carefully and write down, briefly: the zones (boxes or areas that hold other things, and how they nest), the nodes (their text exactly as written, and what each one is: server, database, user, load balancer, queue, ...), the arrows and lines (from, to, label, which way they point; a line without a head is still a connection), and roughly where each node sits (row and column), so the rebuilt diagram keeps the same arrangement. Text you cannot read: give your best reading followed by \"?\".",
    "2. Icons: for nodes that are a product or a clear kind (AWS / Azure / GCP services, Kubernetes objects, nginx, postgres, a firewall, a router, users), search_stencils {queries: [...]} once for all of them and use each best hit's id as the node's `icon`. Generic boxes stay shapes (shape rectangle / ellipse / diamond / cylinder as drawn).",
    `3. Build it with ONE build_diagram call, with the \`type\` the picture is (architecture, network, flowchart, process, hierarchy, mindmap, sequence, state, erd, timeline, cycle, hub, concept): nodes (ids of your own, labels as written), edges (with labels; a two-way line = two edges or one with an arrowhead at both ends), zones nested as in the picture (give zones a \`kind\` when clear: vpc, subnet-public, network, cluster, ...), direction matching the picture's main flow (right or down), a \`grid\` when the zones form rows and columns, a \`title\` + \`subtitle\` (the picture's own title, else what it shows), node \`role\`s where the guess would be wrong, arrow \`kind\`s and the main path's edges weight primary. ${source.at ? `Place it beside the source image: x ${source.at.x}, y ${source.at.y}.` : "Leave x / y out: it goes beside what is already in the drawing."} Use the default look (polished: the clean showcase version of the picture) unless the user asked to keep it hand-drawn (then look sketch).`,
    "4. Compare: screenshot the result and look at the picture again. Missing or extra nodes, arrows to the wrong node or pointing the wrong way, a node in the wrong zone, a very different arrangement: fix the spec and rebuild with build_diagram {replace: <diagram id>}. Also fix every issue in the result's \`design\`. At most twice; then lint_diagram (fix: true).",
    "5. Never delete, move or change the source image or anything else already in the drawing: the user decides whether to keep the picture.",
    "6. Finish with zoom_to_fit and 1-3 short sentences: what you built (counts of nodes, arrows, zones) and anything you could not read or had to guess.",
  ].join("\n");
