# Changelog

Versions are major.minor (0.1, 0.2, …); a third number marks a bug-fix build (0.1.1). Each
section below becomes the release notes of that version (`npm run release`), which the app shows
under "What's new" when it offers the update.

## 0.10.2

- Fixed: after duplicating a zone (⌘D or Alt-drag), dragging one moved both. The copy is now a zone of its own, with its own title, and one undo removes it
- Drawings saved with zones stuck together this way are repaired when you open them

## 0.10.1

- Fixed: dragging a duplicated zone (⌘D on an availability zone inside a VPC, for example) could blank the window. Zones of the same size placed on one spot no longer end up inside each other, and dragging a zone can no longer loop
- Fixed: a zone duplicated with ⌘D, Alt-drag or copy / paste kept its title tied to the original zone; the copy now has its own title, and a title copied on its own becomes plain text

## 0.10

- Ask Claude asks before drawing: when a request for a new diagram is vague, Claude shows a short outline and a few questions as clickable choices (the style as picture cards), with its own pick preselected; **Build** draws it. **Ask me first** always asks, "just draw it" skips the questions, and Preferences → **Ask before drawing** sets When unclear / Always / Never
- Diagrams in seven styles, picked from the request: showcase, blueprint (formal cloud docs), network map (core in the middle, sites around it), whiteboard (grid paper, captions beside icons), hand-drawn (workshop sketches, request / response flows), **C4** (people, systems, containers, components with their technology) and **dark** (dark panel, neon accents)
- Claude picks the right kind of diagram: mind maps, org charts, timelines, sequence diagrams, state machines, data models (ERD), flowcharts, swimlane processes, cycles and concept maps each get their own layout, arrows and colours
- Cloud diagrams: a load balancer spanning two availability zones sits across both public subnets; gateways sit on the VPC border; bigger technology badges
- Network maps with a data centre or core router linked to several sites are drawn as a hub with the sites around it
- Right-click an arrow or line → **Label ›** to add or edit its middle, start or end label and type it straight away; lines can have a label too. Excalidraw's Edit arrow / Edit line now reads **Edit points**
- Fixed: the font size slider closed as soon as you dragged it while editing an arrow's label
- Fixed: autosave never overwrites a file another program changed in the meantime (it reports the conflict instead), and a cancelled Save As keeps the drawing's version history
- Autosave does less work, and no longer waits for a pause: it runs at least every 10 seconds while you keep working
- Keep an image up to date: with autosave the image is drawn when you switch to another app, pause, close or save, not after every autosave
- Keep an image up to date: closing a tab or quitting right after a save no longer leaves the image stale or missing
- An unsaved drawing now has a **Save drawing…** button in the export dialog, instead of greyed-out PNG / SVG choices

## 0.9

- Generated diagrams look like showcase pieces by default: a title block with a hairline, icons on role-coloured cards, primary nodes with a soft gradient, faded zones, a legend that goes into an empty corner when one fits (otherwise beside or under the diagram), and the main path drawn as the primary arrows with monitoring arrows secondary
- Better layouts: several candidate layouts are scored and the cleanest is kept. Side arrows (DNS, monitoring) no longer push a whole zone down the flow, zones are laid out as blocks, nodes are balanced over their fans, empty space is closed up, fan-outs share one trunk line, and entry points sit first with data stores last
- Arrows route around shapes across the whole diagram; straight arrows drop past zone titles instead of hooking into the side of a node
- Style panel → Layout → **Other layout** steps to the next scored layout of a built diagram
- Arrow labels placed on a free stretch stay there when the arrow moves, and icon subtitles stay inside their card
- Ask Claude checks its own result: after a change, the drawing is linted and design findings are fixed in the same run. The Ask box suggests a one-off Opus run for big diagram work
- Claude gets a design score and design checks (title, legend, arrow hierarchy, contrast, tiny text, labels that don't fit) with build_diagram and lint_diagram; `get_examples` returns showcase example diagrams to copy the style from
- Claude can set typography, title colour, node and zone effects and arrow shadows in build_diagram, search several icon names at once, and point arrows at a grid band or cell
- Icons: the official AWS, Azure, Google Cloud and Kubernetes sets rank above legacy draw.io ones; plain node names pick their icon automatically
- Diagrams build much faster while Claude works in the background (the hidden window was throttled); build_diagram reports its timings
- `connect` uses elbow routing in a drawing with a built diagram; moving a node of a built diagram pins it, so a rebuild keeps it where you put it

## 0.8.1

- mydraw for Windows (10/11, x64): a per-user installer (`mydraw-0.8.1-x64-setup.exe`, no administrator) that updates itself like the Mac app; the Set up window adds the `mydraw` command to your PATH and connects Claude Code. The installer isn't code-signed: SmartScreen asks once, click More info → Run anyway
- On Windows, AltGr typing (€, @, ł…) is never taken as a Ctrl+Alt shortcut
- Print (⌘P, File menu): one sheet per page, on Print layout's paper (A4 when it is off), through the print dialog
- Your own templates: File → Save as template… keeps a drawing as a template, offered next to the built-in ones
- Laser pointer in presentations: press L (or the red dot in the corner) and point at the slide
- A calmer first launch: no Set up window when mydraw is already in Applications. Moving it there is the only question, and a small banner asks again later. The command line and Claude Code are set up when you want them (welcome screen, Claude menu)
- Ask Claude says right away when Claude Code isn't installed, before you type a request
- Clearer names: "Tidy (keep arrangement)", "Auto layout (rearrange)" (was Re-layout, now under Lay out as), "Print layout" (was Page view), "Logical group" zones (was Group), and "Make a page from selection" in the right-click menu
- Shorter menus: zone, lane and table commands are in the right-click menu and the command palette instead of greyed-out Diagram submenus; Save as stencil moved to Insert; Versions and drafts share one File submenu
- File → New from template… now starts a new drawing instead of adding the template to the one you have open
- A file that isn't a drawing (or is damaged) says so in plain words and no longer stays in Open Recent
- Paste look has its own shortcut, ⇧⌥⌘V, the partner of Copy look (⌥⌘C)

## 0.8

- Menus that make sense: every command now has one name, one description and one shortcut in the menu bar, the ☰ menu, the command palette, right-click and help. New Insert, Format and Help menus; the long Diagram menu is split into submenus (Zone, Lane, Table, Component, Data, Trace, Flows, Click action, Measure, Stencil). Menu items explain themselves when you hover, grey out when nothing fitting is selected, and panels and settings show check marks
- Right-click does more: on an empty canvas it offers Insert, Select, Tidy and Ask Claude; on a selection, Layout (align, distribute, same size, lay out as), zone kinds grouped by Cloud / Network / Generic, and Organize (layers, components, stencils). Tabs, page rows and layer rows have their own right-click menus
- Help Center (F1) replaces the old help window: search for what you want to do, read a short how-to and press Try it to run the command. The ? buttons in the tab bar and panels open the matching topic
- Command palette: a description for each command, your recent commands, suggestions for what is selected, and "How to" topics
- Getting started: a short tour of the main features, a welcome screen on empty drawings with ways to start, a sample drawing, one-time tips that fit what you selected, and What's new after an update. Settings… (⌘,) gathers the preferences in one window
- Ask Claude knows mydraw's help, so "how do I add a swimlane?" gets a real answer
- Stencil and component tiles: the Menu key or ⇧F10 opens a tile's menu; the arrow keys move through it and Esc closes it
- Fixed: after some automatic updates (a shape joining a zone, swimlanes adjusting, rules, layers), later changes by Claude or the command palette could be missing from undo, for example a zone that grew stayed grown after ⌘Z

## 0.7

- Master page: a title block drawn once and shown on every page (frame) and in every export. Diagram → Master page… starts from a Simple, Engineering or Network title block, or turns the selected shapes into the master (where they sit in their frame becomes its place). Texts in it can show {title}, {page}, {pages}, {date}, {file}, {version} (the latest named version) and {author}, filled in per page in reading order. New frames get it, deleted frames lose it, and moving or resizing a frame keeps it in its corner. Pick the corner and distance, set the title and author, switch it off for one page or all, or double-click it to edit (Done updates every page). Exports can leave it out (Export dialog, `master: false`); a drawing without frames shows it in exports only. Claude can set it with `set_master` / `remove_master`
- Layers and tags: View → Layers (⇧⌥⌘L) opens a Layers panel. Hide a layer (it is not drawn, can't be clicked and is left out of exports), lock it (drawn but not selectable), rename, drag to reorder (the drawing restacks), delete (its shapes move to the default layer). New shapes go in the active layer; Move selection here, or right-click → Move to layer › (any layer, or a new one), moves shapes. Tags (Properties) label shapes, and the tag chips in the panel show only what has them. Select by type can pick a layer or a tag. Exports can include hidden layers (Export dialog, `layers: "all"`, CLI `--layers`), and draw.io files keep their layers both ways. The master page lives in its own Master layer. Layer changes are saved with the drawing but are not undone with ⌘Z. Claude can use `list_layers`, `set_layer` and `layer` / `tags` on shapes and diagram nodes
- Collapsible zones: click the small ▾ right of a zone's title to fold the zone to its title bar ("▸ VPC (5)"). What is inside is hidden (on screen, in exports and in lint), arrows to it end on the zone, and nothing around it moves. ▸ opens it again with every shape, size and arrow as it was. Also in the Zone section (Fold / Unfold), right-click → Zone, the Diagram menu and the palette, with Unfold all zones. Tidy and Re-layout keep folded zones folded. Claude can use `fold_zone`, and `folded: true` on build_diagram zones
- Swimlanes: Diagram → Swimlanes (⇧⌥⌘W, or the palette for 2-6 rows or columns) inserts a pool split into lanes. Shapes dropped in a lane belong to it and move with it. Click a lane's title to resize it (the lanes after it shift, every lane keeps the pool's width) or drag it past another lane to swap them; right-click → Lane adds a lane before / after, moves, renames or deletes one (with what is in it). Lanes grow to hold their contents and fold like zones. draw.io pools and swimlanes open as pools and are saved as pools. Claude can use `create_swimlanes`, `update_swimlanes` and `lanes` in build_diagram
- Sequence diagram of a flow: Sequence in the Flows panel (also Diagram → Flows and the palette) draws the flow as a sequence diagram in a frame beside the drawing: a lifeline per shape or icon in the order they first appear, one message per step between its two shapes (the step's arrow gives the direction, its caption the label, an answer straight back is dashed), detailed flows as boxes around their messages. It is drawn again when the flow changes. Claude can use `sequence_from_flow`
- Drafts: File → Drafts… (⇧⌥⌘D) keeps a set of changes apart from the drawing until you apply them, for a future state ("Add NAS backup") or a proposal. A draft opens in its own tab with its own undo; every tool works in it. Its bar switches between Current, Draft and Diff (added green, changed amber, removed red). Apply puts the changes into the drawing as one undo step and saves a named version; if you changed the same shape in the drawing meanwhile, you pick which version to keep. Discard throws the draft away. Drafts are saved in the drawing's file. In the Ask Claude box, Propose as draft has Claude make its changes in a new draft for you to review. Claude can use create_draft, diff_draft, apply_draft and discard_draft. Rules, flows, layers, components and data sources you change in a draft come along when you apply it.
- Click actions (hotspots): Properties → On click makes a shape clickable. It can go to a page (frame), show / hide / toggle a layer, switch a conditional-formatting rule set, play a flow or open a link (a web address or another .excalidraw). Clicks run it in presentation mode and in the exported HTML file (offline: the layer and rule looks are in the file), and ⌘-click runs it in the editor. Good for drill-down network maps and clickable prototypes. draw.io export writes page and layer actions as draw.io links; Claude sets `action` on add_elements / update_elements. In the HTML page a rule-set button switches the rule's badges too.
- Image to diagram (⇧⌥⌘I): paste or drop a whiteboard photo, a hand sketch or a screenshot of an old Visio / draw.io diagram into the Ask Claude box and press Rebuild as diagram (or right-click a picture in the drawing → Rebuild as diagram, or Import… → From image). Claude builds an editable diagram beside the picture: the labels as written, icons from the stencil library, zones and arrows in about the same arrangement, then compares it with the picture and fixes what differs. Keep or delete the picture afterwards. A picture can also go with an ordinary Ask, and Claude Code can read any picture in a drawing with the new get_image tool (or the image_to_diagram prompt).
- Clean up sketch (⇧⌥⌘K): draw rough boxes, circles, diamonds, triangles, lines, curves and arrows with the pen, select them and right-click → Clean up sketch (also the Arrange menu and the command palette). They become real shapes at the same place and size, arrows bound to the shapes they touch, in your drawing style; handwriting stays as drawn. Turn on Preferences → Recognise shapes while drawing to convert each clear stroke as soon as you lift the pen (⌘Z brings the stroke back). Claude can do it too (clean_up_sketch).
- The style panel's stacking buttons (send to back / backward / forward / to front) are now titled Arrange instead of Layers, so they are not confused with the new Layers panel.

## 0.6

- The shape toolbar has mydraw's own tools after Excalidraw's: Table (pick rows × columns) and Zone
- Zones by hand: pick a kind from the toolbar's Zone button (VPC, subnets, AZ, region, network, DMZ, cluster, security group, …), drag a box and type its name; shapes inside join it. Shapes dragged into a zone join it and leave when dragged out. Put the selection in a zone, change a zone's kind, fit it to its contents, select its contents or remove it keeping the contents, from the right-click menu, the Diagram menu, the main menu and the command palette. With a zone selected, the panel's Zone section sets the title size and kind, fits the zone or selects its contents; Title text… selects the title for its font and colour
- The font size slider now changes the text you are typing in (it used to say "Nothing selected" and only set the size for new text) and a selected zone's title
- Tables: Diagram → Insert table (also the command palette and the quick connect shape picker) puts a real table on the canvas for IP plans, port maps, VLAN lists or revision tables. Double-click a cell to type; Tab, Enter and the arrow keys move between cells, and rows grow with their text. Drag a column or row border to resize; highlight a block of cells by dragging across them, then right-click to add or delete as many rows and columns as are highlighted, switch the header row or copy the table as CSV / Markdown. Colors & styles colour the highlighted cells (or the whole table): Fill, Stroke for borders and text and a Text target for the text alone, plus font size, font and alignment. Paste cells from a spreadsheet to make a table (or fill one), or insert the inventory as a table. Markdown and CSV exports include tables and draw.io files keep them as tables both ways. Claude can use them too (`add_table`, `update_table`, and `tables` in build_diagram)
- Components: turn a selection into a reusable component (right-click → Component → Create component…) and place linked copies from the Stencils panel's new This drawing tab (click or drag). Double-click a copy to edit the component in place (the rest dims; Done or Cancel in the bar): every copy follows, while each keeps its own label, properties, colours and arrows. Resizing a copy keeps its proportions. Detach turns a copy back into plain shapes, Select all instances finds every copy, Save to My Stencils keeps an unlinked copy, and Properties shows "Instance of Server (v3)". Claude can use them too (`create_component`, `place_component`, `update_component`, `list_components`, and `component` on build_diagram nodes)
- Flows: walk through a diagram step by step. In the new Flows panel (Diagram menu → Flows…, command palette) select what a step shows, press + Step from selection and give it a caption; Play dims everything else, outlines the step and shows the caption at the bottom (← → or space to step, Esc to end). A step can open a more detailed flow (Enter) and come back (↑). Present shows a flow as full-screen slides, one per step, and HTML exports play every flow with previous / next buttons. A path trace can be saved as a flow (Save as flow in the trace bar). Claude can write and play flows (`set_flow`, `list_flows`, `play_flow` with a screenshot per step), and numbered steps in a diagram it builds become a flow by themselves
- Flow animation: select arrows and pick a style in the new Flow animation dropdown of the style panel, then a speed (Slow / Normal / Fast; also "Animate arrows (flow)" and "Flow style: …" in the command palette). Styles: marching dashes, reverse dashes, both ways, packets, pulse, comet, breathe and draw on. It runs on screen (paused while the window is hidden, still with reduced motion), in presentation mode and in SVG / HTML exports; PNG, PDF and PowerPoint show a still arrow. Claude can set it with `flow` on arrows and arrow kinds; draw.io files keep it as `flowAnimation=1`.
- Presentation mode shows slides as SVG instead of PNG images, so they stay sharp at any window size and can animate.
- Shorter right-click menu: Pin in place / Unpin comes first; Copy as, Arrange (layers and flip), Link and Stencil open as submenus.
- Tidier menus: the main menu and the menu bar have new Edit, Arrange and Claude sections (Diagram was one long list), short titled groups inside each section, and the command palette uses the same category names. The style panel's Properties fields start collapsed and sit at the bottom, below the style rows.
- Arrowheads grow with the stroke width: a thick arrow no longer ends in a thin little head (arrows 2 px and thinner look as before).
- Fix: shapes with a shadow disappeared from presentation slides and SVG / HTML exports (the shadow was placed away from its shape and clipped it), and data badges landed off their shape in SVG / HTML exports

## 0.5.1

- Fix: text in Excalifont (and Excalidraw's other built-in fonts: Virgil, Nunito, Comic Shanns, …) drew in a plain fallback font on some Macs, because the app looked for those fonts online instead of using its own copies. They now always load from the app, offline

## 0.5

- Line jumps at crossings: where arrows cross, the upper one hops over the lower one (Arc) or leaves a small gap (Gap), like draw.io. Pick it in the new Line jumps row of the style panel (size 6-16 px behind the sliders button); with nothing selected it sets the jump for new arrows. Works for straight and elbow arrows and lines, on screen and in every export, and round-trips through draw.io files. Claude can set it with `jump` and uses it when a diagram can't avoid crossings
- Line jumps at every crossing: one switch per drawing (Line jumps popover, Diagram menu, command palette) makes every arrow and line jump where it crosses another, including arrows drawn later; saved in the drawing. Arrows with their own pick keep it, and None on an arrow keeps it out. Claude turns it on with `set_jumps`
- Pinned elements stay put when you drag them or nudge them with the arrow keys (the rest of the selection still moves); unpin to move them by hand. Dragging an unpinned zone leaves pinned elements inside it in place
- Fix: the style brush (Copy look) and the eyedropper pick a line or arrow drawn on top of a filled shape, instead of the shape under it

## 0.4

- See what Claude is changing: what Claude adds (green), changes (purple) or removes (red) flashes on the canvas, from the Ask box or any Claude Code session; arrows glow along their path, big changes get one outline with a count, and a dot marks other tabs Claude changed. Click a step in the Ask box to select what it changed. "Follow changes" (Ask box, Preferences) keeps them in view without moving the view while you drag or type. Preferences → "Highlight changes for": 1.5 s, 4 s (default), 10 s or until you click (Esc also clears)
- Document this diagram: the Ask Claude box's Document button (also Diagram menu, command palette) has Claude read the drawing, without changing anything, and explain it: overview, zones, what each part does, data flows, dependencies, single points of failure and open questions. Save document… writes it as Markdown beside the drawing with the picture (SVG) and the inventory table. Without Claude: Export → Document, "Export as document (no Claude)", `mydraw export x.excalidraw --format doc`, or MCP `export {format: "doc"}`
- Path tracing (⇧⌥⌘T, right-click → Trace dependencies): select a node or zone to see everything it reaches (Down: what breaks if it is down), what reaches it (Up) or both, to depth 1, 2 or all, optionally only through some arrow kinds; everything else dims. Two nodes selected → Trace path between shows every path from one to the other. The bar has Select them, Copy list and Export trace; Claude can answer "what depends on X" with the new `trace` tool
- Labels at both arrow ends: an arrow can carry small labels beside its start and end (ports like eth0 / Gi0/24, cardinality like 1..*) besides its middle label; they follow the arrow when shapes move, export everywhere and survive draw.io export and import. Set them in the Properties section (Start / Middle / End label) with an arrow selected, double-click one to edit it, or from CSV columns from_port / to_port; Claude sets them with startLabel / endLabel
- Fix: copying an icon captioned with its service name no longer counts the name up (EC2 → EC3); the copy keeps "EC2"

## 0.3

- Diagram as code (⌥⌘E): edit a diagram as YAML or a Mermaid flowchart beside the canvas; typing updates the drawing and keeps what you moved in place, canvas edits show in the code. Import also reads D2 and Structurizr DSL
- Infrastructure import (Import… → Infrastructure): docker-compose, Docker, Portainer, Kubernetes, Terraform and Proxmox become a diagram with zones, icons and properties; Refresh imported infrastructure updates it and keeps your layout
- Live data (Diagram → Data sources…): link a CSV / JSON file or URL; rows fill the matching shapes' properties and update when the file changes
- Conditional formatting (Diagram menu): rules restyle shapes and add badges from their properties, live
- Data badges: status dots, value pills, progress bars and glyphs on shapes, from their properties
- Label placeholders: %ip%, %status% (any property) in a label show the value and follow it
- Drawing scale (e.g. 100 px = 1 m) and dimension lines that show their real length; the rulers and "Measure selected lines" use it too
- Page view, rulers and guide lines (View menu, Grid panel): see the PDF sheets behind the drawing, measure with rulers, and drag guide lines out of them (saved with the drawing, never exported)
- Minimap (⇧⌥⌘O, View menu): the whole drawing in a small window; drag the view rectangle to pan, click to jump, wheel to zoom
- Replace with… (right-click, or hold ⌥ while dropping a stencil onto a shape): turn shapes and icons into another shape or icon, keeping labels, properties and arrows
- Named versions (⇧⌥⌘S): name the drawing as it is now; named and starred versions are never deleted. Version history gets a scrubber with Play, "Show changes", Compare with (added green, changed amber, removed red, listed) and Restore for a single element
- Select by type (command palette "Select…", Edit → Select): all shapes, arrows, lines, text, icons, zones, pinned elements, everything in a zone, or the same color
- Same width / height / size: a row in the Align section, the command palette and Edit → Make Same Size; the largest shape is the reference
- Edit style… (right-click): one element's style as JSON, for exact values
- Spellcheck while typing text and labels, with suggestions on right-click (Preferences → Check spelling)
- Layout (a Layout section in the left panel when two or more shapes or a zone are selected, main menu → Layout, Diagram → Layout in the menu bar, command palette "Layout: …"): Flow down, Flow right, Tree down, Tree right, Radial, Circle, Organic, Org chart and Grid, for the selection or the whole drawing, one undo step. Circle and Org chart are new layouts, also for Claude (`auto_layout` / `build_diagram` algorithm `circle`, `orgchart`)
- Pin in place (⇧⌥⌘P, right-click → Pin in place, Diagram menu, command palette): pinned shapes, icons, groups and zones stay exactly where they are when you Tidy, Re-layout or snap to grid, and when Claude lays out, tidies, aligns, distributes or rebuilds a diagram. The rest is arranged around them: a row lines up on a pinned shape, a new layout keeps clear of it. A pinned zone keeps its contents in place. Unlike Excalidraw's lock you can still select and drag a pinned element; a small pin mark shows on selected ones and the Properties section says "Pinned"

## 0.2.2

draw.io shape libraries:

- The Icon packs dialog now also offers draw.io's shape libraries (about 11,600 shapes in 47 libraries): Cisco, Cisco 19, Cisco SAFE, Network, Rack, AWS (current, 2017-2018, classic, 3D), Azure, Google Cloud, Kubernetes, Microsoft, Office, IBM, Alibaba, Cloudflare, Citrix, Veeam, VMware, Electrical, Process Engineering (P&ID), Signs, Mockups and more. Each installs as a "draw.io …" collection in the Stencils panel, grouped as in draw.io
- Show only icon packs or only draw.io libraries, and tick every listed pack at once
- Opening a .drawio file now draws its Cisco, AWS, Rack… shapes instead of plain boxes (draw.io's stencil library is downloaded once, or reused from a pack install)

- Install without admin rights: when you can't add apps to /Applications, the Set up window offers "Just for me" and moves mydraw to your own Applications folder (~/Applications), no password needed. Updates work from there too
- The Set up window lets you choose All users (/Applications) or Just for me, and warns when another copy of mydraw is in the other folder
- One-line installer: `curl -fsSL https://raw.githubusercontent.com/e280l132/mydraw/main/install.sh | bash` downloads the latest release, checks its checksum and installs it to /Applications or ~/Applications without the macOS "can't verify" block (mydraw has no Apple signature). The disk image window now explains Privacy & Security → Open Anyway instead of right-click → Open, which current macOS no longer allows
- Updates clear every macOS download flag from the new version, so an update can never be blocked
- Works behind a proxy: update checks and downloads, icon packs, draw.io libraries and the Google Fonts catalog use the Mac's proxy settings (System Settings → Network, including automatic proxy configuration), and Ask Claude passes them on to Claude Code. Network errors now say what went wrong (proxy not answering, certificate not trusted, offline). Proxies that ask for a password are not supported yet

## 0.2.1

Quick connect (the "+" handles around a shape):

- Right-click a "+" for a menu: connect with an arrow (around shapes, elbow, straight, curved) or a plain straight or curved line, dashed or with arrowheads at both ends, or add a copy, a shape or an icon
- Connected copies use the same link style, so they can be joined by lines too; the style bar at the bottom of the screen changes it while drawing a link
- Drag a "+" to drop a connected copy where you let go, or onto another shape to connect to it; a tip shows the link style in use (can be turned off in Preferences → Quick connect shortcuts…)
- Hovering a "+" shows where the copy will go
- Shift-click a "+": basic shapes (rectangle, rounded, ellipse, diamond, database, cloud, document, hexagon) besides the stencils; a new shape opens its label for typing
- Copies count their labels up: web-1 → web-2, Server → Server 2
- With several shapes selected, the "+" handles act on all of them (one undo step)
- ⌥⌘+arrow adds a connected copy on that side (⇧⌥⌘+arrow: a plain copy); Tab / ⇧Tab move between connected shapes
- Option to open the new shape's label for typing after every add

## 0.2

- Ask Claude (⌥⌘J): type a change and Claude Code makes it in the drawing while you watch, one undo step per action, with Cancel
- Tidy with Claude: Claude tidies the drawing or the selection by meaning (entry points first, peers in rows, clean arrows)
- Ask Claude button in the tab bar; the box drops down under it
- Polish with Claude: restyles a drawing (colour by role, fills, outlines, soft shadows, arrow kinds, legend) without moving anything
- Diagrams Claude builds are coloured by role with soft shadows by default (new "polished" look; "professional" is the plain one)
- Claude model (Sonnet, Opus, Haiku) in Preferences
- Ask Claude follow-ups: keep talking about the same drawing, or "Outline first" to see the plan before Claude builds it
- Diagrams Claude builds can use grids (rows × availability zones), numbered steps along the arrows and several views of one diagram
- Style brush (⌥⌘C, or right-click → Copy look): paint one shape's fill, stroke, shadow or text style onto others
- Hatch and cross-hatch fills: the stroke width now changes only the outline; the hatch line width and spacing have their own sliders in the Fill popover

## 0.1

First installable version: one macOS app (Apple Silicon) with everything inside.

- Excalidraw editor with tabs, autosave, crash recovery, version history and a Clean (professional) or Sketch look
- Stencil library shared by every drawing, icon packs (AWS, Azure, Google Cloud, Kubernetes, network, logos, self-hosted apps), recoloring and hand-drawn icons
- Colors, themes, style presets, shadows, gradients, more fills and dash styles, text outlines, 21 extra fonts plus font downloads
- Diagrams from text (Mermaid, CSV, YAML), automatic layout, Tidy and Re-layout, zones, legends, lint with fixes
- Export to PNG, JPG, WebP, SVG, PDF, PowerPoint, draw.io, HTML, Mermaid, CSV and Markdown; draw.io import
- Claude Code control through the built-in MCP server (`mydraw mcp`)
- `mydraw` command for exports and conversions without opening the app
- "Set up mydraw" window on first launch: move to Applications, install the `mydraw` command, connect Claude Code (one click each)
- Version number in the menu and Help; updates offered in the app when a new version is released
