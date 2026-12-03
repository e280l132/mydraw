// mydraw help ("mydraw features & shortcuts…"): what the app does and its own shortcuts. Excalidraw's
// built-in Help (its tool and editing keys: `?`, the corner button, the menu) stays; the two dialogs
// open each other (App.tsx: `openExcalidrawHelp`, and a button added to its header). Keys come from
// shared/shortcuts.ts (shown for this platform); keep the text in step with the README sections
// "What it does" and "Keyboard shortcuts".
import { useEffect, useRef } from "react";
import { formatShortcut, keyNames, sc } from "../../shared/shortcuts";
import { APP_VERSION, APP_VERSION_LABEL } from "../../shared/appVersion";

interface Row {
  keys?: string;
  text: string;
}
interface Section {
  title: string;
  rows: Row[];
}

export function helpSections(): Section[] {
  const { cmd, option } = keyNames();
  return [
    {
      title: "Files and tabs",
      rows: [
        { keys: `${sc("switchTab")}, Ctrl+Tab`, text: "Switch between open drawings" },
        { keys: sc("versionHistory"), text: "Version history: preview a saved version and restore it (one undo step)" },
        { text: "Autosave for saved files, crash recovery for unsaved drawings, reload when a file changes on disk" },
        { text: "A .drawio file opens as a new unsaved drawing; it is never saved back into the .drawio" },
      ],
    },
    {
      title: "Export",
      rows: [
        { keys: sc("export"), text: "Export: PNG, JPG, WebP, SVG, HTML, PDF, PowerPoint, draw.io, Mermaid, CSV, Markdown, Excalidraw library" },
        { text: "Scope: whole drawing, selection, one frame, or every frame (one file each, or one page or slide per frame)" },
        { text: "Keep an image up to date: each save also rewrites e.g. network.png next to network.excalidraw" },
      ],
    },
    {
      title: "Stencils and icons",
      rows: [
        { keys: sc("stencils"), text: "Show / hide the stencils panel" },
        { keys: sc("quickSaveStencil"), text: "Save the selection as a stencil (no name prompt)" },
        { text: "Icon packs (AWS, Azure, Google Cloud, Kubernetes, network, logos, self-hosted apps…): Icon packs… next to the panel title" },
        { text: "Recolor icons (with undo) and use the eyedropper to copy any color; icons keep their colors in dark mode" },
        { text: "Hand-drawn icons in eight looks (Pen, Marker, Pencil, Crayon, Ink, Line art, Hatch, Wobble): the button beside the Stencils search box for inserts, the Icon style section and window for selected icons (fill, outline, pen, offset, texture, Redraw)" },
        { text: "Names under icons (Off · Match · Hand · Plain, hand font) in the same popover; Match writes them by hand under hand-drawn icons (Excalifont by default) and follows style changes" },
        { text: "Master page (Diagram → Master page…): a title block shown on every frame (page) and in exports. Start from a Simple, Engineering or Network block or the selection; texts can hold {title} {page} {pages} {date} {file} {version} {author}. Pick its corner, switch it off per page, double-click it to edit (Done updates every page)" },
        { text: "Components (right-click → Component → Create component…): reusable parts whose copies stay linked. Insert copies from Stencils → This drawing (click or drag). Double-click a copy to edit the component (the rest dims; Done updates every copy, Cancel undoes the edit); double-click a copy's text to change only its own label. Each copy keeps its own label, properties, colours and arrows. Detach makes plain shapes again" },
      ],
    },
    {
      title: "Colors and styles",
      rows: [
        { text: "Colors tab: two palettes and an any-color picker; Stroke, Fill and Icon targets. Custom colors you pick are kept in the drawing file, so they travel with it" },
        { text: "Outline target (text or a labelled shape selected): a colored outline around the letters; the Width slider sets its thickness, None removes it" },
        { text: "Shadow section: None, Soft, Drop, and the sliders button for every shadow: presets, kind (drop, inner, layered, 3D, ground), Amount, color, opacity, blur, distance and angle. Works on shapes, text, lines, arrows and icons; with nothing selected it sets the shadow for shapes you draw next. Command palette: \"Shadow\"" },
        { text: "Line jumps (arrows and lines): None, Arc (hop over the arrow below), Gap; the sliders button sets the size and \"Every crossing in this drawing\" (also Diagram menu) makes every arrow jump, including new ones" },
        { text: "Flow animation (arrows): the Flow animation dropdown picks a style (marching dashes, reverse, both ways, packets, pulse, comet, breathe, draw on) and a speed; palette: Animate arrows (flow). Animated in presentations and in SVG / HTML exports; other formats show a still arrow" },
        { text: "The … button after the Fill buttons: Scribble, Zigzag, Dots and Dashes patterns, and gradients (presets, start and end color, linear or radial, direction). Excalidraw's own Fill buttons turn a gradient back into a plain fill" },
        { text: "Windows opened from the panel (Fill, Stroke style, Shadow, the slider buttons) can be dragged by their title bar; a moved window stays open and reopens there; the dock button puts it back" },
        { text: "The … button after the Stroke style buttons: short dash, long dash, dash dot, dash dot dot, dense and sparse dots" },
        { keys: sc("copyLook"), text: "Copy look (style brush, also the brush button in Colors & styles and the right-click menu): click shapes to paint the fill, gradient or pattern onto them, drag to paint many, ⌥-click picks up another look, Esc ends. Chips add Stroke, Shadow and Text. Right-click → Paste look paints the selection" },
        { text: "Presets and Themes tabs: built-in and your own, saved globally; apply to the selection or the whole drawing" },
        { text: "Slider buttons next to stroke width, sloppiness, edges and font size set values beyond the presets (with nothing selected they set the next shape or text you draw). Font size also applies to the text you are typing in and to a selected zone's title" },
      ],
    },
    {
      title: "Fonts",
      rows: [
        { text: "Excalidraw's font list (left panel, with text selected) also has mydraw's fun fonts (Caveat, Kalam, Permanent Marker, Bangers…) and professional ones (Inter, Roboto, Lato, Merriweather, IBM Plex, JetBrains Mono…); each weight is its own entry, like Inter Bold" },
        { text: "Preferences → Fonts…: preview them, download more from Google Fonts, remove downloads, install fonts that came with a drawing" },
        { text: "A drawing carries the fonts it uses inside its file, so it looks the same anywhere" },
      ],
    },
    {
      title: "Diagrams from text",
      rows: [
        { keys: sc("importText"), text: "Import from text: CSV host list or from/to list, YAML spec, or Mermaid" },
        { text: "With Claude Code (MCP): build_diagram, apply_template, mermaid_to_scene, auto_layout" },
      ],
    },
    {
      title: "Properties, inventory and links",
      rows: [
        { text: "Hostname, IP, VLAN, role, owner, URL and notes on any shape or icon (right panel); rest the pointer on one to see them" },
        { keys: sc("inventory"), text: "Inventory table: sort, filter, edit names and properties, export CSV, Insert as table (the rows shown, on the canvas)" },
        { text: "Tables (the toolbar's Table button picks rows × columns; also Diagram menu → Insert table, command palette, quick connect picker): double-click a cell to type, Tab / ⇧Tab / Enter / arrows (at the edge of the text) move between cells, Tab past the last cell adds a row, ⇧Enter is a line break. Rows grow with the text; drag a column or row border to resize. Click a selected table's cell to select it, then drag or ⇧-click to highlight a block of cells. Right-click a cell: insert / delete rows and columns (as many as are highlighted), header row, copy as CSV / Markdown. Colors & styles work on the highlighted cells (or the whole table): Fill, Stroke (borders and text) and Text (text colour only), plus the usual font size, font and alignment; each cell keeps its look. Paste cells from a spreadsheet (TSV or CSV) to make a table, or into a selected cell to fill from there. Colors & styles apply to the whole table or the cells selected inside it" },
        { text: "Drill-down links: a shape can open a web address or another .excalidraw drawing" },
      ],
    },
    {
      title: "Pages and presentation",
      rows: [
        { keys: sc("pages"), text: "Pages panel: frames are pages, each with a preview; click to zoom, double-click to rename, arrows to reorder" },
        { keys: sc("present"), text: "Presentation: frames as full-screen slides (arrows, space or click to move; Esc to leave)" },
        { keys: `${cmd}-click`, text: `Click actions: a shape's On click (Properties) goes to a page, shows / hides / toggles a layer, switches a rule set, plays a flow or opens a link when it is clicked in presentation mode or in the exported HTML file; ${cmd}-click runs it in the editor (a plain click selects)` },
      ],
    },
    {
      title: "Quick connect (hover or select a shape, icon or group)",
      rows: [
        { text: "Click a “+” handle: add a copy beside it (no arrow); hovering a handle shows where it goes" },
        { text: `${option}-click: add a connected copy, joined in the last link style (arrow or line)` },
        { text: "Drag a handle: drop a connected copy there, or onto a shape to connect to it; a tip shows the link style (right-click a “+” to change it)" },
        { keys: `${cmd}-click or ${cmd}-drag`, text: "Draw an arrow to another shape; it routes around shapes in between" },
        { text: "While linking: the bar at the bottom (or R, A, D) picks route, arrowheads (none = a line) and dashed; Backspace removes a bend point" },
        { text: "Right-click: menu to connect with an arrow or a straight / curved line, or add a copy, shape or icon" },
        { text: "Shift-click: pick a basic shape or a stencil for a new connected node" },
        { text: "Copies count their labels up (web-1 → web-2; an icon named after its service, like EC2, keeps its name); with several shapes selected each gets its own copy" },
        { keys: sc("quickAdd"), text: `Add a connected copy on that side (${sc("quickAddCopy")}: a plain copy)` },
        { keys: `${sc("quickNext")} / ⇧${sc("quickNext")}`, text: "Select the next / previous connected shape" },
        { text: "Rebind these in the main menu: Preferences → Quick connect shortcuts…" },
      ],
    },
    {
      title: "Checks and layout",
      rows: [
        { keys: sc("lint"), text: "Diagram lint: overlaps, unconnected arrows, unlabeled nodes, missing IPs, off-palette colors" },
        { keys: sc("grid"), text: "Show / hide the layout grid (Grid settings… in the menu); snap while moving and drawing" },
        { keys: sc("align"), text: `Align (Excalidraw); ${formatShortcut("⌥H")} / ${formatShortcut("⌥V")} distribute. The Align section sits above Edges in the panel` },
        { text: "Tidy: line up rows and columns, even gaps, fix overlaps, keeping your arrangement (Diagram menu, command palette)" },
        { text: "Drawing scale… and Dimension line (Diagram menu, palette): lines labelled with their real length (100 px = 1 m); Measure selected lines totals cable runs" },
        { text: "Page view (View menu, Grid panel): the PDF sheets behind the drawing. Rulers: drag from one onto the drawing for a guide line; drag its marker back onto the ruler to remove it" },
        { keys: sc("minimap"), text: "Minimap: drag its rectangle to pan, click to jump, wheel to zoom" },
        { keys: sc("layers"), text: "Layers: show / hide and lock layers, the active layer gets new shapes, Move selection here (or right-click → Move to layer); filter by tag" },
        { keys: sc("codePane"), text: "Diagram as code: edit a built diagram as YAML or Mermaid; canvas edits show in the code" },
        { text: "Replace with… (right-click a shape or icon, or ⌥-drop a stencil onto it): becomes another shape or icon, keeping its label, properties and arrows" },
        { text: "Select by type (command palette \"Select…\", Edit → Select): all shapes, arrows, lines, text, icons, zones, pinned elements, everything in the selected zone, or the same color as the selection" },
        { text: "Same width / height / size: the row at the bottom of the Align section (or the palette): the largest selected shape is the reference; icons keep their size" },
        { text: "Edit style… (right-click one element): its style as JSON, applied in one undo step. Spellcheck while typing labels (Preferences → Check spelling; right-click a word for suggestions)" },
        { keys: sc("drafts"), text: "Drafts: keep changes apart from the drawing (a future state, a proposal) until you apply them. Start draft opens it in its own tab with its own undo; the bar there switches Current / Draft / Diff (added green, changed amber, removed red), Apply puts the changes in the drawing (one undo step + a named version; an element changed on both sides asks which to keep), Discard throws it away. Rules, flows, layers and components changed in a draft come along on Apply. Drafts are saved in the drawing's file. In the Ask Claude box, Propose as draft has Claude work in a new draft" },
        { keys: sc("saveNamedVersion"), text: "Save the drawing as a named version. In Version history: ✎ names a version, ☆ keeps it, the scrubber and Play step through versions, Compare with shows what was added (green), changed (amber) and removed (red), and Restore puts one element back" },
        { keys: sc("trace"), text: "Trace dependencies of the selection (also right-click → Trace dependencies): everything it reaches (Down), what reaches it (Up) or both, to depth 1, 2 or all, optionally through chosen arrow kinds; the rest dims. Two nodes selected → right-click → Trace path between. Esc or a click on empty canvas ends it; a click on another node traces from there" },
        { text: "Flows (Diagram menu → Flows…, or Save as flow in the trace bar): a walkthrough of the diagram, step by step. Select what a step shows and press + Step from selection; give it a caption. Play dims everything else and shows the caption: ← → or space step, Enter opens a step's detailed flow, ↑ goes back, Esc ends. Present shows the steps as slides; HTML export plays them too" },
        { text: "Sequence diagram of a flow (Sequence in the Flows panel, Diagram → Flows, palette): a lifeline per node in order of appearance, one message per step (direction from the step's arrow, the caption as its label), detailed flows as boxes, in a frame beside the drawing. It is drawn again when the flow changes" },
        { keys: sc("pin"), text: "Pin / unpin the selection (also right-click → Pin in place): Tidy, Re-layout, snap to grid and Claude's layout and align tools leave pinned shapes, icons, groups and zones where they are (a pinned zone keeps its contents too), and dragging or arrow-key nudging doesn't move them (unpin to move by hand). A pin mark shows on selected pinned ones" },
        { text: "Re-layout: fresh automatic layout that follows your drawing, applied only if cleaner (Diagram menu, command palette)" },
        { text: "Layout (the Layout section of the left panel with two or more shapes or a zone selected, the main menu section, or \"Layout:\" in the command palette): Flow down / right, Tree down / right, Radial, Circle, Organic, Org chart, Grid. Lays out the selection, or the whole drawing, in that shape (always applied; pinned elements stay put); one undo step" },
        { text: "Route arrows around shapes (command palette)" },
        { keys: sc("askClaude"), text: "Ask Claude: type a change and Claude Code makes it with mydraw's tools, live; Tidy with Claude tidies by meaning (roles, flow, peers in rows); Polish restyles (colour by role, fills, strokes, shadows, arrow kinds) without moving anything; Document has Claude explain the diagram without changing it (flows, dependencies, single points of failure, open questions), then Save document… writes <drawing>.md + .svg. Also the Ask Claude button in the tab bar. Each step is one undo step; Cancel stops it" },
        { keys: sc("cleanUpSketch"), text: "Clean up sketch: draw boxes, circles, diamonds, triangles, lines, curves and arrows with the pen, select the strokes and right-click → Clean up sketch (also Arrange menu, command palette): they become real shapes at the same place and size, arrows bound to the shapes they touch; handwriting stays as drawn. Preferences → Recognise shapes while drawing converts a clear stroke as soon as you lift the pen (⌘Z brings the stroke back)" },
        { keys: sc("imageToDiagram"), text: "Image to diagram: paste or drop a whiteboard photo, hand sketch or diagram screenshot into the Ask Claude box and press Rebuild as diagram, right-click a picture in the drawing → Rebuild as diagram, or Import… → From image. Claude builds an editable diagram (labels, icons, zones, arrows) beside the picture; keep or delete the picture afterwards" },
        { keys: sc("findReplace"), text: "Find and replace: step through matches (Enter, Shift+Enter), replace one or all, match case, whole word, selection or whole drawing" },
      ],
    },
    {
      title: "Command palette and panel",
      rows: [
        { keys: sc("paletteAlways"), text: `Command palette (${sc("palette")} when nothing is selected): every command, stencil, theme, preset, template and file` },
        { text: "Drag panel sections into your order: Rearrange panel sections (palette), then drag by the title" },
      ],
    },
    {
      title: "Zones",
      rows: [
        { text: "Zones (VPC, subnet, AZ, VLAN boxes) are locked so clicks inside them reach the icons and arrows" },
        { text: "Click a zone's title to select that zone: drag to move it (its contents come along), resize, recolour, double-click the title to rename. It locks again when you click elsewhere" },
        { text: "Draw a zone: the toolbar's Zone button (or Diagram → Draw Zone), pick a kind (VPC, subnet, AZ, network, cluster…), then drag a box. Shapes inside it join it; type its name. A click without dragging makes a default-size zone; Esc cancels" },
        { text: "With a zone selected, the panel's Zone section sets the title size, kind, fit to contents and select contents. Title text… (or a second click on the title) selects the title alone, for its font and colour" },
        { text: "Shapes dragged into a zone join it (the innermost one), shapes dragged out leave it; a zone moved or resized over shapes takes them in" },
        { text: "Fold a zone: click the ▾ right of its title (or Fold in the Zone section, right-click → Zone → Fold / unfold, palette). It shrinks to its title bar, its contents are hidden (also in exports), arrows to them end on the zone; ▸ opens it again with everything where it was. Diagram → Unfold all zones" },
        { text: "Right-click a selection → Put in a zone; right-click a selected zone → Zone (rename, fit to contents, select contents, remove keeping contents) and Zone kind" },
        { keys: sc("swimlanes"), text: "Insert swimlanes: a pool with 3 lanes as rows (Diagram → Swimlanes, or the palette for 2-6 rows or columns). Shapes dropped in a lane belong to it and move with it. Click a lane's title to resize it (the lanes after it shift) or drag it past another lane to reorder; right-click it → Lane to add a lane before / after, move, rename or delete it (with its contents). Lanes grow to hold what is in them and fold like zones" },
      ],
    },
    {
      title: "Appearance",
      rows: [
        { text: "Main menu → Preferences: app theme (System, Light, Dark), drawing style (Clean or Sketch), autosave" },
        { text: "Icons and images keep their exact colors in dark mode, on screen and in dark exports" },
      ],
    },
    {
      title: "Command line and Claude Code",
      rows: [
        { text: "mydraw export drawing.excalidraw --format pdf --scope frames: export without opening the app" },
        { text: "mydraw convert x.drawio --to excalidraw (or --to drawio); mydraw help lists all options" },
        { text: "Claude Code (MCP): list_drawings, get_scene, add_elements, build_diagram, connect, place_stencil, create_zone, lint_diagram, export, copy_to_clipboard, screenshot and more; each call is one undo step" },
      ],
    },
  ];
}

interface Props {
  onClose(): void;
  /** Close this and open Excalidraw's own help (tool and editing keys). */
  onOpenExcalidraw(): void;
}

export function HelpDialog({ onClose, onOpenExcalidraw }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Focus on open so Esc reaches the dialog.
  useEffect(() => box.current?.focus(), []);
  const sections = helpSections();
  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        tabIndex={-1}
        className="md-modal md-help"
        role="dialog"
        aria-modal="true"
        aria-label="mydraw features and shortcuts"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <h2>
          mydraw features and shortcuts <span className="md-help-version" data-md-version={APP_VERSION}>version {APP_VERSION_LABEL}</span>
        </h2>
        <p className="md-help-hint">
          Full reference: the README in the project folder. The drawing-tool and editing keys are in Excalidraw’s own help (press <kbd>?</kbd> on the canvas).
        </p>
        <button type="button" className="md-help-link" onClick={onOpenExcalidraw}>
          Excalidraw’s keyboard shortcuts…
        </button>
        {sections.map((s) => (
          <section key={s.title} className="md-help-section" data-help={s.title}>
            <h3>{s.title}</h3>
            <ul>
              {s.rows.map((r, i) => (
                <li key={i}>
                  {r.keys && <kbd>{r.keys}</kbd>}
                  <span>{r.text}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className="md-modal-actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
