// The Help Center's topics (web/src/HelpCenter.tsx): one per feature, in plain words, with the
// commands to try it (ids from shared/commands.ts, run by the Try it buttons). Commands point back
// here with their `help` id. Keep in step with docs/notes/*.md (which are for developers) and the
// README. Pure.
import { formatShortcut, keyNames, sc } from "./shortcuts";

export type HelpGroup = "Start here" | "Drawing" | "Diagrams" | "Data" | "Present and share" | "Claude" | "Reference";

export interface HelpTopic {
  id: string;
  group: HelpGroup;
  title: string;
  /** What it is and why you'd use it: one or two sentences. */
  summary: string;
  /** How to do it, step by step or one way per line. */
  steps: string[];
  /** Commands the topic's Try it buttons run. */
  commands?: string[];
  /** Extra words for search. */
  keywords?: string;
}

export const HELP_GROUPS: HelpGroup[] = ["Start here", "Drawing", "Diagrams", "Data", "Present and share", "Claude", "Reference"];

export function helpTopics(mac?: boolean): HelpTopic[] {
  const { cmd, option } = keyNames(mac);
  const k = (id: Parameters<typeof sc>[0]) => sc(id, mac);
  return [
    // ---------------------------------------------------------------- Start here
    {
      id: "getting-started",
      group: "Start here",
      title: "Getting started",
      summary: "mydraw is Excalidraw for diagrams: draw by hand, or build architecture, network and process diagrams from icons, zones and connected shapes, with Claude to help.",
      steps: [
        "Draw with the toolbar at the top (rectangle, arrow, text…). mydraw adds Table and Zone buttons at its end.",
        `Drag icons in from the Stencils panel (${k("stencils")}): AWS, Azure, Google Cloud, Kubernetes, network and more.`,
        "Hover a shape and click a + handle to add a connected copy beside it.",
        `Don't know where something is? Press ${k("paletteAlways")} (or ${k("palette")} with nothing selected) and type what you want to do.`,
        "Right-click anything: the menu offers what fits what you clicked.",
        `Ask Claude (${k("askClaude")}) to draw or change things in plain words.`,
      ],
      commands: ["help.tour", "help.sample", "file.newFromTemplate", "help.palette"],
      keywords: "intro start begin new first basics overview",
    },
    {
      id: "palette",
      group: "Start here",
      title: "Find any command",
      summary: "The command palette runs any command, inserts any stencil or template and jumps to any element or page, by typing a few letters.",
      steps: [
        `Open it with ${k("paletteAlways")}, or ${k("palette")} when nothing is selected.`,
        "With nothing typed it shows what you used lately and what fits the selection.",
        "Type part of a name: “zone fit”, “export pdf”, “go to db”. The line at the bottom says what the highlighted command does.",
        "Type “how” or a question word to find help topics.",
      ],
      commands: ["help.palette"],
      keywords: "command palette search find run keyboard",
    },
    {
      id: "shortcuts",
      group: "Start here",
      title: "Keyboard shortcuts",
      summary: "mydraw's own shortcuts are listed below. Excalidraw's drawing-tool keys (R rectangle, A arrow, T text…) are in its own list.",
      steps: [],
      commands: ["help.excalidraw"],
      keywords: "keys hotkeys keyboard",
    },
    {
      id: "settings",
      group: "Start here",
      title: "Settings",
      summary: "App theme, drawing style, autosave, spelling, tips, Claude, fonts and quick connect keys, in one window.",
      steps: [`Open Settings with ${k("settings")} (mydraw menu on a Mac), or main menu → Preferences.`],
      commands: ["settings.open"],
      keywords: "preferences options",
    },
    // ---------------------------------------------------------------- Drawing
    {
      id: "drawings",
      group: "Drawing",
      title: "Drawings, tabs and saving",
      summary: "Each drawing opens in a tab with its own undo. Saved drawings are .excalidraw files; draw.io files open too.",
      steps: [
        `New ${k("newDrawing")}, Open ${k("openFile")}, Save ${k("save")}. Switch tabs with ${k("switchTab")} or Ctrl+Tab.`,
        "Autosave keeps saved files up to date; unsaved drawings come back after a crash.",
        "Right-click a tab to close others, duplicate it or show its file.",
        "A .drawio file opens as a new drawing; it is never written back into the .drawio.",
      ],
      commands: ["file.new", "file.open", "file.autosave"],
      keywords: "file open save tab autosave recover drawio",
    },
    {
      id: "templates",
      group: "Drawing",
      title: "Templates",
      summary: "Ready-made diagrams to start from: a three-tier app, Kubernetes, a home network, a flowchart and more.",
      steps: [
        "File → New from template… starts a new drawing from one; Insert → Template… adds one to this drawing.",
        "Type “Template:” in the command palette to see them all.",
        "File → Save as template… keeps the drawing as a template of your own, listed with the others (rename or delete it in the stencils panel, My Templates).",
      ],
      commands: ["file.newFromTemplate", "insert.template", "file.saveAsTemplate"],
      keywords: "starter example sample",
    },
    {
      id: "stencils",
      group: "Drawing",
      title: "Stencils and icons",
      summary: "The stencil library has icons for clouds, networks and apps, plus your own saved shapes. Icons keep their colors in dark mode.",
      steps: [
        `Open the Stencils panel (${k("stencils")}), search, and click or drag an icon in.`,
        "More packs (AWS, Azure, GCP, Kubernetes, logos, self-hosted apps): Icon packs… next to the panel title.",
        `Save your own: select shapes, right-click → Organize → Save as stencil (${k("quickSaveStencil")} saves without asking a name).`,
        "Hand-drawn icons: the button beside the search box picks a look (Pen, Marker, Pencil…).",
        "Replace a shape or icon with another, keeping its label and arrows: right-click → Style → Replace with…, or ⌥-drop a stencil onto it.",
      ],
      commands: ["view.stencils", "stencil.save", "edit.replaceShape"],
      keywords: "icon library aws azure gcp kubernetes network logo recolor hand-drawn",
    },
    {
      id: "quick-connect",
      group: "Drawing",
      title: "Quick connect",
      summary: "Grow a diagram from the shape you're on: the + handles around a shape add copies and connected shapes in one click.",
      steps: [
        "Click a + handle: a copy beside it (no arrow).",
        `${option}-click: a connected copy, joined by an arrow. Drag a handle onto another shape to connect them.`,
        `${cmd}-click or ${cmd}-drag to another shape: an arrow that routes around what's in between.`,
        "Shift-click a handle: pick a shape or a stencil for the new node. Right-click a handle: choose the arrow style.",
        `${k("quickAdd")} adds a connected copy on that side; ${k("quickNext")} selects the next connected shape.`,
      ],
      commands: ["settings.quickConnect"],
      keywords: "plus handle connect arrow link add node grow",
    },
    {
      id: "styles",
      group: "Drawing",
      title: "Colors, styles and themes",
      summary: "The style panel sets colors, fills, patterns, gradients, dashes and shadows. Presets and themes restyle many things at once.",
      steps: [
        "Select something; the panel on the left shows its style. Keep it open with View → Panels → Keep style panel open.",
        "The … buttons after Fill and Stroke style add patterns, gradients and more dash styles.",
        `Copy look (${k("copyLook")}) is a style brush: click other shapes to paint the same look on them. Paste look (${k("pasteLook")}) puts it on the selection.`,
        "Format → Apply drawing theme… restyles the whole drawing; Apply style preset… the selection.",
        "Format → Edit style… shows every style field as JSON, for what the panel doesn't have.",
        `Bold ${k("bold")} and italic ${k("italic")} work on labels too.`,
      ],
      commands: ["format.copyLook", "format.themes", "format.editStyle"],
      keywords: "color colour fill stroke gradient pattern shadow dash theme preset brush font",
    },
    {
      id: "fonts",
      group: "Drawing",
      title: "Fonts",
      summary: "Excalidraw's font list also has handwriting, comic and professional fonts. A drawing carries its fonts inside its file.",
      steps: ["Pick a font in the left panel with text selected.", "Settings → Fonts… previews them, downloads more from Google Fonts and installs fonts that came with a drawing."],
      commands: ["settings.fonts"],
      keywords: "font typeface handwriting",
    },
    {
      id: "arrows",
      group: "Drawing",
      title: "Arrows and routing",
      summary: "Arrows can route around shapes, jump over each other where they cross, carry labels at their ends and animate.",
      steps: [
        "Arrange → Route arrows around shapes re-routes arrows that cut through shapes.",
        "Format → Line jumps at every crossing makes crossings hop.",
        "Right-click an arrow or line → Label › to add or edit its middle, start or end label (ports, cardinality); Edit points moves its bend points.",
        "The Flow animation dropdown (arrows selected) animates them: dashes, packets, pulses. They play in presentations and HTML exports.",
      ],
      commands: ["arrange.routeAround", "format.jumpsEverywhere"],
      keywords: "arrow connector route elbow jump hop crossing animate flow label start end port cardinality points",
    },
    {
      id: "arrange",
      group: "Drawing",
      title: "Align, tidy and lay out",
      summary: "Line things up by hand, tidy a drawing while keeping its arrangement, or lay it out automatically as a flow, tree, circle or grid.",
      steps: [
        `Align and distribute: Arrange → Align / Distribute (${k("align")} aligns, ${formatShortcut("⌥H", mac)} / ${formatShortcut("⌥V", mac)} distribute).`,
        "Make same size: the widest, tallest or largest selected shape sets the size.",
        "Tidy lines up rows and columns, evens gaps and fixes overlaps without rearranging.",
        "Tidy (keep arrangement) only straightens what you drew. Lay out as → Best fit (Auto layout) tries a fresh arrangement and keeps it only if it is cleaner; the other Lay out as choices always apply the shape you pick.",
        "Each works on the selection, or the whole drawing with nothing selected; pinned elements stay put.",
      ],
      commands: ["arrange.tidy", "arrange.relayout", "layout.flow-down", "arrange.sameSize"],
      keywords: "align distribute tidy layout auto arrange organize grid tree circle",
    },
    {
      id: "pin",
      group: "Drawing",
      title: "Pin in place",
      summary: "Pinned shapes stay where you put them: Tidy, layouts, align, snap and Claude arrange everything else around them.",
      steps: [`Select and press ${k("pin")}, or right-click → Pin in place. A pin mark shows on pinned elements when selected.`, "Unpin to move them by hand again."],
      commands: ["arrange.pin", "select.pinned"],
      keywords: "pin unpin fix anchor lock position",
    },
    {
      id: "select",
      group: "Drawing",
      title: "Select by type",
      summary: "Select every shape, arrow, text, icon or zone at once, everything in a zone, or everything with the same color.",
      steps: ["Edit → Select, or right-click empty canvas → Select.", "Then restyle, move or delete them together."],
      commands: ["select.shapes", "select.arrows", "select.sameColor"],
      keywords: "select all type color same filter",
    },
    {
      id: "find",
      group: "Drawing",
      title: "Find and replace",
      summary: "Find text in labels and replace it, in the whole drawing or only the selection.",
      steps: [`Press ${k("findReplace")}. Enter / Shift+Enter step through matches; replace one or all; match case or whole word.`],
      commands: ["edit.findReplace"],
      keywords: "search text rename replace",
    },
    {
      id: "sketch",
      group: "Drawing",
      title: "Sketch cleanup",
      summary: "Draw boxes, circles, diamonds and arrows with the pen, then turn them into real shapes with bound arrows.",
      steps: [
        `Select pen strokes and press ${k("cleanUpSketch")} (or right-click → Diagram → Clean up sketch). Handwriting stays as drawn.`,
        "Arrange → Recognize shapes while drawing converts a clear stroke as soon as you lift the pen.",
      ],
      commands: ["arrange.cleanUpSketch", "arrange.recognizeShapes"],
      keywords: "pen freehand sketch recognize convert",
    },
    {
      id: "canvas",
      group: "Drawing",
      title: "Grid, rulers, print layout and minimap",
      summary: "Aids for placing things: a snapping grid, rulers with guide lines, paper sheets for printing, and an overview minimap.",
      steps: [
        `Grid ${k("grid")}; View → Canvas → Grid settings… for size and color. Arrange → Snap to grid moves the selection onto it.`,
        "Rulers: drag from a ruler onto the drawing for a guide line; drag its marker back to remove it.",
        "Print layout shows the sheets a PDF at actual size would use.",
        `Minimap ${k("minimap")}: drag its rectangle to pan, click to jump.`,
      ],
      commands: ["view.grid", "view.rulers", "view.pageView", "view.minimap"],
      keywords: "grid snap ruler guide page paper a4 minimap overview",
    },
    {
      id: "layers",
      group: "Drawing",
      title: "Layers and tags",
      summary: "Put parts of a drawing on layers (physical, logical, notes…) to show, hide or lock them together, and filter by tag.",
      steps: [
        `Open the Layers panel (${k("layers")}). The eye shows / hides a layer, the lock locks it; new shapes go on the active layer.`,
        "Move selection here (or right-click → Organize → Move to layer) puts the selection on a layer.",
        "Exports can include only some layers.",
      ],
      commands: ["view.layers"],
      keywords: "layer hide show lock tag filter visibility",
    },
    // ---------------------------------------------------------------- Diagrams
    {
      id: "zones",
      group: "Diagrams",
      title: "Zones",
      summary: "Zones are tinted boxes for VPCs, subnets, networks, clusters and groups. What's inside a zone moves with it.",
      steps: [
        "Draw one: the toolbar's Zone button (or Insert → Zone), pick a kind, drag a box. Shapes inside it join it.",
        "Or select shapes and right-click → Put in zone.",
        "Click a zone's title to select it; then drag, resize, or double-click the title to rename. Shapes dragged in or out join or leave it.",
        "Fold a zone with the ▾ by its title to hide its contents; ▸ opens it.",
        "Right-click a selected zone → Zone: rename, fit to contents, select contents, change kind, remove (keeping contents).",
      ],
      commands: ["zone.draw.vpc", "zone.around.group", "zone.fit", "zone.unfoldAll"],
      keywords: "zone vpc subnet vlan network cluster region group boundary box fold collapse",
    },
    {
      id: "swimlanes",
      group: "Diagrams",
      title: "Swimlanes",
      summary: "A pool of lanes for a process that crosses teams. Shapes in a lane belong to it and move with it.",
      steps: [
        `Insert → Swimlanes (${k("swimlanes")} for three rows). The palette has 2–6 rows or columns.`,
        "Click a lane's title to resize it, or drag it past another lane to reorder.",
        "Right-click a lane → Lane: add before / after, move, rename, delete (with its contents).",
      ],
      commands: ["insert.swimlanesRows", "insert.swimlanesColumns", "lane.addAfter"],
      keywords: "swimlane pool lane process bpmn cross-functional",
    },
    {
      id: "tables",
      group: "Diagrams",
      title: "Tables",
      summary: "Tables on the canvas for IP plans, port maps, revision blocks and lists.",
      steps: [
        "The toolbar's Table button picks rows × columns (or Insert → Table).",
        "Double-click a cell to type; Tab / Enter / arrows move between cells; Tab past the last cell adds a row.",
        "Click a cell of a selected table, then drag or ⇧-click to highlight several. Right-click: insert or delete rows and columns, header row, copy as CSV or Markdown.",
        "Paste cells from a spreadsheet to make a table.",
      ],
      commands: ["insert.table", "table.rowBelow", "table.copyCsv"],
      keywords: "table grid rows columns cells spreadsheet",
    },
    {
      id: "components",
      group: "Diagrams",
      title: "Components",
      summary: "Reusable parts whose copies stay linked: change the component once and every copy follows.",
      steps: [
        "Select the shapes, right-click → Organize → Component → Create component…",
        "Insert copies from Stencils → This drawing.",
        "Double-click a copy to edit the component (Done updates every copy). A copy keeps its own label, properties and arrows.",
        "Detach instance makes plain shapes again.",
      ],
      commands: ["component.create", "component.edit", "edit.selectInstances"],
      keywords: "component symbol master reusable instance linked copy",
    },
    {
      id: "master",
      group: "Diagrams",
      title: "Master page (title block)",
      summary: "A title block (name, date, page number, logo) on every page of the drawing and in exports.",
      steps: ["Diagram → Master page…: start from a Simple, Engineering or Network block, or the selection.", "Texts can hold {title} {page} {pages} {date} {file} {version} {author}."],
      commands: ["component.masterPage"],
      keywords: "title block footer header page number",
    },
    {
      id: "legend",
      group: "Diagrams",
      title: "Legend",
      summary: "A legend explains what the colors, line styles and icons in the drawing mean.",
      steps: ["Insert → Legend adds one for the selection, or the whole drawing; adding it again replaces the old one."],
      commands: ["insert.legend"],
      keywords: "legend key colors meaning explain",
    },
    {
      id: "lint",
      group: "Diagrams",
      title: "Diagram check",
      summary: "Finds problems: arrows on top of each other or through shapes, unconnected arrows, unlabeled shapes, colors off the palette.",
      steps: [`Open it with ${k("lint")} (View → Panels → Diagram check). Click a problem to see it; most have a Fix button.`],
      commands: ["view.lint"],
      keywords: "lint check problems review overlap fix",
    },
    {
      id: "code",
      group: "Diagrams",
      title: "Diagram as code",
      summary: "Edit a built diagram as text (YAML, Mermaid, D2); the drawing follows, and changes on the canvas show in the code.",
      steps: [`Open the pane with ${k("codePane")}.`, `Or import a list or Mermaid once: File → Import → Diagram from text… (${k("importText")}).`],
      commands: ["view.code", "file.importText"],
      keywords: "code yaml mermaid d2 text spec",
    },
    {
      id: "trace",
      group: "Diagrams",
      title: "Trace dependencies",
      summary: "See what a node depends on and what depends on it: the rest of the diagram dims.",
      steps: [
        `Select a node and press ${k("trace")} (right-click → Diagram → Trace dependencies). The bar picks Down, Up or both, and how deep.`,
        "Two nodes selected: Trace path between two nodes shows every path.",
        "Esc or a click on empty canvas ends it. Save trace as flow keeps it as a story.",
      ],
      commands: ["trace.dependencies", "trace.path", "trace.saveAsFlow"],
      keywords: "trace dependency impact blast radius upstream downstream path",
    },
    {
      id: "flows",
      group: "Diagrams",
      title: "Flows (step-by-step stories)",
      summary: "A walkthrough of the diagram, one step at a time, each highlighting a part with a caption.",
      steps: [
        "Diagram → Flows → Flows panel. Select what a step shows, press + Step from selection and type a caption.",
        "Play dims everything else and shows the caption; ← → or space step, Esc ends.",
        "As sequence diagram draws the flow as a sequence diagram beside the drawing.",
      ],
      commands: ["flow.panel", "flow.play", "flow.sequence"],
      keywords: "flow story walkthrough steps tour sequence",
    },
    {
      id: "actions",
      group: "Diagrams",
      title: "Click actions",
      summary: "Make a shape do something when clicked in a presentation or exported HTML: go to a page, open a drawing, toggle a layer, play a flow.",
      steps: [`Select a shape: Diagram → Click action → Set… (the On click row in Properties).`, `${cmd}-click runs it in the editor (a plain click selects).`],
      commands: ["action.set", "action.run"],
      keywords: "click action hotspot interactive prototype link",
    },
    {
      id: "links",
      group: "Diagrams",
      title: "Links between drawings",
      summary: "A shape can link to a web page or another drawing: drill down from an overview to the detail.",
      steps: [`Select a shape: Edit → Link selection to drawing…, then ${cmd}-click the shape to follow the link.`],
      commands: ["edit.linkSelection", "edit.clearLinks"],
      keywords: "link hyperlink drill down open",
    },
    {
      id: "measure",
      group: "Diagrams",
      title: "Scale and measuring",
      summary: "For floor plans and cable runs: set what a distance means in real life, then draw dimension lines and total line lengths.",
      steps: ["Diagram → Measure → Drawing scale… (e.g. 100 px = 1 m).", "Insert → Dimension line; Measure selected lines adds up the selection."],
      commands: ["measure.scale", "insert.dimension", "measure.lines"],
      keywords: "scale measure dimension length metres feet floor plan cable",
    },
    // ---------------------------------------------------------------- Data
    {
      id: "data",
      group: "Data",
      title: "Properties, inventory and live data",
      summary: "Shapes carry properties (hostname, IP, VLAN, role, owner…). See them all in the inventory, link them to live data and style shapes from them.",
      steps: [
        "Set properties in the right panel; rest the pointer on a shape to see them.",
        `Inventory (${k("inventory")}): every node in a table to sort, filter, edit, export or insert as a table.`,
        "Data sources… links a CSV or JSON file or URL: properties update when it changes.",
        "Conditional formatting… restyles shapes from their data (status = down → red). Status dots and VLAN badges show values at a glance.",
      ],
      commands: ["data.inventory", "data.sources", "data.rules", "data.statusDots"],
      keywords: "properties ip hostname vlan inventory live data csv json rules badges conditional",
    },
    {
      id: "import",
      group: "Data",
      title: "Import from text or infrastructure",
      summary: "Build a diagram from a list, YAML, Mermaid, or what is running: Docker Compose, Kubernetes, Terraform, Proxmox or Portainer.",
      steps: [
        `File → Import → Diagram from text… (${k("importText")}): paste and press Import.`,
        "File → Import → Infrastructure…: pick a file or a live source. Refresh infrastructure reads it again later.",
      ],
      commands: ["file.importText", "file.importInfra", "data.refreshInfra"],
      keywords: "import csv yaml mermaid docker kubernetes terraform proxmox portainer",
    },
    {
      id: "versions",
      group: "Data",
      title: "Version history",
      summary: "Every save is a version you can preview, compare and restore. Name the important ones.",
      steps: [`Version history ${k("versionHistory")}: scrub or play through versions, Compare with shows what changed, Restore brings one back.`, `Save named version ${k("saveNamedVersion")} keeps a milestone.`],
      commands: ["file.versionHistory", "file.saveNamedVersion"],
      keywords: "version history snapshot restore compare",
    },
    {
      id: "drafts",
      group: "Data",
      title: "Drafts (future state)",
      summary: "Plan a change apart from the drawing, see the difference, then apply or discard it.",
      steps: [
        "File → Versions and drafts → New draft opens a copy in its own tab, with its own undo.",
        "The bar switches Current / Draft / Diff (added green, changed amber, removed red).",
        "Apply puts the changes in the drawing as one undo step and a named version; Discard throws them away.",
      ],
      commands: ["file.newDraft", "file.drafts"],
      keywords: "draft future state proposal plan diff apply",
    },
    // ---------------------------------------------------------------- Present and share
    {
      id: "export",
      group: "Present and share",
      title: "Export and copy",
      summary: "PNG, SVG, PDF, PowerPoint, draw.io, HTML, Mermaid, CSV and more, for the whole drawing, the selection or each page.",
      steps: [
        `Export… (${k("export")}): pick the format and scope.`,
        "Copy as PNG, SVG or Mermaid puts it on the clipboard.",
        "Keep an image up to date: an export option rewrites e.g. network.png on every save.",
      ],
      commands: ["file.export", "file.copyPng", "file.copyMermaid"],
      keywords: "export png svg pdf pptx powerpoint drawio html clipboard",
    },
    {
      id: "pages",
      group: "Present and share",
      title: "Pages",
      summary: "Frames are pages. The Pages panel lists them with previews.",
      steps: [`Open it with ${k("pages")}: click to go to a page, double-click to rename, arrows to reorder. Right-click a page for more.`],
      commands: ["view.pages"],
      keywords: "pages frames slides navigator",
    },
    {
      id: "present",
      group: "Present and share",
      title: "Presentation",
      summary: "Show the drawing's pages as full-screen slides; flows and click actions work there too.",
      steps: [`Start presentation (${k("present")}): arrows, space or click to move, L for a laser pointer, Esc to leave.`],
      commands: ["view.present"],
      keywords: "present slides fullscreen",
    },
    // ---------------------------------------------------------------- Claude
    {
      id: "claude",
      group: "Claude",
      title: "Ask Claude",
      summary: "Tell Claude what to draw or change in your own words. It edits the drawing live; each step can be undone.",
      steps: [
        `Ask Claude… (${k("askClaude")}, or the button in the tab bar): type a request and press Enter.`,
        "A vague request for a new diagram gets a few quick questions first (style as picture cards); pick and press Build. Ask me first always asks; Preferences → Ask before drawing turns it off.",
        "Name a style to get it: blueprint, network map, whiteboard, hand-drawn, C4 or dark (showcase otherwise).",
        "Tidy with Claude arranges by meaning; Polish restyles without moving anything; Document explains the diagram.",
        `Rebuild picture as diagram (${k("imageToDiagram")}): a whiteboard photo or screenshot becomes an editable diagram.`,
        "Claude Code can drive mydraw too: Claude → Command line & Claude Code…",
      ],
      commands: ["claude.ask", "claude.tidy", "claude.polish", "claude.document"],
      keywords: "ai claude ask prompt chat tidy polish document image questions brief style blueprint whiteboard c4 dark",
    },
  ];
}

export function helpTopic(id: string): HelpTopic | undefined {
  return helpTopics().find((t) => t.id === id);
}

/** "How do I …?" questions: the help topics that fit, as plain text for Claude (Ask box). */
export function isHowToQuestion(text: string): boolean {
  return /\b(how (do|can|to|does)|where (is|are|do)|what does|can i|is there a way|help me find)\b/i.test(text);
}

export function helpForQuestion(text: string, max = 3, mac?: boolean): string {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const stop = new Set(["how", "do", "i", "can", "to", "a", "an", "the", "in", "on", "of", "is", "are", "what", "does", "where", "my", "it", "this", "there", "way", "make", "add", "use", "mydraw", "with", "and", "or", "for"]);
  const terms = words.filter((w) => w.length > 2 && !stop.has(w));
  if (!terms.length) return "";
  const scored = helpTopics(mac)
    .map((t) => {
      const hay = `${t.title} ${t.keywords ?? ""} ${t.summary}`.toLowerCase();
      return { t, n: terms.filter((w) => hay.includes(w.replace(/s$/, ""))).length };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, max);
  return scored.map(({ t }) => [`## ${t.title}`, t.summary, ...t.steps.map((s) => `- ${s}`)].join("\n")).join("\n\n");
}
