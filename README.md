# mydraw

A local desktop diagramming app built on [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT). Adds network and cloud stencils, diagram generation from text, a data layer (properties, inventory, import), orthogonal arrows that route around shapes, and full control from Claude Code over MCP. Runs offline. Agent notes are in `CLAUDE.md` and `docs/notes/`; manual checks are in `TESTING.md`.

## Install

mydraw is one macOS app (Apple Silicon): the editor, the `mydraw` command and the Claude Code server are all inside `mydraw.app`.

mydraw is not signed or notarized by Apple, so macOS blocks a copy downloaded with a browser. The installer avoids that:

```bash
curl -fsSL https://raw.githubusercontent.com/e280l132/mydraw/main/install.sh | bash
```

It downloads the latest release DMG from GitHub with curl (curl downloads aren't quarantined), checks its SHA-256, copies `mydraw.app` to `/Applications` (or `~/Applications` when you have no admin rights; no password either way), clears the quarantine flags, links the `mydraw` command at `~/.local/bin/mydraw` (never replaces another file) and opens mydraw. Quit mydraw before re-running it. Read [install.sh](install.sh) first if you like; it is short.

mydraw then opens a **Set up mydraw** window: **Install the command** and **Connect Claude Code** (registers the built-in MCP server with Claude Code for all projects; asks before replacing another "mydraw" entry). Nothing happens until you click, every step has an undo button, and the window is in Preferences → Command line & Claude Code… later.

**By hand from the DMG** (download `mydraw-<version>-arm64.dmg` from [GitHub Releases](https://github.com/e280l132/mydraw/releases)):
1. Drag mydraw onto Applications. Without admin rights, drag it into the `Applications` folder in your home folder instead (create it if missing). Don't run mydraw from the disk image: macOS keeps blocking it there and updates can't work.
2. Open it once; macOS says it can't verify it. Then **System Settings → Privacy & Security → Open Anyway** and confirm. (Right-click → Open no longer skips this on current macOS.)
3. Still refused? In Terminal: `xattr -cr ~/Applications/mydraw.app` (or `/Applications/mydraw.app`), then open it.

After the first install, updates need none of this: the app downloads them itself (see Updates).

From this checkout: `npm install`, `npm run package` (builds `release/mydraw-<version>-arm64.dmg` and `release/mac-arm64/mydraw.app`), then `npm run install-app` (quit mydraw first; copies the app to `/Applications`, or `~/Applications` without admin rights, `MYDRAW_INSTALL_DIR` picks another folder, and links the command), or `MYDRAW_DMG=release/mydraw-<version>-arm64.dmg bash install.sh`. `npm run verify-package` checks a built package end to end. The DMG window's background is `packaging/dmg-background.html`; after editing it, `npm run dmg-background` re-renders the committed `dmg-background.tiff`.

By hand, without the window: `ln -sf /Applications/mydraw.app/Contents/Resources/bin/mydraw ~/.local/bin/mydraw` and `claude mcp add --scope user mydraw -- /Applications/mydraw.app/Contents/Resources/bin/mydraw mcp`.

The version is shown at the bottom of the main menu (☰), in the Help Center (F1), in About mydraw, and by `mydraw --version`. Settings, the stencil library and drawings live outside the app, so replacing it never touches them.

### Install on Windows

Windows 10/11, x64. Download `mydraw-<version>-x64-setup.exe` from [GitHub Releases](https://github.com/e280l132/mydraw/releases) and run it. It installs for your user only (`%LOCALAPPDATA%\Programs\mydraw`, no administrator), adds Start menu and desktop shortcuts, and opens `.excalidraw` files.

The installer is not code-signed yet, so SmartScreen says "Windows protected your PC": click **More info → Run anyway**. Updates come from the app itself afterwards (Help → Check for Updates…): it downloads the next installer, checks its SHA-256 and runs it silently when you restart or quit.

Claude → **Command line & Claude Code…** opens **Set up mydraw**: **Install the command** adds mydraw's `resources\bin` folder to your user PATH (open a new terminal afterwards; `mydraw --version` should answer), **Connect Claude Code** registers the built-in MCP server (`claude mcp add --scope user mydraw -e ELECTRON_RUN_AS_NODE=1 -- "<install>\mydraw.exe" "<install>\resources\bin\mydraw.mjs" mcp`). Claude Code's own Windows installer (`claude.exe`) and the npm one both work.

Settings are in `%APPDATA%\mydraw`, the stencil library in `Documents\mydraw\Library`. Uninstall from Settings → Apps; it keeps your settings and drawings.

From this checkout the Windows installer is built on GitHub Actions (`.github/workflows/windows.yml`, artifact `mydraw-windows-x64`), or on a Windows PC with `npm run package:win` and checked with `npm run verify-package:win` (installs it for the current user).

## First steps

1. Open mydraw. A short **Getting started tour** shows the main parts (Help → Getting started tour to see it again).
2. An empty drawing shows ways to start: draw, insert a template, import text (CSV, YAML, Mermaid, D2) or ask Claude. **Help → Open sample drawing** opens a drawing that shows the features.
3. Press **⇧⌘P** (or ⌘K with nothing selected) to find any command by typing, and **F1** for the Help Center: every feature explained, with a **Try it** button.
4. **File → New from template…** starts a new drawing from a ready-made diagram; **⇧⌘Y** opens the stencils (AWS, Azure, GCP, Kubernetes, network icons).
5. Save with ⌘S. Drawings with a file are saved automatically after every change (File → Autosave).

## Updates

Versions are major.minor (0.1, 0.2, …; a third number for bug-fix builds). The installed app checks GitHub once a day (Preferences → "Check for updates automatically"; Help → Check for Updates… any time). When a newer version is out, a banner offers **Update** (downloads the DMG, checks its SHA-256, prepares the new app next to the old one), **What's new** and **Skip this version**; **Restart now** swaps in the new version, or it is swapped when you next quit. The checksum proves the download is complete, not who made it: the app trusts the GitHub repository (there is no Apple signature). Behind a proxy, updates (and icon packs, fonts, Ask Claude) use the Mac's proxy settings from System Settings → Network; proxies that ask for a password are not supported yet. The installer uses curl, which needs `export HTTPS_PROXY=http://proxy:port` in that Terminal first.

Publishing a release (maintainer): see [RELEASING.md](RELEASING.md). In short: add a `## <version>` section to `CHANGELOG.md`, commit, then `npm run release -- minor`.

## Run from source

```bash
npm install
node node_modules/electron/install.js   # only if npm skipped Electron's binary download
npm run dev        # Vite dev server + Electron, restarts on main-process changes
npm start          # build and run the production bundle
```

## Test

```bash
npm test           # unit tests (vitest)
npm run typecheck
npm run smoke      # builds, then drives the real app with Playwright and the MCP server
```

## What it does

**Files and tabs**
- Several drawings open at once (⌘1–9, Ctrl+Tab), a dot on unsaved tabs, middle-click to close.
- New / Open / Save / Save As (`.excalidraw`), Open Recent, opening from Finder or the command line. Opening a `.drawio` file makes a new unsaved drawing (never saved back into the `.drawio`).
- Autosave for saved files, crash recovery for unsaved drawings, reload when a file changes on disk.
- **Drawings are portable.** Everything a drawing needs travels in its `.excalidraw` file: shapes, embedded icons and images, properties, relative links, the custom colors picked in it, and an id for its version history. Another person opens the file in mydraw (or plain Excalidraw: the extra data is ignored) and sees the same thing. Your app preferences (grid, theme, shortcuts, style presets) and the version history itself stay on your machine.
- **Version history** (⌥⌘V): a snapshot is kept on each save (autosaves at most every 2 minutes, 60 kept). Preview a version and restore it as one undo step. **Named versions** (⇧⌥⌘S, or the name field at the top of the dialog; ✎ names an existing one) and starred ones are never deleted. A **scrubber** with Play steps through every version ("Show changes" marks what changed from the one before). **Compare with** the current drawing or another version: added things get a green box, changed ones amber, removed ones show as red ghosts, all listed below; **Restore** puts one element back as it was. The history is tied to an id stored in the file, so renaming or moving the file keeps it. Save As starts a fresh history for the copy; a file you duplicate in Finder shares the original's until it is saved with Save As.
- **Drafts** (⇧⌥⌘D, File → Versions and drafts → Drafts…, command palette): keep a set of changes apart from the drawing (a future state such as "Add NAS backup", or a proposal) until you apply it. A draft opens in its own tab ("Draft: …") with its own undo history, and every tool works in it; a bar there switches between **Current** (the drawing as it is), **Draft** and **Diff** (added green, changed amber, removed red ghosts). **Apply** puts the changes into the drawing as one undo step and saves a named version "Draft: …"; an element changed in the drawing meanwhile is listed and you pick which version to keep. **Discard** throws the draft away. Rules, flows, layers and components you change in a draft come along on Apply. A drawing can have several drafts; they are saved in its file. In the Ask Claude box, **Propose as draft** has Claude make its changes in a new draft instead of the drawing. Claude can use `create_draft`, `diff_draft`, `apply_draft` and `discard_draft`.

**Export** (⇧⌘E, and Copy as in the menu)
- PNG, JPG, WebP, SVG, HTML viewer, PDF (vector; fit, A4/Letter, or actual size over sheets), PowerPoint (one picture per slide), draw.io, Mermaid flowchart, CSV and Markdown inventory, a Markdown document that explains the diagram (Document: `.md` + the `.svg` it links), and an Excalidraw library (`.excalidrawlib`: the drawing, selection or a frame as one library item for Excalidraw users; icons and images are left out because libraries cannot hold them).
- Scope: whole drawing, selection, one frame, or every frame (one file each, or one page or slide per frame in PDF, PowerPoint and draw.io). Scale, padding, background, dark mode, quality, embedded editable scene.
- **Keep an image up to date**: per drawing, every save also rewrites e.g. `network.png` next to `network.excalidraw` (always the whole drawing; save the drawing to a file first).

**Stencils** (⇧⌘Y)
- One library in `~/Documents/mydraw/Library/`. Search, favorites, recent, collections and groups. Click to insert, or drag onto the canvas.
- Icon packs download from the Stencils panel: AWS, Azure, Google Cloud, Kubernetes, network devices (Carbon), 2,300 product logos, ~2,700 self-hosted app icons (Dashboard Icons: Proxmox, Portainer, Pi-hole…), and infrastructure picks from Material Design Icons, Tabler and Lucide, Devicon dev logos and Simple Icons brand marks. Use the **Icon packs…** button next to the panel title to search and sort packs, download the ones you tick (none are ticked by default) and remove installed ones.
- draw.io's shape libraries are in the same dialog (show them with the **draw.io libraries** filter; **Tick all shown** picks every listed one): 47 libraries, about 11,600 shapes, among them Cisco, Cisco 19, Cisco SAFE, Network, Rack, AWS, Azure, Google Cloud, Kubernetes, Office, Electrical, P&ID and Signs. They are converted from draw.io's own stencils (jgraph/drawio, Apache-2.0; vendor icons under their owners' terms; draw.io's licence does not allow using them in Atlassian products) and install as "draw.io …" collections. Opening a `.drawio` file draws its stencil shapes too.
- Save a selection as a stencil (⌥⌘S saves it to My Stencils without asking for a name); import SVG, PNG and `.excalidrawlib` files.
- Stencils is the only library: Excalidraw's own Library button is hidden.
- Hand-drawn icons: any icon or stencil can be drawn by hand in eight looks: **Pen** (sketchy outlines, colours kept), **Marker** (bold ink, fill a little off the lines), **Pencil** (graphite hatching), **Crayon** (scribbled fill on grainy paper), **Ink** (black pen, cross-hatching), **Line art** (outlines only), **Hatch** and **Wobble** (shaky; for detailed and PNG icons). In the Stencils panel, the small button beside the search box shows a sample icon exactly as a click would insert it; its popover has a live preview, every look as a tile (Original + the eight), **Follow drawing style** (Clean → original, Sketch → the look), and the names settings. The style panel's **Icon style** row switches selected icons (Original / Pen / Pencil, previews of the real icon); its window shows every look as a tile and adjusts fill (solid, hatch, cross-hatch, scribble, dashed, none), outline (shade, ink, same, none), sketchiness, pen weight, fill offset, hatch spacing and angle, texture (pencil, paper), single/double lines, and **Redraw**. With nothing selected it sets the look for new icons. Switching back is exact, recolors keep the sketch, one undo step each. Palette: "Icons: marker look", "Make all icons hand-drawn", "Make all icons original".
- Names under icons (same popover): **Off · Match · ✎ Hand · Aa Plain** and **Hand font** (Excalifont, Virgil, Caveat, Kalam, Patrick Hand, … each shown in its own face). **Match** (default) writes the name in the hand font under hand-drawn icons and in the drawing's font under original ones (and follows when you switch an icon's style later). The Icon style window has the same **Names** row and **Hand font** for the selected icons. Palette: "Icon names: handwritten / drawing font / match the icon".
- Recolor icons (with undo), an eyedropper that copies the real color of any shape, icon or text (a label's own color, bold and large text, thick lines), and icons that keep their real colors in dark mode.

**Fonts** (Preferences → Fonts…)
- 21 extra fonts on top of Excalidraw's own, in Excalidraw's font list (searchable, each shown in its own font, with a pen icon for fun fonts and "Aa" for professional ones). Each weight is its own entry ("Inter Bold"), so labels can be bold.
  - **Fun** (hand-drawn, cartoon, whiteboard): Caveat, Kalam, Patrick Hand, Architects Daughter, Gochi Hand, Permanent Marker, Indie Flower, Comic Neue, Bangers, Luckiest Guy, Fredoka.
  - **Professional**: Inter, Roboto, Open Sans, Lato, IBM Plex Sans, Montserrat, Merriweather, Source Serif. **Mono**: IBM Plex Mono, JetBrains Mono.
- **Download more** from the Google Fonts catalog (free, open licences): search, pick weights, install, remove.
- A drawing **carries the fonts it uses** inside its file (only the letters' subsets it needs), so it looks the same on another machine, in exports and on the command line. Fonts that came with a drawing can be installed for all drawings from the Fonts dialog.
- The Clean drawing style writes new text in Inter; Sketch keeps Excalifont. Themes and style presets can name any of these fonts.

**Colors and styles**
- **Font size slider**: the sliders button after S / M / L / XL sets any size from 4 to 300 px. Labels in shapes and on arrows follow and the shape grows to fit; free text grows from the same point as with the S/M/L/XL buttons; one drag is one undo step. With nothing selected it sets the size of the next text you write.
- **Bold and italic**: B and I buttons under the Font family picker, or ⌘B / ⌘I, for the selected text and the labels of selected shapes and arrows (also while you are typing in a text). They switch the whole text to the bold or italic face of the same typeface (Inter → Inter Bold → Inter Bold Italic), so labels re-fit their shapes and one click is one undo step. Italic faces ship for the Professional and Mono fonts; a button is greyed out (with a hint) when the font has no such face, e.g. the hand-drawn fonts have no italic and Excalidraw's own fonts have neither.
- **Text outline**: with text (or a shape or arrow with a label) selected, the **Outline** target in the Colors tab puts a colored outline around the letters, so light text stays readable on any fill. Pick its color from the swatches, shades, Any color… or the eyedropper; the **Width** slider (or the number box) sets its thickness, live while you drag, None (or the crossed swatch) removes it. Shows on screen and in PNG, SVG, PDF, HTML and PowerPoint exports (not in draw.io). Claude sets it with `textOutline: {color, width}`.
- **Shadows**: the **Shadow** section of the style panel puts a shadow under (or inside) shapes, text, lines, arrows, freehand and icons. Its row has None, Soft and Drop like Excalidraw's own rows; the sliders button next to them opens every shadow: presets (Soft, Drop, Lifted, Hard, Glow, Long, Inner, Elevated, Neon, 3D, Float), the **kind** (Drop, Inner = inset, Layered = tight + wide shadow, 3D = a solid block along the angle, Ground = a soft ellipse under the shape), **Amount** (blur and distance together), color (swatches, the element's own stroke color, or any color), and opacity, blur, distance and angle. Slider drags preview live and are one undo step. "Labels and captions too" also shadows labels and icon captions. With nothing selected (pinned panel, or a drawing tool active) it sets the shadow for the shapes you draw next. Shows on screen (light and dark) and in PNG, JPG, WebP, SVG, HTML, PDF and PowerPoint exports (export padding grows to fit it); draw.io gets its own on/off shadow (Drop and Layered only). Style presets can carry a shadow (built-ins: Card, Floating, Glow, No shadow); command palette "Shadow: …", "Stronger / Weaker shadow", "Remove shadow". Claude sets it with `shadow: "soft"` (any preset name) or `{preset, kind, color, opacity, blur, distance, angle, amount}`, also per node or for a whole `build_diagram`.
- **More fills**: the **…** button at the end of the Fill row adds Scribble, Zigzag, Dots and Dashes patterns (drawn by the same sketch engine as Hatch, so they also open on excalidraw.com) and **gradients**: eight presets, start and end color, linear or radial, and a direction dial. A gradient works on rectangles, diamonds and ellipses; other apps see its start color. Excalidraw's own Fill buttons, or **Flat**, turn it back into a plain fill. Shows on screen and in every export; draw.io gets its gradient (four directions or radial). Palette "Fill: …", "Gradient: …". Style presets "Sky gradient", "Sunset gradient", "Flat fill". Claude: `fillStyle: "dots"`, `gradient: "sky"` or `{from, to, kind, angle}`, on elements, `build_diagram` nodes and style presets.
- **Floating style windows**: the windows that open from the panel (Fill …, Stroke style …, Shadow, and the stroke width / sloppiness / corner / font size sliders) can be dragged by their title bar anywhere on screen. A moved window stays open while you work on the canvas and opens in the same place next time; the dock button puts it back next to the panel, × closes it.
- **More stroke styles**: the **…** button at the end of the Stroke style row adds Short dash, Long dash, Dash dot, Dash dot dot, Dense dots and Sparse dots. Other apps see a plain dashed or dotted line; draw.io gets the real dash pattern. Excalidraw's own Solid / Dashed / Dotted switch back. With nothing selected they set the stroke for what you draw next. Palette "Stroke: …". Claude: `strokeStyle: "dash-dot"` (any of `short-dash long-dash dash-dot dash-dot-dot fine-dot sparse-dot`), also as `build_diagram` edge / zone `style` and in style presets.
- **Pin the style panel**: the pin in the Colors & styles header (or View → Keep style panel open) keeps the panel on screen with nothing selected, so Stroke and Fill set the colors of the next shapes and stencil labels. A color picked for a selection also becomes the default for the next shapes and labels.
- Colors tab with two palettes and an any-color picker. Colors you pick (picker or eyedropper) are remembered **in the drawing** (up to 12, shown as "In this drawing") and saved in its file. Opacity: Excalidraw's own Opacity row changes only the selection (with nothing selected it sets the opacity for new shapes), and presets and themes can carry an opacity. Theme and style presets (built in, and yours, saved globally) apply to the selection or the whole drawing.

**Generated diagrams** (Claude's `build_diagram`, Mermaid, templates)
- The right kind of diagram for the request: Claude first picks a **type** (architecture, network, flowchart, swimlane process, org chart / hierarchy, mind map, sequence, state machine, data model (ERD), timeline, cycle, hub and spokes, concept map), and the type brings its own layout, arrows and colours: a mind map radiates from its centre with a colour per branch, an org chart runs top down with levels in shades, a timeline puts events along an axis with phases, a sequence diagram draws lifelines and messages, a state machine gets start / end markers and self-loops, a data model shows each table's fields with crow's-foot ends, decisions in a flowchart become diamonds. Architecture and network diagrams keep role colours, icons and a legend; the other types leave them out.
- Two looks: **professional** (default: crisp lines, bold Montserrat title, Inter labels, IBM Plex Mono for IPs) and **sketch** (hand-drawn lines and handwriting fonts), chosen by asking for it.
- Arrows by meaning: thick primary flows, thin faded secondary ones, dashed or dotted kinds, arrowheads such as triangle, dot, diamond and crow's foot; one style per kind of relationship, shown in the legend.
- Shapes beyond boxes: database cylinder, cloud, queue, document, person, server, hexagon, folder; important nodes in bold, external ones greyed out; a second line under a label for an IP or a role.
- A diagram without a type that is clearly a hub, a ring or a branching tree also tries a radial, circle or org chart layout.
- Every build tries several layouts and keeps the cleanest (no arrow through a node, labels on free stretches, arrows apart) and reports what could be simpler.

**Diagrams from text** (MCP, and ⌥⌘U)
- `build_diagram`: nodes, edges and nested zones, laid out automatically, with icons from the library; `type` picks the kind of diagram (mind map, timeline, sequence, ERD, ...); `auto_layout {type}` re-lays out an existing drawing as that kind.
- **Zones by hand**: the toolbar's **Zone** button (or Diagram → Draw Zone) picks a kind (VPC, public / private subnet, AZ, region, network, DMZ, cluster, security group, …) with its conventional colours; drag a box and the shapes inside join it, then type its name. Shapes dragged into a zone join the innermost one, shapes dragged out leave. Right-click a selection → **Put in a zone**; right-click a zone → **Zone** (rename, fit to contents, select contents, remove keeping contents) and **Zone kind**. With a zone selected, the panel's **Zone** section sets the title size and kind; **Title text…** (or a second click on the title) selects the title for its font and colour. Zones are locked so clicks inside them reach their contents; click a zone's **title** to select it (move with its contents, resize, recolour, double-click the title to rename). It locks again once you click elsewhere.
- **Swimlanes** (⇧⌥⌘W, Diagram → Swimlanes, command palette for 2-6 rows or columns): a pool split into lanes. Shapes dropped in a lane belong to it and move with it. Click a lane's title to resize it (the lanes after it shift and every lane keeps the pool's width) or drag it past another lane to reorder; right-click → **Lane** adds a lane before / after, moves, renames or deletes one (with its contents). Lanes grow to hold their contents, fold like zones, and draw.io pools / swimlanes come in and go out as pools. Claude can use `create_swimlanes`, `update_swimlanes` and build_diagram `lanes`.
- Mermaid (flowcharts become zones; other Mermaid diagram types go through Mermaid), starter templates (3-tier web, AWS VPC, GCP project, home network, Kubernetes, homelab), legends, `auto_layout`.
- **Import from text** (⌥⌘U): paste or open CSV (a host list with zones, connections and properties, or a from/to list; from_port / to_port columns become labels at the arrow ends), YAML (the diagram spec with `a -> b: label` edges), or Mermaid.

**Properties and inventory**
- Hostname, IP, VLAN, role, owner, URL and notes on any shape or icon (the properties section in the right panel). Rest the pointer on a shape for a moment and a tip lists its properties, without selecting it. Property edits are not in the undo history.
- **Inventory table** (⌥⌘T): every node in one grid. Sort, filter, edit names and properties in place, select a node in the drawing, export CSV, or **Insert as table** to put the rows shown on the canvas.
- **Tables** (the toolbar's Table button, with a rows × columns picker; Diagram → Insert table, command palette, the quick connect shape picker): real rows × columns on the canvas for IP plans, port maps, VLAN lists, host inventories or revision tables. Double-click a cell and type; Tab / ⇧Tab, Enter and the arrow keys (at the edge of the text) move between cells, Tab past the last cell adds a row, ⇧Enter makes a line break. Rows grow with wrapped text; drag a column or row border to resize. Click a cell of the selected table, then drag or ⇧-click to highlight a block of cells: right-click inserts or deletes as many rows / columns as are highlighted, switches the header row or copies the table as CSV / Markdown, and the normal Colors & styles panel colours them (Fill, Stroke for borders and text, and a Text target for the text colour alone) with the usual font size, font and alignment, each cell keeping its look through every re-layout. Paste cells copied from a spreadsheet (TSV or CSV) to make a new table, or into a selected cell to fill the table from there (it grows to fit). Colors & styles work on the whole table or on cells selected inside it. Tables are plain shapes and text underneath, so search, find & replace, spellcheck and every export see them; Markdown / CSV exports include them, and draw.io files keep them as draw.io tables both ways.

**Links, pages and presentation**
- **Drill-down links**: a shape can link to a web address (opens in the browser) or a `.excalidraw` drawing (opens in a tab). Relative paths resolve from the saved drawing.
- **Pages** (⌥⌘P): frames are pages, each with a small preview that updates as you edit. Click to zoom, double-click to rename, arrows to reorder. Exports follow the order.
- **Presentation** (⌥⌘↵): frames as full-screen slides. Arrows, space or click to move, **L** for a laser pointer, Esc to leave.
- **Print** (⌘P, File menu): one sheet per page (frame), on Print layout's paper at actual size when it is on (else scaled onto A4), through the macOS print dialog.
- **Your own templates** (File → Save as template…): keeps the whole drawing in the stencil library's **My Templates** collection; File → New from template… and Insert → Template… list them next to the built-in ones (rename or delete them in the stencils panel).
- **Click actions (hotspots)**: in Properties, **On click** gives a shape an action: go to a page (frame), show / hide / toggle a layer, switch a rule set on / off, play a flow, or open a link (a web address or another `.excalidraw`). Clicking the shape runs it in presentation mode and in the exported HTML file (the layer and rule-set looks are in the file, so it works offline), which makes clickable drill-down maps and simple prototypes. In the editor, ⌘-click runs it (a plain click selects). Command palette: "Click action…", "Run click action", "Remove click action". draw.io export writes page and layer actions as draw.io links (`data:page/id`, `data:action/json`) and keeps every action for a round trip. Claude can set `action` on add_elements / update_elements.

**Quick connect** (hover or select a shape, icon or group, or select several; four "+" handles appear)
- **Click**: add a copy beside it (no arrow). Hovering a handle shows where it will go (with Option held, the arrow too).
- **Option-click**: add a connected copy. The arrow uses the last link style (below), so copies can be joined by plain lines too.
- **Drag a handle**: drop a connected copy where you let go, or onto another shape to connect to it. Esc cancels. A tip beside the pointer shows the link style in use and that right-clicking a "+" changes it (turn it off in Preferences → Quick connect shortcuts…).
- **⌘-click or ⌘-drag**: draw an arrow to another shape. The arrow routes around shapes in between, keeps a clear distance from them, and previews live as you move. Point at a side of the target to choose it. Click empty canvas to add a bend point (Backspace removes it). Double-click or Enter ends the arrow on empty canvas. Shift-click keeps linking from the same shape. While linking: the bar at the bottom (or R, A, D) picks the style (around shapes, elbow, straight, curved), the arrowheads (one end, both, none = a line) and dashed. Esc or right-click cancels.
- **Right-click** (Control-click on a Mac): the quick connect menu. Connect with an arrow around shapes, an elbow, straight or curved arrow, or a plain straight or curved line (Dashed and Both ends toggles), or add a connected copy, a copy, a shape or an icon.
- **Shift-click**: pick a basic shape (rectangle, rounded, ellipse, diamond, database, cloud, document, hexagon) or a stencil for a new connected node. A new plain shape opens its label for typing.
- **Labels count up**: a copy of "web-1" is "web-2", of "Server" is "Server 2" (skipping names the drawing already has). An icon still captioned with its own name ("EC2", "S3") keeps that name, and digits that belong to a product name in an icon caption ("M365") are not counted.
- **Several selected**: the handles act on all of them: each gets its own copy, or each is connected to the shape you pick. One undo step.
- **Keyboard**: ⌥⌘+arrow adds a connected copy on that side and selects it (press again to build a chain); ⇧⌥⌘+arrow adds a plain copy. Tab / ⇧Tab moves to the next / previous connected shape.
- Preferences → Quick connect shortcuts… rebinds the clicks, can open the label for typing after every add, and turns the drag tip on or off.

**Checks and layout**
- **Diagram lint** (⌥⌘L): overlaps, unconnected arrows, unlabeled nodes, missing IPs, off-palette colors, arrows on top of each other or through nodes, labels in the way, crowded nodes, very long arrows. Safe one-click fixes; "Fix all" is one undo step.
- **Layout grid** (⌘', or Grid settings… in the menu): lines or dots, spacing 4–100 px, a stronger line every N cells, any color, adjustable strength. Drawn behind the shapes. **Snap to grid** while moving, drawing and resizing (hold ⌘ to move freely); "Snap selection to grid" lines up existing shapes in one undo step. The grid is an app preference: it is never saved into drawings or exports.
- **Align and distribute**: select 2+ shapes or icons and the Align section is in the left panel just above Edges (distribute needs 3+). Also in the command palette ("Arrange") and on Excalidraw's keys: ⇧⌘←/→/↑/↓ align, ⌥H / ⌥V distribute.
- **Tidy** (Arrange menu, command palette): keeps your arrangement and makes small moves: rows and columns that nearly line up are lined up, nearly even spacing is evened, overlapping shapes are pushed apart, zones grow to fit, arrows follow. Works on the selection, or the whole drawing. Says so when there is nothing to tidy.
- **Auto layout** (Arrange → Lay out as → Best fit, command palette; was "Re-layout"): a fresh automatic layout that follows your drawing (the direction your arrows flow, the order things are in, notes stay next to their shape), tries several layouts and is applied only if it is clearly cleaner than what is there. A re-laid-out selection pushes the shapes around it out of the way. One undo step each.
- **Layout** (the **Layout** section of the left panel when two or more shapes, icons or groups or a zone are selected: Flow right, Flow down, Grid and the sliders button for all of them plus Tidy and Auto layout; also Arrange → Lay out as in the main menu and the menu bar, command palette "Layout: …"): pick the shape yourself: Flow down, Flow right, Tree down, Tree right, Radial (rings around the first node, whichever way the arrows point), Circle (everything on one ring, neighbours next to each other), Organic (force-directed), Org chart (top-down tree with compact subtrees and right-angle arrows), Mind map (the first node in the centre, branches left and right, curved lines), Timeline (in order along an axis, cards above and below) or Grid (packed rows). Works on the selection or the whole drawing, zones included; unlike Re-layout it is always applied. Pinned elements stay put. One undo step. Diagrams Claude builds also offer **Other layout** (style panel → Layout → sliders) to step through the other layouts that scored well.
- **Drawing scale and dimension lines** (Diagram menu, command palette): set a scale ("100 px = 1 m"; mm, cm, m, in, ft) and **Dimension line** draws a line with end bars labelled with its real length, which follows when you move it or change the scale. The rulers count in the unit, the panel shows the selection's size, and "Measure selected lines" adds up cable runs. Saved in the drawing.
- **Print layout** (View menu, Grid panel, command palette, or "Show the sheets on the canvas" in the PDF export): the A4 or Letter sheets a PDF at actual size would use are drawn behind the drawing (one set per frame), numbered, with their margins. Portrait, landscape or automatic.
- **Rulers and guide lines** (View menu, Grid panel, command palette): rulers along the top and left follow the zoom and show the selection's extent. Drag from a ruler onto the drawing for a guide line; drag its marker on the ruler to move it, back onto the ruler to remove it. Guides are saved in the drawing; "Remove all guide lines" in the palette clears them. Page sheets and guides never appear in exports.
- **Label placeholders**: write `%ip%` (any property: `%hostname%`, `%vlan%`, `%status%`…) in a label and it shows the value, updated when the property changes; double-click to see and edit the template. Command palette "Show IP under label" adds it to the selected (or every) shape. The Properties section lists what the label uses.
- **Conditional formatting** (Diagram menu, command palette): rules like "status is down → red fill, ⚠ badge" or "cpu > 80 → orange outline" restyle shapes from their properties, live; a shape's own look comes back when no rule matches. Rules can be grouped in sets and switched on and off together. Saved in the drawing.
- **Data badges**: a status dot, a value pill ("VLAN 10"), a progress bar, a glyph or a small stencil icon on a shape, from its properties (Properties section → Badges; command palette "Show status dots from status"). They move and export with the shape.
- **Live data** (Diagram menu → Data sources…): link a CSV or JSON file (or an http(s) URL) to the drawing; each row fills the properties of the shape it matches (by id, hostname, name or label) and updates when the file changes. With placeholders, rules and badges the drawing becomes a live status board (a cron job writes `status.csv`). The drawing asks before it reads a source it came with; a source that can't be read shows ⚠ on the tab, and the inventory shows where each value comes from.
- **Infrastructure import** (Import… → Infrastructure, or Claude's `import_infra`): draw what is really running from a docker-compose file, Docker on this Mac, Portainer, Kubernetes (`kubectl`), Terraform (`terraform show -json` or a state file) or Proxmox VE: zones per network / namespace / VPC / host, containers, workloads, VMs and resources with IP, status, image and ports as properties. **Refresh imported infrastructure** reads it again: moved shapes keep their place, new ones are added, removed ones are greyed out with a "removed" badge. Tick "keep status live" and status, IP and the rest follow the source every minute without a re-layout. API tokens stay in your keychain, never in the drawing.
- **Diagram as code** (⌥⌘E, View menu, command palette): a pane with a built diagram as YAML or a Mermaid flowchart. Type and the canvas follows (what is still there keeps its place); rename or connect things on the canvas and the code follows. Errors show with their line and leave the canvas alone. "Make diagram from selection" turns loose shapes into one. Import also reads D2 and Structurizr DSL.
- **Minimap** (⇧⌥⌘O, View menu, command palette): a small window with the whole drawing and a rectangle for what is on screen: drag the rectangle to pan, click to jump, scroll the wheel on it to zoom. Drag its title to move it.
- **Layers and tags** (⇧⌥⌘L, View menu, command palette): a floating Layers panel with an eye (show / hide), a lock (shown but not selectable) and a count per layer; drag rows to reorder, click a name to make it the active layer (new shapes land there), double-click to rename, × to delete (its shapes move to the default layer), Move selection here. Right-click a selection → Move to layer › to send it to any layer (or a new one). (The style panel's Arrange buttons only change the stacking order within the drawing; they are not layers.) Tags go on shapes in the panel's Properties; the tag chips in the Layers panel show only what has those tags. Exports leave hidden layers out (Export dialog: Layers). Layer changes are saved with the drawing but are not undone with ⌘Z.
- **Replace with…** (right-click a shape or icon, command palette; or hold ⌥ while dropping a stencil from the panel onto it): swap shapes and icons for another shape (rectangle, ellipse, diamond, database, cloud, document, queue, person, server, hexagon, folder) or any icon. Each keeps its place, label, properties, zone and arrows; one undo step.
- **Select by type** (command palette "Select all shapes / arrows / lines / text / icons / zones", "Select pinned elements", "…in the selected zone", "…with the same color"; menu bar Edit → Select): selects whole things (an icon with its caption, a zone with its title).
- **Same width / height / size** (a row at the bottom of the Align section, command palette, Edit → Make Same Size): the selected shapes take the size of the largest (or of a pinned one), each keeping its centre; labels re-fit, arrows follow, icons keep their size. One undo step.
- **Edit style…** (right-click one shape, text or arrow; command palette): its style as JSON (colors, fill, stroke, dash, roughness, opacity, roundness, font, shadow, gradient, hatch, text outline), applied in one undo step; mistakes are explained in the dialog.
- **Spellcheck** in text and labels (Preferences → Check spelling, on by default): right-click a misspelled word for suggestions or Add to Dictionary.
- **Labels at both arrow ends**: select an arrow and fill Start label / End label in the Properties section (ports like eth0 or Gi0/24, cardinality like 1..*); they sit beside the arrow's ends, follow it when shapes move, and go with it when it is deleted. Double-click one to edit it. CSV connection lists fill them from from_port / to_port columns; draw.io files keep them as edge labels at the ends.
- **Flow animation**: select arrows and pick a style in the Flow animation dropdown of the style panel (marching dashes, reverse, both ways, packets, pulse, comet, breathe, draw on) and a speed, or use the command palette ("Animate arrows (flow)", "Flow style: …"). It animates on screen, in presentation mode (slides are SVG now) and in SVG / HTML exports; PNG, PDF and PowerPoint show a still arrow. MCP `flow` on arrows and build_diagram kinds; draw.io `flowAnimation=1` both ways.
- **Line jumps at crossings**: where two arrows or lines cross, the upper one (higher in the stacking order) hops over the lower one (Arc) or leaves a gap (Gap). Pick None / Arc / Gap in the Line jumps row of the style panel with arrows selected, and the size (6-16 px) behind its sliders button; with nothing selected the row sets the jump for arrows you draw next. Also "Line jumps: none / arc / gap" in the command palette. **Every crossing at once**: tick "Every crossing in this drawing" in the size popover (or Diagram menu → Line jumps at every crossing, palette "Line jumps at every crossing: arc / gap / off"); every arrow and line then jumps over the ones below it, including arrows drawn later. Saved in the drawing; an arrow's own pick wins, and None on an arrow keeps it from jumping. Straight and elbow arrows jump; curved ones don't. Jumps show in every export and survive draw.io export and import (jumpStyle / jumpSize).
- **Path tracing** (⇧⌥⌘T, right-click → Trace dependencies, Diagram menu, command palette): select a node or zone and everything it reaches (Down: what breaks if it is down), what reaches it (Up) or both stays bright while the rest dims; pick depth 1, 2 or All and, when arrows have kinds, which kinds to follow. Arrows with no head or two heads count both ways; an arrow to a zone reaches everything in it. With two nodes selected, right-click → Trace path between shows every path from one to the other. The bar at the bottom counts nodes and arrows and has Select them, Copy list and Export trace (exports and Copy as are dimmed only while that is on). Esc or a click on empty canvas ends it; a click on another node traces from there. Nothing in the drawing changes.
- **Components** (right-click → Component, command palette, Diagram menu): turn a selection (say a server: icon, label, badge) into a component and place linked copies from Stencils → **This drawing** (click or drag). Double-click a copy to edit the component in place: the rest dims, and Done updates every copy in one undo step while each keeps its own label, properties, colours and arrows (Cancel puts it back). Double-clicking a copy's text edits only that copy's label. Copies resize in proportion; Detach makes plain shapes again; Select all instances; Save to My Stencils stores an unlinked copy. Properties shows "Instance of Server (v3)". Components are saved in the drawing (definitions are not part of undo).
- **Flows** (Diagram menu → Flows…, command palette; the panel's **?** explains it): walk through a diagram step by step. Select what a step shows, press + Step from selection and give it a caption; arrows between highlighted shapes and everything in a highlighted zone come along. Play dims everything else, outlines the step and shows the caption (← → or space to step, Enter opens a step's detailed flow, ↑ comes back, Esc ends and restores the view). Each step zooms to what it shows or keeps the view. Present plays a flow as full-screen slides; HTML exports play every flow with previous / next. Save as flow in the trace bar turns a trace into a flow. **Sequence** (panel, Diagram menu, palette) draws a flow as a sequence diagram in a frame beside the drawing: a lifeline per node (with its icon), one message per step with the caption as its label, detailed flows as boxes; it is redrawn when the flow changes. Flows are saved in the drawing (not part of undo).
- **Pin in place** (⇧⌥⌘P, right-click → Pin in place, Arrange menu, command palette): pinned shapes, icons, groups and zones stay exactly where they are when you Tidy, Auto layout or snap to grid, and when Claude lays out, tidies, aligns, distributes or rebuilds a diagram; the rest is arranged around them (a row lines up on a pinned shape, a new layout keeps clear of it). A pinned zone keeps its contents in place too. Unlike Excalidraw's lock, you can still select a pinned element (to style it, connect it or read its properties), but dragging it or nudging it with the arrow keys doesn't move it: the rest of the selection moves, arrows follow. Unpin to move it by hand. Selected pinned elements show a small pin mark; the Properties section says "Pinned". The pin is not part of undo (like properties). Excalidraw's own Align buttons don't know about pins.
- **Ask Claude** (the **Ask Claude** button at the top right of the tab bar, ⌥⌘J, Claude menu, command palette; the box drops down under the button): type what should change ("put the web servers in a row", "add a Redis cache between app and db") and Claude Code does it with mydraw's tools while you watch; each step shows in the box and is one undo step, Cancel stops it. Works on the selection, or the whole drawing. Needs Claude Code installed and logged in; each request uses your Claude usage. Model (Sonnet by default, Opus, Haiku) in the box or Preferences.
- **Polish with Claude** (button in the Ask Claude box, Claude menu, command palette; or `/mcp__mydraw__polish_diagram` in Claude Code): Claude works out what kind of diagram it is and restyles it as that kind (a mind map keeps branch colours, an org chart levels, a flowchart one accent colour). Architecture and network diagrams get mydraw's design guide: each kind of part gets its own colour (users blue, network violet, compute teal, data stores green, queues orange, security red, monitoring slate, external grey dashed), pale fills with firmer outlines, soft shadows, the main path's arrows thicker, one colour and dash per kind of arrow, a legend. Nothing is moved or renamed. Every Ask follows the same guide when Claude builds something: Claude picks the diagram type that fits the request (a guess from its wording helps), and after building it takes one more look at a screenshot to check that the layout fits what it shows.
- **Polished diagrams**: diagrams Claude builds (and imports from text, templates) are coloured by role with soft shadows and 2 px outlines by default; ask for a "plain" (professional) or "hand-drawn" (sketch) look instead.
- **Document this diagram** (Document button in the Ask Claude box, Claude menu, command palette; or `/mcp__mydraw__document_diagram` in Claude Code): Claude reads the drawing (scene, inventory, spec, screenshot, lint) and changes nothing: the run may only use read tools. It explains the overview, each zone and node's role, the data flows, dependencies, single points of failure and open questions. **Save document…** writes `<drawing>.md` and the `<drawing>.svg` it shows beside a saved drawing (else asks where), with the inventory table and the connection list added. Without Claude: Export → Document, palette "Export as document (no Claude)", `mydraw export x.excalidraw --format doc` or MCP `export {format: "doc", path: "x.md"}` write the same document from the drawing alone (zones, nodes, connections by kind, numbered steps).
- **Clean up sketch** (⇧⌥⌘K; select pen strokes → right-click → Clean up sketch; Arrange menu; command palette; Claude's `clean_up_sketch`): rough boxes, circles, diamonds, triangles, lines, curves and arrows drawn with the pen become real shapes at the same place and size, and arrows are bound to the shapes they touch (drawn in one stroke or with a separate head). The drawing style is kept (Sketch stays hand-drawn). Handwriting and unclear scribbles stay as drawn. **Recognise shapes while drawing** (Preferences, Arrange menu) converts a clear stroke as soon as you lift the pen; ⌘Z brings the stroke back.
- **Image to diagram** (⇧⌥⌘I; paste or drop a picture into the Ask Claude box → **Rebuild as diagram**; right-click a picture in the drawing → Rebuild as diagram; Import… → **From image**; Claude menu and command palette "Rebuild picture as diagram…"; or `/mcp__mydraw__image_to_diagram` in Claude Code): a whiteboard photo, a hand sketch or a screenshot of an old Visio / draw.io diagram becomes an editable diagram beside the picture: nodes with the labels as written, icons from the stencil library, zones and arrows in roughly the same arrangement. Claude compares a screenshot of its result with the picture and fixes what differs. The picture stays; delete it when you are happy. A picture can also go with an ordinary Ask ("what is missing from this sketch?"). Claude Code sessions can read any picture in a drawing with the `get_image` tool.
- **Tidy with Claude** (button in the Ask Claude box, Claude menu, command palette; or `/mcp__mydraw__tidy_diagram` in Claude Code): Claude looks at the drawing (scene and screenshot), works out what each part is (entry points, services, data stores, peers) and tidies it with judgment: peers in rows, the main path in one direction, nodes into the right zones, then lint and a screenshot to check.
- **Route arrows around shapes** (command palette): re-routes the selected arrows (or all of them) around shapes.
- **Find and replace** (⌥⌘F): match case, whole word, selection or whole drawing. ↑ / ↓ (Enter, Shift+Enter in the Find box) step through the matches and select each one; **Replace** changes the current match and moves on (Enter in the Replace box), **Replace all** changes every match in one undo step (⌘Enter).
- **Command palette** (⇧⌘P; ⌘K when nothing is selected): fuzzy search over every command, stencil, theme, preset, template, frame, element and file action.

**Appearance**
- App theme (System, Light, Dark), drawing style (Clean or Sketch; always shown and switchable with the **Clean | Sketch** switch at the right of the tab bar). Icons and images keep their exact colours in dark mode, on screen and in dark exports.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| ⇧⌘P, or ⌘K with nothing selected | Command palette |
| ⌘' | Show / hide the layout grid |
| ⌥⌘F | Find and replace |
| ⌥⌘J | Ask Claude (Claude Code edits the drawing; Tidy with Claude) |
| ⌥⌘T | Inventory table |
| ⌥⌘L | Diagram lint |
| ⌥⌘P | Pages panel |
| ⇧⌥⌘O | Minimap |
| ⇧⌥⌘L | Layers panel |
| ⌥⌘E | Diagram as code |
| ⌥⌘U | Import diagram from text |
| ⌥⌘V | Version history |
| ⇧⌥⌘S | Save the drawing as a named version |
| ⇧⌥⌘D | Drafts of the drawing (start, open, apply, discard) |
| ⇧⌥⌘I | Rebuild the selected picture as a diagram (Claude) |
| ⇧⌥⌘K | Clean up sketch (pen strokes → shapes and arrows) |
| ⇧⌥⌘P | Pin / unpin the selection: Tidy, Auto layout, snap and Claude's layout tools leave it in place |
| ⇧⌥⌘T | Trace dependencies of the selection (upstream / downstream; the rest dims) |
| ⇧⌥⌘W | Insert swimlanes (a pool with 3 lanes) |
| ⌥⌘C | Copy look: style brush that paints the selected shape's fill (gradient, pattern), and on request its stroke, shadow and text, onto other shapes |
| ⇧⌥⌘V | Paste look: give the selection the look you copied with ⌥⌘C |
| ⌥⌘↵ | Presentation |
| ⇧⌘E | Export |
| ⌘P | Print: one sheet per page (frame), on Print layout's paper (A4 when it is off), through the print dialog |
| ⇧⌘Y | Stencils panel |
| ⌘B, ⌘I | Bold, italic for the selected text and labels (fonts with a bold / italic face) |
| F1 | Help Center: search every feature, with a Try it button for each |
| ⌘, | Settings |
| ⌥⌘←/→/↑/↓, ⇧⌥⌘←/→/↑/↓ | Quick connect: add a connected copy of the selection on that side (with ⇧: a plain copy, not connected) |
| ⇥ (Tab), ⇧Tab | Select the next / previous shape connected to the selected one |
| ⌘F, Alt+S, ? | Excalidraw's own find, object snapping, help |

The menu bar has File, Edit, Insert, Format, Arrange, Diagram, View, Claude and Help; the main menu (☰) has the same sections, plus Preferences. Hover a menu item to see what it does; items that need a selection are greyed out until there is one. Right-click the canvas, a tab, a page or a layer for what fits it. **Help Center** (F1, Help menu, the **?** in the tab bar and in panels): every feature explained with a **Try it** button; search it like the command palette. Excalidraw's own help (`?`: drawing-tool and editing keys) and the Help Center link to each other. A new install starts with a short **Getting started tour** (Help menu to take it again), an empty drawing shows ways to start, **What's new** appears once after an update, and now and then a one-line tip fits what you selected (Settings → Help → Show tips). Ask Claude also answers "how do I…" questions about mydraw.

On a quick-connect handle: click, Option-click, ⌘-click, Shift-click, right-click, drag (see above). On Windows and Linux, Ctrl replaces ⌘.

## Command line

`mydraw` exports and converts drawings without opening the app (it renders in a hidden window). The installed app provides it (see Install); from a checkout use `npm run build && npm link` instead.

```bash
mydraw export net.excalidraw --format jpg --scale 2 --frame "Prod"   # -> net.jpg
mydraw export net.excalidraw --format pdf --scope frames --page a4   # one page per frame
mydraw export net.excalidraw --scope frames -o shots/                # one PNG per frame
mydraw export net.excalidraw -o slides.pptx --slides 4:3 --dark
mydraw convert x.drawio --to excalidraw                              # best effort; skipped parts are listed
mydraw convert net.excalidraw --to drawio
mydraw --version
mydraw help                                                          # all options
```

Formats: png, jpg, webp, svg, html, pdf, pptx, drawio, mermaid, csv, markdown, doc (`<name>.md` + `<name>.svg`; name it with `--format doc`), excalidrawlib, excalidraw. Options: `--scope all|frame|frames`, `--frame`, `--padding`, `--scale`, `--dark`, `--no-background`, `--background #hex`, `--quality`, `--embed-scene`, `--page fit|a4|letter`, `--actual-size`, `--slides 16:9|4:3`, `-o`, `-q`. Inputs: `.excalidraw` and `.drawio`.

## Claude Code (MCP)

The MCP server talks to the running app (it starts the app if needed). The installed app ships it (`mydraw mcp`, see Install). To work on mydraw itself, register the checkout's server instead; it drives the checkout's own build, never the installed app (set `MYDRAW_APP=/Applications/mydraw.app` to change that):

```bash
claude mcp add --scope user mydraw -- node ~/Projects/mydraw/mcp/dist/index.js
```

Both share the app data folder, so only one mydraw runs at a time: quit the installed app before `npm start`, and the other way round.

103 tools cover: drawings (`list_drawings`, `new_drawing`, `open_drawing`, `activate_drawing`, `save`, `export`, `screenshot`, `copy_to_clipboard`), reading (`get_scene`, `get_element`, `get_selection`, `get_inventory`, `get_color`), building (`build_diagram`, `import_diagram`, `mermaid_to_scene`, `list_templates` / `apply_template`, `add_elements`, `connect` with `avoid: true` for arrows around shapes (arrows take `startLabel` / `endLabel` for labels at their ends and `jump: "arc" | "gap"` for hops at crossings, also on `build_diagram` edges and diagram-wide), `place_stencil`, `create_zone`, `fold_zone` (collapse / expand a zone), `add_legend`, `get_diagram_spec` (the stored build_diagram spec, to rebuild), `get_conventions` (drawing conventions for AWS, Azure, GCP, Kubernetes, networks, flows), `get_examples` (an example spec per diagram type, `{type}`)), editing (`update_elements`, `move`, `recolor`, `set_properties`, `tidy`, `align`, `distribute`, `route_around`, `auto_layout`, `pin` (keep elements in place for layouts), `match_size`, `select` by type, `save_version` / `list_versions` / `compare_versions`, `replace_shape`, `set_scale` (and `type: "dimension"` in `add_elements`), `set_jumps` (line jumps at every crossing), `set_rules` / `list_rules` / `delete_rule` (conditional formatting), `add_data_source` / `list_data_sources` / `refresh_data` / `remove_data_source` (live data), `import_infra` (docker-compose, Docker, Portainer, Kubernetes, Terraform, Proxmox), `get_diagram_code` / `set_diagram_code` (edit a diagram as YAML / Mermaid / D2 / Structurizr), `delete_elements`, `group` / `ungroup`, `select`, `zoom_to_fit`), impact questions (`trace` up/downstream or the paths between two nodes, read-only; `clear_trace`), walkthroughs (`set_flow`, `list_flows`, `play_flow` with a screenshot per step; `build_diagram` `flows`, and numbered edge steps make a flow; `sequence_from_flow` draws a flow as a sequence diagram), layers (`list_layers`, `set_layer`), master page (`set_master` / `remove_master`: a title block on every page), components (`create_component`, `place_component`, `update_component`, `list_components`; `component` on `build_diagram` nodes), tables (`add_table`, `update_table`, `build_diagram` `tables`; `get_scene` shows `type: "table"` with its cells), stencils (`search_stencils`, `list_collections`, `save_as_stencil`, `add_stencil_file`, `delete_stencil`), styles (`list_palettes`, `list_themes`, `apply_theme`, `save_theme` / `delete_theme`, `apply_style_preset`, `save_style_preset` / `delete_style_preset`, `copy_look` to give elements another element's look), `list_fonts`, checks (`lint_diagram`), `undo` / `redo`, and the raw `set_scene` / `raw_update`. Effects (shadows, gradients, fills, dash styles, text outlines, hand-drawn icons via `iconStyle`, fonts by name) work in `add_elements`, `update_elements` and `build_diagram`. Each tool call is one undo step.

After `npm run build`, restart the app and the Claude Code session: both keep running the old code (tool results carry a `WARNING:` when they notice).

## Layout

```
app/src/      Electron main process + preload (bundled by esbuild to app/dist)
web/src/      React renderer with Excalidraw (Vite)
shared/       Types and pure helpers used by both (routing, lint, import, export formats)
mcp/          the MCP server for Claude Code
scripts/      dev, build, smoke-test, package, install and release scripts
packaging/    the shell wrapper of the installed `mydraw` command
bin/          the mydraw command (headless CLI, app/src/cli.ts)
tests/        vitest unit tests
```

Excalidraw is pinned to an exact version and some features rely on its internals: read [EXCALIDRAW-UPGRADE.md](EXCALIDRAW-UPGRADE.md) before upgrading it.

App data (settings, recovery, version history) lives in `~/Library/Application Support/mydraw/`; the stencil library in `~/Documents/mydraw/Library/`.

## App name and icon

`assets/icon.svg` is the source icon; `npm run icon` regenerates `assets/icon.png` and `assets/icon.icns`. On macOS, dev, start and smoke run a copy of Electron renamed to `mydraw.app` (built in `.electron/` by `scripts/electron-app.mjs`), so the menu bar, Dock and ⌘-Tab show "mydraw". The packaged app gets name, icon and file types from `electron-builder.yml`.
