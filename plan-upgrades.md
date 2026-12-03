# mydraw upgrades: draw.io + Lucidchart gap round

## Context
Reviews of draw.io (2026-11-27) and Lucidchart (2026-11-28) against mydraw found these useful features missing. mydraw already covers most of both (stencils incl. 47 draw.io packs, .drawio read/write, ELK layout, zones, pages, properties/inventory, imports, PDF/PPTX/SVG/HTML export, format painter, find & replace, history, presentation, grid, routing around shapes, effects, fonts, lint, MCP + Ask Claude).
This file merges both lists, plus ideas from other tools (Figma, Visio, OmniGraffle, Eraser.io, D2, Structurizr, IcePanel, Ilograph, tldraw, Miro), into one build order. Each item says where it came from (`draw.io #n`, `Lucid #n`) and what it needs first. Related features are combined into one item where they share code.
A general / cloud-network gap pass (2026-11-28) added pin elements (now part of 1), the table element (20) and path tracing (28). Items are numbered in build order.

## Progress
| Item | Status | Notes |
|---|---|---|
| 1a Pin elements | ✅ done 2026-11-29 | docs/notes/pin-layout.md "Pin elements"; smoke "Pin in place" |
| 1b Layout commands | ✅ done 2026-11-29 | menus, palette, and a Layout section in the style panel; docs/notes/pin-layout.md "Layout commands (item 1b)"; smoke "Layout commands" |
| 2 Arrange & select polish | ✅ done 2026-11-29 | select by type, same size (Align section row), Edit style…, spellcheck; docs/notes/pin-layout.md "Arrange & select polish (item 2)" |
| 3 Named versions + compare | ✅ done 2026-11-29 | names/stars in index.json, compare + restore element, scrubber; MCP save_version / list_versions / compare_versions |
| 4 Replace shape | ✅ done 2026-11-29 | picker (right-click, palette), ⌥-drop of a stencil, MCP replace_shape |
| 5 Minimap | ✅ done 2026-11-29 | floating window, ⇧⌥⌘O |
| 6 Canvas guides | ✅ done 2026-11-29 | page view in the canvas hook, rulers, guide lines in the drawing meta |
| 7 Drawing scale + dimension lines | ✅ done 2026-11-29 | scale in the drawing meta, dimension lines, Measure, ruler units; MCP set_scale |
| **Section A** | ✅ **complete** | items 1-7 |
| 8 Element pipeline hook | ✅ done 2026-11-29 | docs/notes/canvas.md "Element pipeline"; stages skip / opacity / wrap / after, hit filter patches, exports filtered; smoke "Element pipeline" |
| 9 Label placeholders | ✅ done 2026-11-29 | docs/notes/data.md "Data-driven diagrams"; smoke "Label placeholders" |
| 10 Conditional formatting | ✅ done 2026-11-29 | rules in the file's "mydrawData" key; look presets in the rule editor; smoke "Conditional formatting + data badges" |
| 11 Data badges | ✅ done 2026-11-29 | pipeline `after` stage; icon badges from stencils (glyph fallback); position picker in Properties |
| 12 Live data linking | ✅ done 2026-11-29 | files watched, URLs polled, ⚠ on the tab when a source fails, source column in the inventory, matched shapes listed in the dialog; smoke "Live data" |
| 13 Infrastructure import | ✅ done 2026-11-29 | compose, Docker, Portainer, Kubernetes, Terraform, Proxmox; re-import keeps positions; live status as a data source, preview counts before importing; new nodes placed in their zone by the layout (not a separate placement rule); smoke "Infrastructure import" |
| 14 Diagram-as-code pane | ✅ done 2026-11-29 | YAML / Mermaid pane in CodeMirror 6, D2 + Structurizr import; smoke "Diagram as code" |
| **Section B** | ✅ **complete** | items 8-14 |
| 15 Show what Claude is changing | ✅ done 2026-11-30 | version diff per command → activity bus → flash overlay; Ask steps clickable; user imports/templates/code pane stay quiet; docs/notes/ask-claude.md "Show what Claude is changing"; smoke in the Ask Claude step. Follow-up: added/changed/deleted colours, arrow traces, area outline, tab dot + replay, Follow waits for pauses and the user, user edits not credited, step matching by tool→method, Ask box Follow switch + palette, earlier turns keep step links |
| 16 Explain / document this diagram | ✅ done 2026-11-30 | export format `doc` (.md + .svg; template, no Claude) in the dialog, MCP and CLI; Ask mode `document` (read-only: read tools only, MCP server started with MYDRAW_READ_ONLY refuses the rest and lint fixes), Save document… beside the drawing; MCP prompt document_diagram; docs/notes/ask-claude.md "Document this diagram"; smoke "Document this diagram" |
| 17 Image to diagram | ✅ done 2026-12-03 | the claude CLI takes an image content block (`--input-format=stream-json`, checked with 2.1.335), so no inputs/ folder or Read tool; shared/imageInput.ts (AskImage, normalize, fit 1568 px, stream-json message), Ask mode `image` + IMAGE_RECIPE (read, search_stencils, one build_diagram beside the picture, screenshot + compare, fix by replace); web/src/imageToDiagram.ts (rasterise / scale, insert picture); Ask box paste / drop + Rebuild as diagram (a picture can go with an Ask too), right-click a picture → Rebuild as diagram, Import → From image, Claude menu + palette; MCP get_image + image_to_diagram prompt; docs/notes/ask-claude.md "Image to diagram"; smoke "Image to diagram (item 17)". Shortcut ⇧⌥⌘I added 2026-12-03. Left out: the picture is not cropped to a selection |
| 18 Sketch cleanup | ✅ done 2026-12-03 | shared/shapeRecognize.ts (resample, closedness incl. overshoot, Douglas-Peucker corners, rectangle / diamond / ellipse / triangle / line fits with confidence, one-stroke hook arrows and shaft + head-stroke arrows, strokes joined end to end, handwriting clusters, `planSketch` binds ends to new or existing shapes); synthetic stroke fixtures in tests/fixtures/strokes/; web/src/sketchCleanup.ts (buildElements, drawing style kept, one undo step); right-click / Arrange menu / palette Clean up sketch; Preferences "Recognise shapes while drawing" (own undo step after the stroke); MCP clean_up_sketch; docs/notes/sketch.md; smoke "Sketch cleanup (item 18)". Follow-up (same day): real mouse-drawn shapes failed (an oval scored 0.43, a box 0.18): the kind now comes from sharp corners + area fill after trimming the overshoot, with the user's two strokes as fixtures (0.90 each). Left out: handwriting → labels through item 17's image path (a Claude run per cleanup is slow and costs usage; handwriting stays freehand, reported as `text`); rotated strokes read unrotated; curved arrows with a separate head stroke stay freehand. Added 2026-12-03: smooth open strokes become rounded curves (Clean up only), shortcut ⇧⌥⌘K |
| 28 Path tracing | ✅ done 2026-11-30 | shared/trace.ts, pipeline `opacity` stage "trace" (only while a trace is shown), HUD, right-click / ⇧⌥⌘T / palette, MCP trace + clear_trace (read-only), export `trace`; docs/notes/tracing.md "Path tracing"; smoke "Path tracing". Save as flow waits for 29 |
| 25 Labels at both arrow ends | ✅ done 2026-11-30 | shared/endLabels.ts, free texts with mydrawEndLabelOf kept beside their arrow (commit fixer + followBadges); Properties Start / Middle / End fields (no double-click catching: a double-click on an end label edits it); MCP startLabel / endLabel, build_diagram fromLabel / toLabel, CSV from_port / to_port, draw.io edge labels at x = -1 / 1; docs/notes/arrows.md "Labels at arrow ends"; smoke "Arrow end labels" |
| 26 Line jumps at crossings | ✅ done 2026-11-30 | shared/lineJumps.ts; drawn by a pipeline wrap stage (clip / SVG mask + arcs), no Excalidraw patch and no cache invalidation; panel row `.md-jump` + new-arrow default, palette; MCP `jump` (add/connect/update/build_diagram edge + diagram-wide), design guide; draw.io jumpStyle / jumpSize; docs/notes/arrows.md "Line jumps"; smoke "Line jumps". Follow-up: "every crossing" drawing setting (meta `jumps`, automatic stamps, MCP set_jumps) |
| 27 Flow animation + SVG slides | ✅ done 2026-12-01 | shared/flow.ts with eight styles (dashes, reverse, both, packets, pulse, comet, breathe, draw) and a style dropdown; overlay canvas + pipeline `opacity` 0 for the static copy (not `skip`: it would hide the arrow from selection and exports); `md-flow` class + @keyframes in SVG / HTML; presentation slides are inline SVG; MCP `flow` (arrows, edges, kinds); draw.io `flowAnimation`; docs/notes/arrows.md "Flow animation"; smoke "Flow animation" |
| 29 Flows / story playback | ✅ done 2026-12-02 | shared/flows.ts (stepView, flowSequence, flowFromTrace, flowFromStepBadges), flows in "mydrawData"; playback stage `flowplay` + FlowPlayer caption bar / outlines, sub-flows (Enter / ↑); FlowsPanel; Save trace as flow; presentation of a flow + HTML step player (shared/htmlRuntime.ts); MCP list_flows / set_flow / play_flow, build_diagram `flows` + numbered steps; docs/notes/flows.md; smoke "Flows (item 29)" |
| 19 Components | ✅ done 2026-12-02 | shared/components.ts (+ shared/cloneElements.ts), definitions in "mydrawData" `components`; Edit component mode (double-click, pipeline stage `component-edit`, Done / Cancel bar), right-click Component submenu, Stencils panel This drawing tab, Properties line; MCP create_component / place_component / update_component / list_components, build_diagram `component`, get_scene instanceOf; docs/notes/components.md; smoke "Components (item 19)" |
| 20 Table element | ✅ done 2026-12-02 | shared/table.ts (model, layout, ops, TSV/CSV in, Markdown/CSV out); container + cell rectangles + bound texts grouped, model in `customData.mydrawTable`; syncTables reads typed cells back (EVENTUALLY); double-click types, Tab / Enter / arrows between cells, border drag, TSV/CSV paste, right-click Table submenu, quick connect picker, Inventory "Insert as table"; MCP add_table / update_table, build_diagram `tables`, get_scene `type: "table"`; Markdown / CSV exports, draw.io both ways; lint / quality one node; docs/notes/tables.md; smoke "Tables (item 20)" |
| 21 Master page | ✅ done 2026-12-02 | shared/master.ts (spec on the component: anchor corner + offset, enabled, fields title/author), copies `mydrawMasterOf` = frame, `mydrawNoMaster` opt-out; masterSync in App onChange; fields via renderFields ({title} {page} {pages} {date} {file} {version} {author}); Master page dialog with 3 starter blocks; Edit master rebuilds every copy in one step; exports `master: false`, frameless drawings at export time; MCP set_master / remove_master; docs/notes/master.md; smoke "Master page (item 21)". Left out: revision table in the starter blocks |
| 22 Layers and tags | ✅ done 2026-12-02 | shared/layers.ts (meta `layers`, `mydrawLayer`, `mydrawTags`, hiddenIds / lockedIds / exportHidden); layerOps stage "layers" (skip + noHit), active layer stamps new shapes; LayersPanel (⇧⌥⌘L) + right-click Move to layer ›; style panel z-order section renamed Arrange (patchArrangeLabel); tag chips in Properties + tag filter; select where layer / tag; exports `layers` (dialog, MCP, CLI `--layers`); draw.io layers both ways; master copies in a Master layer; MCP list_layers / set_layer + layer / tags on add / update / build_diagram; docs/notes/layers.md; smoke "Layers and tags (item 22)". Not undoable (documented) |
| 23 Collapsible zones | ✅ done 2026-12-02 | shared/zoneFold.ts (mydrawFolded {w, h, title}, mydrawFoldBinding per zone, foldPlan / unfoldPlan / foldHidden / unfoldAll / refoldAll); zoneFoldOps stage "zoneFold" (skip + chevron), chevron click in App capture pointerdown; Zone section / context menu / menus / palette Fold / unfold + Unfold all; membership sync skips hidden + folded; lint skips hidden; auto_layout / tidy via withFoldsOpen; MCP fold_zone, build_diagram zone folded, get_scene folded / hidden; docs/notes/zones.md; smoke "Collapsible zones (item 23)" |
| 24 Swimlanes | ✅ done 2026-12-03 | shared/swimlanes.ts (geometry is the truth: lane order / sizes read from the lane zones, `reconcilePool` re-tiles after a lane resize / drag / fold / delete, lanes grow to fit); pool = zone `mydrawPool {orientation}`, lanes = zones kind lane `mydrawLaneOf`; syncSwimlanes in App onChange (EVENTUALLY); Diagram → Swimlanes, ⇧⌥⌘W, palette 2-6 rows / columns, right-click Lane › (add / move / rename / delete); MCP create_swimlanes / update_swimlanes, build_diagram lanes + node lane, add_elements zone, get_scene pool / laneOf; draw.io pools both ways; docs/notes/zones.md "Swimlanes"; smoke "Swimlanes (item 24)". Left out: rotated lane headers in a left strip (titles sit top-left of each lane), quick connect shape picker entry; MCP VERSION follows package.json (bumped at release, as for items 19-23) |
| 30 Sequence view from a flow | ✅ done 2026-12-03 | shared/sequence.ts (flowToSequence: one message per step, direction from the step's arrow, one node = from the last participant, none = a note, replies dashed, sub-flows as nested groups; activationsOf; sequenceLayout with label-driven column widths); web/src/sequenceOps.ts draws a frame `mydrawSequenceOf` beside the drawing (icon / shape heads, dashed lifelines, activation bars, message arrows + labels), redrawn in place when the flow changes (FLOWS_EVENT, signature check); Flows panel Sequence, Diagram → Flows, palette; MCP sequence_from_flow, get_scene sequenceOf; docs/notes/flows.md "Sequence view"; smoke "Sequence view (item 30)". Left out: Mermaid sequenceDiagram import through this renderer; no shortcut; a participant renamed in the drawing redraws only when the flow changes or the command runs again |
| 31 Drafts / future state | ✅ done 2026-12-03 | shared/drafts.ts (delta {added, changed, removed} + base fingerprints in "mydrawData" `drafts`; draftFromScenes keeps first base fingerprints, draftConflicts edited / deleted, applyDraft + repairBindings); draft tab per draft (Tab.draft, own undo, stored 600 ms after edits and on leave / close; never dirty itself, the drawing is); DraftBar Current / Draft / Diff (overlay: added green, changed amber, removed red ghost), Apply = one undo step + named version "Draft: …" (conflicts picked in the bar / dialog), Discard; Drafts dialog (⇧⌥⌘D, File menu, palette); Ask box Propose as draft (PROPOSE AS DRAFT prompt line, apply / discard disallowed); MCP create_draft / diff_draft / apply_draft / discard_draft, get_scene draft / drafts, list_drawings draftOf; docs/notes/drafts.md; smoke "Drafts (item 31)" + Ask box part. Added 2026-12-03: rules, flows, layers, components and data sources edited in a draft tab travel with the draft and merge by id on Apply. Left out: Current = switch to the drawing's tab |
| 32 Click actions (hotspots) | ✅ done 2026-12-03 | shared/actions.ts (`mydrawAction` {kind page / layer / rules / flow / link, target, mode toggle / show / hide}, parseAction "kind:target[:mode]", draw.io links); Properties On click row; ⌘-click runs it in the editor; export stage `actions` (switched layers in `<g data-layer>`, rule-set variants in `<g data-rule>`, transparent `rect.md-hot` per action), HTML runtime (toggle layer / rules, go to page = zoom to the frame, play flow, open link) and presentation hot spots (own layer / rule state, jump to the frame's slide, play flow); palette / menu Click action…, Run click action, Remove click action; MCP `action` on add_elements / update_elements (names → ids), get_scene `action`; draw.io `data:page/id` / `data:action/json` links + `mydrawAction` attribute round trip; docs/notes/actions.md; smoke "Click actions (item 32)". Added 2026-12-03: rule badges switch with rule-set actions (HTML + presentation). Left out: links to other drawings open `<name>.html` in the HTML file; no shortcut; hot spots ignore rotation |
| **Sections C-F** | ✅ **complete** | items 15-32; every item of this plan is built (shipping in 0.7) |

Sections A and B shipped in 0.3. Sections C-F are in the open `## 0.7` section of CHANGELOG.md (some already shipped in 0.6).

## Rules for every item (from CLAUDE.md)
- Pure logic in `shared/` with a vitest file in `tests/`; renderer glue in `web/src/`.
- Every scene change is one undo step (`commitElements` / executor `commit()`); previews use `CaptureUpdateAction.NEVER`.
- Anything that patches Excalidraw goes through `scripts/excalidrawPatch.mjs` (same Vite plugin as `patchShadow` / `patchDash`) and gets a row in `EXCALIDRAW-UPGRADE.md`.
- New per-drawing state goes in the drawing meta (`shared/drawingMeta.ts`, `"mydraw"` key; absent = old behaviour, so old files stay valid). Per-element state in `customData.mydraw*`.
- MCP exposure: zod schema + description in `mcp/src/index.ts`, handler `case` in `web/src/agent/executor.ts` (or `app/src/agent.ts`), mention in MCP `instructions` if a new capability, bump `VERSION`; `get_scene` shows the new state.
- Shortcuts only in `shared/shortcuts.ts`; Help text (`helpSections()`) and README kept in step; palette entries in `web/src/paletteItems.ts`; menu in `AppMenu.tsx` + `app/src/menu.ts`.
- Smoke step in `scripts/smoke.mjs` per item; notes section per item in `docs/notes/` (plus an index row in CLAUDE.md for a new file); CHANGELOG entry.
- Checks before each commit: `npm run typecheck && npm test && npm run smoke`. One commit per item (or per sub-item when large).

## Build order

| # | Item | Source | Needs |
|---|---|---|---|
| **A. Quick wins** ||||
| 1 ✅ | Layout commands + pin elements | draw.io #4, own | — (13, 14 honour pins when they land) |
| 2 ✅ | Arrange & select polish (select by type, same size, edit style, spellcheck) | draw.io #16, own | — |
| 3 ✅ | Named versions + compare + history scrubber | Lucid #11, own | — |
| 4 ✅ | Replace shape, keep connections | Visio, Lucidchart | — |
| 5 ✅ | Minimap | draw.io #5 | — |
| 6 ✅ | Canvas guides: page view, rulers, guide lines | draw.io #10, #16 | — |
| 7 ✅ | Drawing scale + dimension lines | Lucid #10 | 6 (rulers show real units) |
| **B. Data-driven diagrams** ||||
| 8 ✅ | Element pipeline hook (foundation) | — | — |
| 9 ✅ | Label placeholders | draw.io #3 | — |
| 10 ✅ | Conditional formatting | Lucid #1 | — |
| 11 ✅ | Data badges | Lucid #2 | 8, 10 (rules can add badges) |
| 12 ✅ | Live data linking | Lucid #3 | 9-11 make it useful |
| 13 ✅ | Infrastructure import | Lucid #4 | 1 (pins), 12 (live status) |
| 14 ✅ | Diagram-as-code pane | Eraser.io, D2, Structurizr | stored spec (exists), 1 (pins), 13 (rebuild keeping positions) |
| **C. Claude features** ||||
| 15 ✅ | Show what Claude is changing | tldraw agent | — |
| 16 ✅ | Explain / document this diagram | Eraser | — (29 flows enrich it) |
| 17 ✅ | Image to diagram | Miro, Eraser | Ask image input |
| 18 ✅ | Sketch cleanup / shape recognition | tldraw, Miro | 17 for handwriting (optional) |
| **D. Reuse and structure** ||||
| 19 ✅ | Components (linked instances) | Figma, Visio masters | — |
| 20 ✅ | Table element | draw.io, Lucidchart, Visio | — (9 for placeholders in cells, 12 to fill from data) |
| 21 ✅ | Master page (title block on every page) | OmniGraffle, Visio backgrounds | 9, 19 (20 for a revision table, 22 optional) |
| 22 ✅ | Layers and tags | draw.io #1 | 8 |
| 23 ✅ | Collapsible zones | draw.io #8 | 8 |
| 24 ✅ | Swimlanes | Lucid #5 | zones (23 for folding lanes) |
| **E. Arrows and motion** ||||
| 25 ✅ | Labels at both arrow ends | Visio | — |
| 26 ✅ | Line jumps at crossings | draw.io #2 | — |
| 27 ✅ | Flow animation + SVG presentation slides | draw.io #9 | 8 |
| **F. Stories, change planning and interaction** ||||
| 28 ✅ | Path tracing (upstream / downstream / between two nodes) | IcePanel, Ilograph, own | 8 (adds the `opacity` stage) |
| 29 ✅ | Flows / story playback | IcePanel | 8, 27, 28 (dimming stage; trace → flow) |
| 30 ✅ | Sequence view from a flow | Ilograph | 29 |
| 31 ✅ | Drafts / future state | IcePanel | 3 |
| 32 ✅ | Click actions (hotspots) | Lucid #6 | 10, 22, 27, 29 |

Why this order: A ships visible value fast and mostly avoids Excalidraw internals; pin (1) lands with the layout commands so every mover (layout, tidy, align, snap, and later 13 and 14) honours pins from the start. B suits the homelab most (live status diagrams) and builds the one shared render foundation (8); 14 ends B because it shares the rebuild-by-spec code with 13. C makes Claude more useful and visible; it only needs the existing Ask Claude box. D starts with components, which the master page is built from, and the table, which gives the title block its revision table; layers, folding and lanes reuse the foundation (8), as do E's animation and F's dimming. F opens with path tracing, which adds the pipeline's `opacity` stage that flows (29) reuse (a trace can be saved as a flow); flows need SVG slides (27); click actions need layers, rules and flows, so they come last. Drafts (31) only needs compare (3) and can move earlier if wanted.

---

# A. Quick wins

## 1. Layout commands + pin elements  (draw.io #4, own)  ✅ done 2026-11-29
Two halves of one idea: the user picks the layout, and says what it may not move. Ship pin first (small, touches the existing movers), then the commands, so they honour pins from the start.

### 1a. Pin elements  ✅ done 2026-11-29 (details in docs/notes/pin-layout.md "Pin elements")
Built as planned, with these choices: a zone that holds something pinned stays put (in auto_layout its other contents keep their places too; Tidy still tidies inside it); align/distribute refuse instead of guessing when a pinned unit would have to move; the in-app Align buttons are Excalidraw's own and ignore pins; the pin mark shows only on selected units (an always-on mark waits for item 8); shortcut ⇧⌥⌘P.
**What**: pin a shape, icon node, group or zone so automation never moves or resizes it: auto_layout / Re-layout, Tidy, Layout commands (1b), align / distribute (a pinned unit becomes the reference that stays put), snap to grid, infrastructure re-import (13) and code-pane rebuilds (14). Different from Excalidraw's lock: a pinned element stays selectable and the user can still drag it by hand. Typical use: a fixed internet / on-prem block at the top-left, a legend corner, a hand-placed core router.
**Model** (`shared/pin.ts`, pure, tests): `customData.mydrawPinned = true` on the unit's main element (`pickPrimary`); `isPinned(unit)`, `pinnedBoxes(units)`; a pinned zone pins its contents too (they move only with the zone, i.e. by hand).
**Layout**: `autoLayout` (`web/src/agent/diagram.ts`) lays out the unpinned units only, then places the result so pinned units keep their exact boxes: translate the layout to keep its centre near where those units were, treat pinned boxes as obstacles (push overlapping layout rows/columns out, like `makeRoom`), arrows to pinned units routed after placement (`routeAround`). `tidyLayout` (`shared/tidy.ts`): pinned units never move; a near-row/column containing one lines up on the pinned unit's line instead of the median; overlap pushes move the other unit. `alignMoves` / `distributeMoves` (`shared/arrange.ts`): a pinned unit is the `to` reference; two pinned units = refuse with a message. `snapToGrid` skips them. Rebuild (`commitReplace`): a pinned node's old box wins over the new layout's; `storableSpec` writes node `pinned: true` (no coordinates: they come from the scene on rebuild).
**UI**: context menu Pin / Unpin, palette "Pin / unpin selection", a shortcut if a free one exists (check `shared/shortcuts.ts`). A small pin glyph on selected pinned units (overlay like `.md-qc-outline`; once 8 exists an `after` stage can draw it always, toggled in View). Properties section shows "Pinned". Select by type (2) gains "pinned". Commands that skipped pinned units say so in their toast ("3 pinned elements kept in place").
**MCP**: `pin {ids, pinned}`; `pinned` on add_elements / update_elements / build_diagram nodes and zones; get_scene shows `pinned`; `auto_layout` / `tidy` results list `kept` ids; MCP instructions: pin what the user placed by hand before re-laying out.
**Undo**: pin is customData (not in Excalidraw's undo), like properties. Documented.
**Smoke**: pin one of 5 nodes, Re-layout → its x/y unchanged, others moved; align left with the pinned one → others line up to it; tidy keeps it.

### 1b. Layout commands in the UI  ✅ done 2026-11-29 (details in docs/notes/pin-layout.md "Layout commands (item 1b)")
Built as planned. Circle is our own placement (ELK's radial needs a root); Org chart is mrtree + compaction and switches arrows to elbow. The in-app menu gets its own Layout section next to Diagram (Excalidraw's menu has no submenus); the menu bar has a real submenu. Added after trying it:
- **Style panel section** (`web/src/LayoutSection.tsx`): shown only with 2+ units or a zone selected, just above Align; row Flow right / Flow down / Grid + sliders button (all nine, Tidy, Re-layout).
- **Unconnected boxes follow the flow** (`LayoutInput.chainIsolated`, Layout commands only): ELK put arrow-less boxes in one layer, which runs across the flow, so Flow right gave a column and Flow down a row. They are now chained in reading order. build_diagram and Re-layout are unchanged.
**What**: Diagram menu → Layout section (pinned units stay put, 1a) and palette: Flow down, Flow right, Tree down, Tree right, Radial, Circle, Organic (force), Org chart, Grid. Selection or whole drawing; one undo step.
**Build**: `web/src/tidyLayout.ts` gains `layoutAs(api, kind)` → `autoLayout(scene, st, {ids, algorithm, direction})` (`web/src/agent/diagram.ts`, algorithms in `shared/layout.ts` `LayoutAlgorithm` = layered|tree|radial|force|grid). Add `circle` to `LayoutAlgorithm` / `ELK_ALGORITHM` (ELK radial with no root, or own pure circle placement in `shared/layout.ts` if ELK's is poor) and `orgchart` (mrtree down + compaction). No `onlyIfBetter`: the user asked for that shape. Zones/legend handling as in `autoLayout`.
**UI**: `MenuCommand` `layoutAs` with kind, in-app menu section "Layout" under Diagram, a real submenu in `app/src/menu.ts`, palette "Layout: tree down" etc.
**MCP**: `auto_layout {algorithm}` exists; add the new enum values and describe them (also in `ALGORITHMS`, `shared/diagram.ts`).
**Tests**: `tests/layout.test.ts` cases for circle/orgchart (no overlaps, root on top). Smoke: palette "Layout: radial" on 6 nodes moves them, one undo restores.

## 2. Arrange & select polish  (draw.io #16)  ✅ done 2026-11-29
Built as planned. Same size: largest (or pinned) is the reference, centres kept, icon nodes keep their size (scaling icons is a separate job). Select picks whole groups. Spellcheck is on by default; macOS uses the system dictionaries (languages setting applies elsewhere). Layer / tag selection waits for item 22.
- **Select by type**: palette + Edit menu: Select all shapes / arrows / text / icons / in zone / same color as selection (later: same layer / tag, item 22). `web/src/uiActions.ts` `selectWhere(pred)` (NEVER). MCP `select {where: {type, kind, color, zone}}`.
- **Make same size**: Same width / Same height / Same size as the first (or largest) selected unit. Pure `sameSizeMoves` in `shared/arrange.ts` (next to `alignMoves`), applied through `applyUpdates` (labels re-fit, arrows re-route), one undo step. Palette + a popover button in the Align section (`.md-arrange`, 4-button rule). MCP `match_size {ids, dimension, to?}`.
- **Edit style (raw)**: context menu "Edit style…" on one element: a dialog with its style fields as JSON (stroke, fill, widths, roughness, opacity, font, shadow, gradient, dash, outline; jump/flow once 26/27 land), validated with the same normalizers the agent uses, applied as one update. `web/src/EditStyleDialog.tsx`.
- **Spellcheck in labels**: Chromium spellcheck in Excalidraw's text editor: `webPreferences.spellcheck: true` + `session.setSpellCheckerLanguages`; make sure the editor textarea has `spellcheck="true"` (Excalidraw may set false: set it when the editor mounts, MutationObserver; EXCALIDRAW-UPGRADE row); main's `context-menu` event with `dictionarySuggestions` → native menu with suggestions + "Add to dictionary" (only for the text editor). Setting `Settings.spellcheck {enabled, languages}` in Preferences.
- Smoke: one step each (spellcheck: textarea `spellcheck` is true).

## 3. Named versions + compare  (Lucid #11)  ✅ done 2026-11-29
Built as planned, with: naming a version also keeps it (no separate pin needed); compare previews are composed images (the newer version + coloured boxes + red ghosts), not an overlay on a live canvas; "Restore this element" works when comparing a version with the current drawing.
**What**: name a history snapshot ("before VLAN change"), keep named ones from pruning, compare two versions: added (green), removed (red ghost), changed (amber outline), with a list to step through; restore one element from an old version.
**Model**: `shared/snapshots.ts` gains `name`, `pinned` (`snapshotsToPrune` skips pinned); `shared/sceneDiff.ts` (pure, tests): `diffScenes(a, b)` → added/removed/changed by id (changed = position, size, style, text, properties; ignore version/nonce noise).
**Main**: `app/src/snapshots.ts` keeps names in a sidecar `index.json` per history folder; IPC `snapshots:rename|pin`.
**UI**: `VersionHistoryDialog.tsx`: inline rename, pin star, "Save named version…" (palette / File menu, ⇧⌥⌘S), Compare mode (pick two; overlay drawn on a read-only preview), "Restore this element".
**MCP**: `save_version {name}`, `list_versions`, `compare_versions {a, b}` → diff summary (Claude can explain what changed).
**History scrubber**: a slider over all snapshots in the dialog: dragging shows each version (low-res thumbnails via `exportToBlob`, cached, neighbours prefetched), Play steps through them like a time-lapse, optional diff highlight against the previous version (`diffScenes`).
**Smoke**: save named version, change a shape, compare shows 1 changed; prune keeps pinned; scrubber moves through 3 versions.

## 4. Replace shape, keep connections  (Visio "Change shape", Lucidchart)  ✅ done 2026-11-29
Built as planned: the new unit always takes the old id (no rebind path needed). Icons come at their own size; shapes keep the old size when replacing a plain shape. Layers wait for item 22.
**What**: select one or more shapes / icon nodes → "Replace with…" (shape row like `QUICK_SHAPES` + stencil search). The new one takes the old one's place (centre), size (same box, or its natural size), label, properties, zone, group and layer; arrows stay attached and re-route; one undo step. Works shape → icon, icon → icon, icon → shape.
**Build**: `web/src/replaceShape.ts`: build the new unit (`loadStencil` / `makeIconNode` / `buildElements`), keep the bindable container's id when possible so `boundElements` and arrow bindings stay, else rebind via `bindTarget` + `reroute`; pure `shared/replaceShape.ts` `replacementBox(old, natural, mode)` with tests.
**UI**: context menu "Replace with…", palette, and dropping a stencil from the panel onto a shape with ⌥ held replaces it.
**MCP**: `replace_shape {ids, shape | stencil, keepSize?}`.
**Smoke**: shape with 2 arrows → replace with a stencil → arrows bound to the new node, label and properties kept, one undo restores.

## 5. Minimap  (draw.io #5)  ✅ done 2026-11-29
Built as planned, except the window is its own small draggable panel (default bottom-right) rather than a `useFloating` popover, which needs an anchor in the style panel.
**What**: floating window with a thumbnail of the whole drawing and a rectangle for the current view. Drag the rectangle to pan, click elsewhere to jump, wheel on it to zoom.
**Build**: `web/src/Minimap.tsx` (`useFloating(kind "minimap")`, open state `localStorage mydraw.minimap`, ⇧⌥⌘O / View menu check row / palette). Thumbnail via `exportToBlob` as in `web/src/pageThumbs.ts` (400 ms after edits stop, keyed by `hashElementsVersion` + theme, object URLs revoked), max 240 px wide; viewport rect from `appState.scrollX/scrollY/zoom/width/height` per rAF while open; pan = `updateScene({appState: {scrollX, scrollY}}, NEVER)`. Pure maths `shared/minimap.ts` (`sceneBox`, `viewRect`, `scrollFor`), tests. Follows the active tab; hidden elements excluded once item 8 exists.
**Smoke**: open, `.md-minimap-view` exists, drag it, `scrollX` changed.

## 6. Canvas guides: page view, rulers, guide lines  (draw.io #10 + #16 rulers)  ✅ done 2026-11-29
Built as planned. Guides are moved and deleted by their markers on the rulers (no canvas hit-testing needed); snapping to guides is still a follow-up. Guides are written as "x:120" strings in the meta block.
All three are painted by the static canvas hook (`web/src/canvasHook.ts` / `web/src/gridPaint.ts`, next to `paintGrid`), never exported, with the `GridOverlay.tsx` fallback.
- **Page view**: View → Page view shows the sheets a PDF export would use (A4 / Letter, portrait / landscape, actual size) as numbered outlined tiles behind the drawing. Setting `Settings.pageView {enabled, size, orientation}` (global, `mergeSettings`). Tiles from `planPdfPages` (`shared/pdfLayout.ts`, the `actualSize` path: reuse, don't duplicate) for the drawing bounds or each frame; `paintPages`. Export dialog PDF section gets "Show on canvas".
- **Rulers**: View → Rulers: top and left rulers (`web/src/Rulers.tsx`, DOM strips over the canvas edges), follow zoom/scroll, tick spacing thinned like `planGrid`, selection extent highlighted. Units = px, or the drawing scale (item 7). Setting `Settings.rulers`.
- **Guide lines**: drag from a ruler creates a guide (drawing meta `guides: [{axis, at}]`, so they stay with the drawing), drag back onto the ruler deletes it; painted by the hook. Snapping to guides: optional follow-up.
- UI: View menu check rows, palette "Page view (on / off)", "Rulers (on / off)", size/orientation in the Grid panel. Pure: page tiles + ruler ticks in `shared/canvasGuides.ts`, tests. Smoke: toggles on, `__mydrawTest.canvasStatus()` reports pages painted, ruler visible, guide created.

## 7. Drawing scale + dimension lines  (Lucid #10)  ✅ done 2026-11-29
Built as planned; the dimension `offset` is not used (the line itself is the dimension). Labels update once the pointer is released, not during the drag.
**What**: a drawing scale (e.g. 100 px = 1 m) and a dimension-line tool: a line with end ticks and its real length as the label, updating when moved; selected sizes shown in real units; rulers (item 6) switch to real units. For floor plans, Wi-Fi AP placement, cable runs.
**Model** (`shared/scale.ts`, pure, tests): drawing meta `scale: {pxPerUnit, unit: mm|cm|m|in|ft}`; `formatLength(px, scale)`; dimension = arrow with `customData.mydrawDimension = {offset}` and bar heads.
**Behaviour**: label re-computed in App's onChange when a dimension's points change (EVENTUALLY). Palette "Measure selected lines" (sum of polyline lengths = cable run).
**UI**: "Drawing scale…" dialog (Diagram menu / palette); palette "Dimension line" (starts Excalidraw's arrow tool with a flag, stamps the new arrow); size readout `.md-measure` near the panel foot.
**MCP**: `set_scale`, `add_elements {type: "dimension", from, to}`; get_scene shows lengths in units.
**Smoke**: scale 100 px = 1 m, 300 px dimension shows "3 m", drag end → "4 m".

---

# B. Data-driven diagrams

## 8. Element pipeline hook (foundation) ✅
**What**: one general per-element hook that later items plug into, instead of each patching Excalidraw on its own.
**Build**: extend the existing delegation (`renderElement` / `renderElementToSvg` → `globalThis.__mydrawShadowRender` / `__mydrawSvgShadow`, `patchShadow` in `scripts/excalidrawPatch.mjs`) into `web/src/elementPipeline.ts` with registered stages:
- `skip(el)`: element not drawn (hidden layers 22, folded zones 23, flow arrows drawn by their overlay 27).
- `after(el, ctx | svgGroup)`: draw decorations after the element (badges 11).
- Hit-test filter: hidden ids are not selectable. Patch Excalidraw's element-at-position / selection candidates to ask `globalThis.__mydrawHitFilter` (find the exact functions; EXCALIDRAW-UPGRADE row); fallback: App's onChange deselects hidden ids (NEVER). Our own hit tests (`elementAt`, QuickConnect, PropertyTip, style brush) use the same filter.
- `opacity(el)`: added by path tracing (28), reused by flows (29).
- `exportElements` (`web/src/exportImage.ts`) drops skipped elements; minimap and page thumbs follow.
Shadows keep working through the same entry point (one delegation, stages in order: shadow, element, after).
**Tests**: pure stage ordering / id-set logic in `shared/pipeline.ts`; smoke: a test stage that skips one id: not drawn, not selectable, absent from SVG export.

## 9. Label placeholders  (draw.io #3) ✅
**What**: a label may contain `%ip%`, `%hostname%`, `%vlan%` (any property key, aliases via `shared/properties.ts`). The canvas shows the values; editing the property (Properties, Inventory, `set_properties`, live data 11) updates the label. While being edited the raw template shows.
**Model** (`shared/placeholders.ts`, pure, tests): `renderTemplate(template, props)` (unknown keys stay `%key%`, `%%` = %), `hasPlaceholders`.
**Store**: `customData.mydrawTemplate` on the TEXT element; `text`/`originalText` hold the rendered value (exports, search, Mermaid/CSV and other apps see real text). Props from the container (bound label) or the icon node / group a free text belongs to.
**Sync** (`web/src/placeholderSync.ts`, App's onChange): a finished edit containing `%...%` stores the template and renders; a container's property change re-renders its templated labels through `relabel` (EVENTUALLY, joins the edit). Entering edit mode swaps the editor content to the template (capture-phase dblclick or before `editingTextElement` mounts; EXCALIDRAW-UPGRADE row). Text without `%` drops the template.
**UI**: Properties section hint "Used in label"; palette "Show IP under label".
**MCP**: `%key%` in any label; `get_scene` shows `labelTemplate`; `build_diagram labelTemplate` (e.g. `"{label}\n%ip%"`).
**draw.io**: writer `placeholders=1` with the template; reader keeps the template.
**Smoke**: node with `%ip%`, set_properties ip, label updates; edit shows template.

## 10. Conditional formatting  (Lucid #1) ✅
**What**: ordered rules on shape data change the look live: `status = down → fill red`, `cpu > 80 → outline orange`, `role = db → badge`. Rule sets can be switched on/off (a "status view").
**Model** (`shared/rules.ts`, pure, `tests/rules.test.ts`): drawing meta `rules: [{id, name, enabled, set?, when: [{key, op: = != > < >= <= contains empty notEmpty, value}], match: all|any, then: StyleSpec patch + badges?}]`. `evaluate(props, rules)` → style patch + badges. Keys via property aliases; numbers compared numerically.
**Apply**: never lose the user's own style: the base is kept in `customData.mydrawBaseStyle` the first time a rule changes an element; effective look = base + rule patch (through `stylePatch` / `styleElements`, `web/src/agent/styles.ts`). Re-evaluated in App's onChange when properties or rules change (`web/src/rulesSync.ts`, EVENTUALLY). Disabling a rule restores the base; hand-styling a rule-styled element updates its base.
**UI**: `web/src/RulesDialog.tsx` (Diagram menu "Conditional formatting…", palette): rule list, editor (property picker from `PROPERTY_FIELDS` + keys in the drawing, operator, value, style from presets/colours, badge), enable toggles, "matches 4 shapes".
**MCP**: `list_rules`, `set_rules {rules}`, `delete_rule {id}`; `get_scene` shows `ruleStyled`.
**Export / draw.io**: effective look (already in the elements).
**Smoke**: rule status=down → red; set_properties status down → red; disable → original fill.

## 11. Data badges  (Lucid #2) ✅
**What**: small indicators drawn on a shape from its data: status dot, text badge (`VLAN 10`), progress bar (0-100), corner icon (stencil). Corner / top / bottom; separate from the label; move, resize and hide with the shape.
**Model** (`shared/badges.ts`, pure, tests): `customData.mydrawBadges = [{kind: dot|text|progress|icon, key?, value?, colorMap?, position, icon?}]` on the shape/icon node, or from a rule (10). `badgeLayout(box, badges)` → boxes.
**Render**: an `after` stage of the pipeline (8): canvas, SVG and every export; no extra elements, so nothing to keep in place. Dot colours from `colorMap` (`up: green, down: red`) or a default status map. Icon badges load the stencil via `mdlib://`, cached.
**UI**: "Badges" in the Properties section (kind, property, position); palette "Show status dots from `status`" (all nodes with that property).
**MCP**: `badges` on `add_elements` / `update_elements` / `build_diagram` nodes and diagram-wide; `get_scene` shows them. Lint skips badges. draw.io: small child cells, or dropped with a warning.
**Smoke**: dot badge from status, SVG export contains it, value change recolours.

## 12. Live data linking  (Lucid #3) ✅
**What**: attach a CSV / JSON file (or http(s) URL, opt-in) to a drawing; rows match shapes by a key column (id, hostname, name or label); matched properties update when the source changes. With 9-11 the drawing becomes a live dashboard (a cron writes `status.csv`).
**Model** (`shared/dataLink.ts`, pure, tests): drawing meta `dataSources: [{id, name, path|url, format csv|json, key, columns?, refresh: watch|interval|manual}]`; `matchRows(rows, nodes, key)` → property patches + unmatched rows. Parsing via `shared/csv.ts` `parseCsv`; JSON = array of objects or `{rows}`.
**Main**: `app/src/dataSources.ts`: file watcher (like the library watcher in `app/src/library.ts`), interval fetch for URLs (http/https only, 2 MB cap, no redirects to file:), IPC `data:rows`; paths allowed only when the user picked them or via MCP; relative paths resolve from the drawing's folder (portable).
**Renderer**: `web/src/dataLinkSync.ts` applies patches through `applyProperties` (customData, not undoable, like properties); linked properties read-only in the Properties section ("from status.csv"); Inventory shows the source.
**UI**: Diagram menu "Data sources…" (add file/URL, key mapping, preview matches, unmatched list, Refresh now); tab-bar warning when a source fails.
**MCP**: `add_data_source`, `list_data_sources`, `refresh_data`, `remove_data_source`.
**Smoke**: link a temp CSV, change the file, properties update and a rule (10) recolours.

## 13. Infrastructure import  (Lucid #4) ✅
**What**: generate a diagram from real infrastructure: docker-compose files, Docker / Portainer API (containers, networks, ports, volumes), Kubernetes (`kubectl get -o json` or a kubeconfig context), Terraform state / `terraform show -json`, Proxmox API (nodes, VMs, LXCs, bridges, storage). Filters (namespace, label, only running, hide sidecars). Re-import updates the diagram and keeps hand edits.
**Model** (`shared/infraImport/*.ts`, pure, one file per source; `tests/infraImport.test.ts`, fixtures `tests/fixtures/infra/`): each parser → raw `DiagramSpec` (icons by type via `findStencil`, zones per host / network / namespace / VPC, edges: depends_on, network membership, service → pod, VM → bridge; properties: ip, ports, image, status) → `normalizeSpec`.
**Fetchers** (`app/src/infraSources.ts`, main): files via dialog; APIs (Portainer URL + token, Proxmox URL + token, kubectl via the login-shell PATH like `findClaude`); tokens in the OS keychain (`safeStorage`), never in the drawing; network only on an explicit Import / Refresh click; per-source opt-in for self-signed certificates.
**Rebuild**: stored spec + `build_diagram {replace}` (`commitReplace`); node ids = stable infra ids (container name, k8s uid, VMID), so moved/restyled nodes keep place and look; new nodes laid out near their zone; removed ones dimmed with a "removed" badge (11) until confirmed.
**Live status**: an imported source can also register as a data source (12) for status only (no re-layout).
**UI**: Import dialog (`web/src/ImportDialog.tsx`) tab "From infrastructure": source, connection, filters, preview counts. "Refresh from source" on an imported diagram.
**MCP**: `import_infra {source, path?|connection?, filters?, replace?}`.
**Smoke**: compose fixture → zones per network, containers, depends_on arrows; re-import after editing the fixture keeps a moved node's position.

## 14. Diagram-as-code pane  (Eraser.io, D2, Structurizr) ✅
**What**: a text pane beside the canvas holding the diagram as code: mydraw YAML spec (the `import_diagram` YAML) or a Mermaid flowchart. Typing updates the canvas live; canvas edits on a built diagram (rename, add/delete node or arrow, recolour, move into a zone) write back into the code. Parse errors show inline with line numbers and leave the canvas as it was. Also imports D2 and Structurizr DSL.
**Model**: the stored spec (`customData.mydrawDiagramSpec`, `diagramsIn`, `get_diagram_spec`) is the source. Code → spec: `yamlToSpec` (`shared/importers.ts`), `parseMermaidFlowchart` (`shared/mermaid.ts`). Spec → code: new `specToYaml` (`shared/specWriter.ts`, pure, round-trip tests) and `toMermaid` (`shared/mermaidWriter.ts`). Canvas → spec: `specFromScene(diagram elements, stored spec)` (pure): labels, edges, zones, colours read back from elements by node id; positions kept as `x/y` pins.
**Rebuild**: debounced 600 ms → `build_diagram {replace}` in a keep-positions mode shared with item 13: nodes that exist keep their place (ELK fixed positions or layout only the new ones near their neighbours), new nodes placed, removed ones deleted; one undo step per settle. "Re-layout" button in the pane does a full layout.
**New parsers** (`shared/d2.ts`, `shared/structurizr.ts`, pure, tests): subsets: D2 nodes, edges, labels, containers → zones, `shape:` → drawn shapes; Structurizr `model` (person, softwareSystem, container, relationships) + one view → zones per system. `import_diagram format: d2 | structurizr`.
**UI**: `web/src/CodePane.tsx` docked right (like the lint panel), ⌥⌘E / View menu / palette; format switch YAML | Mermaid; CodeMirror 6 (bundled devDependency, own chunk) with highlighting; selecting a node on the canvas highlights its line and vice versa. Works on the selected built diagram; "Make diagram from selection" converts loose shapes into a spec (`extractGraph`, `shared/sceneGraph.ts`).
**MCP**: `get_diagram_code {format}`, `set_diagram_code {format, code}` (Claude can edit the code instead of elements).
**Smoke**: open pane, edit YAML (add a node) → canvas gains it and other nodes keep their positions; rename a node on the canvas → code updates; bad YAML shows an error, canvas unchanged.

---

# C. Claude features

## 15. Show what Claude is changing  (tldraw agent)  ✅ done 2026-11-30 (details in docs/notes/ask-claude.md "Show what Claude is changing")
**What**: during Ask runs and any MCP command, the elements a command touches flash with an outline in Claude's colour; each step in the Ask box links to its elements (click = select + zoom); optional "Follow Claude" zooms to each change.
**Build**: executor `commit()` already knows changed/added ids: emit them on an in-renderer event bus → `web/src/AgentActivity.tsx` overlay (scene → screen rects like QuickConnect's outline, fades in 1.5 s). Ask steps (`web/src/askRun.ts`) keep the ids of each tool result (executor results carry ids; `parseStreamLine` sees tool results). Settings `askClaude.showActivity`, `askClaude.follow`.
**Smoke**: MCP `add_elements` → `.md-agent-flash` for those ids; Ask step click selects them.

## 16. Explain / document this diagram  (Eraser)  ✅ done 2026-11-30
**What**: "Document this diagram" writes Markdown: overview, each zone and node's role, data flows (arrows, steps, flows from item 29), dependencies, single points of failure, open questions, plus the image and the inventory table. Saved as `<drawing>.md` beside the drawing after a Save click.
**Build**: without Claude: `shared/docExport.ts` (pure) template doc (title, image link, zones, inventory, arrows list) as export format `doc` (`.md` + `.svg`). With Claude: Ask mode `document` + `DOCUMENT_RECIPE` (`shared/recipes.ts`; read-only tools: get_scene, get_inventory, screenshot, lint) whose answer fills the prose; the app writes the file (Ask runs never write files). MCP prompt `document_diagram`.
**Smoke**: doc export writes `.md` + `.svg`; fake claude document run fills the text.

## 17. Image to diagram  (Miro, Eraser)  ✅ done 2026-12-03 (details in docs/notes/ask-claude.md "Image to diagram")
**What**: paste or drop a whiteboard photo, a screenshot of an old Visio / draw.io diagram or a hand sketch → "Rebuild as diagram" → Claude builds an editable diagram (nodes, labels, icons matched from the stencil library, zones, arrows, roughly the same arrangement) beside the image; keep or delete the image afterwards.
**Build**: image input for Ask: `claude -p --input-format=stream-json` with an image content block (verify the CLI accepts it); fallback: image written to `<userData>/ask-claude/inputs/<sha1>.png` and only `Read` of that folder allowed. `IMAGE_RECIPE` (`shared/recipes.ts`): list nodes / zones / edges, `search_stencils` for icons, `build_diagram` with a grid or positions matching the picture, screenshot and compare with the source, fix. MCP tool `get_image {id}` returns an image element's bytes so an outside Claude Code session can read images in the drawing.
**UI**: context menu on an image "Rebuild as diagram", drop zone / paste in the Ask box, Import dialog "From image".
**Smoke**: fake claude receives the image (block or path) and builds a node; real run checked by hand.

## 18. Sketch cleanup  (tldraw, Miro)  ✅ done 2026-12-03 (details in docs/notes/sketch.md)
**What**: draw rough boxes, circles, diamonds, lines and arrows with the pen; "Clean up sketch" turns them into real shapes and arrows at the same place and size, arrows bound to the shapes they touch; handwritten words become labels (through Claude, optional). Optional "Recognise shapes while drawing" converts a clear stroke right after it is drawn (undo restores the stroke).
**Model** (`shared/shapeRecognize.ts`, pure, tests with recorded strokes in `tests/fixtures/strokes/`): resample, closedness, corners (Douglas-Peucker), fits for rectangle / diamond / ellipse / triangle / line / arrow (head = short strokes at a line end), confidence; strokes close in space and time grouped into one shape. Text-like strokes → cropped image → handwriting via item 17's image path, or left as freehand.
**Apply**: `buildElements` (arrows `from`/`to` bound via `bindTarget`), keeps the drawing style (Sketch roughness), one undo step.
**UI**: palette + context menu on freehand selections; Preferences toggle for while-drawing recognition. **MCP**: `clean_up_sketch {ids}`.
**Smoke**: synthetic rectangle + arrow strokes → a rectangle and a bound arrow.

---

# D. Reuse and structure

## 19. Components (linked instances)  (Figma components, Visio masters)  ✅ done 2026-12-02
**What**: turn a selection into a component (e.g. a standard server node: icon, label, badges, properties). Copies are linked instances: editing the component updates every instance. Instances keep their own label text, properties and (optionally) colour as overrides. Detach turns an instance back into plain shapes.
**Model** (`shared/components.ts`, pure, tests): drawing meta `components: [{id, name, version, elements (relative to the top-left)}]`; instance members carry `customData.mydrawInstance = {component, version, key, overrides}` (key = member id in the definition). `instantiate(def, at, overrides)` (via `cloneForInsert`, `web/src/library/stencilContent.ts`), `syncInstance(members, def)` → updates that keep the instance's position, uniform scale, overrides and ids (so arrows bound to the instance's container stay bound).
**Editing**: double-click an instance → Edit component mode (others dimmed, banner Done / Cancel); Done saves the definition (version + 1) and syncs all instances in one undo step. Resize scales an instance uniformly.
**UI**: context menu Create component / Edit component / Detach / Select all instances; a "This drawing" components tab in the Stencils panel (drag or click to insert); "Save to My Stencils" stores a copy (`.stencil.json`, not linked across files). Properties shows "Instance of Server (v3)".
**MCP**: `create_component {ids, name}`, `place_component {name, at | right_of…, label, properties}`, `update_component {name, ids}` (from an edited instance), `list_components`; `build_diagram` node `component`; get_scene shows `instanceOf`.
**draw.io / other apps**: instances are plain elements (they render anywhere); the link lives in customData + meta.
**Smoke**: create a component, place 3 instances with different labels, edit one's icon colour in Edit mode → all 3 change, labels kept; detach one → no longer follows.

## 20. Table element  (draw.io, Lucidchart, Visio tables)  ✅ done 2026-12-02
**What**: a real rows × columns table on the canvas: IP plans, port maps, VLAN lists, host inventories, revision tables, ER entities. Header row, column widths, row heights that grow with wrapped text, cell text alignment, header / zebra / border styles. Type in a cell (double-click), Tab / ⇧Tab / Enter / arrows move between cells, add / delete / move rows and columns, drag a column or row border to resize, paste TSV/CSV (from a spreadsheet) to fill or create a table. Cell merges: later, not in v1.
**Model** (`shared/table.ts`, pure, `tests/table.test.ts`): `TableModel = {rows, cols, cells: string[][], colWidths, rowHeights?, header: boolean, align?: per column, style: {headerFill, stripe, border, fontSize}}`; `tableLayout(model, measure)` → cell boxes (row height = tallest wrapped cell, min height); ops `insertRow / deleteRow / moveRow / insertCol / deleteCol / moveCol / setCell / resizeCol`; `fromDelimited(text)` (via `parseCsv`, tab or comma guessed); `toMarkdown`, `toCsv`.
**Store**: real elements so exports, search, other apps and draw.io see it: one frame-like container rectangle (`customData.mydrawTable = TableModel`, the source of truth), per cell a rectangle (`mydrawCellOf = {table, r, c}`) with a bound text, all grouped. Changes go model → `tableLayout` → element updates via `applyUpdates` (same ids where the cell still exists), one undo step. A cell text edited by hand (Excalidraw's text editor) is read back into the model in App's onChange (EVENTUALLY, joins the edit) and the table re-laid out (row grows). Find & replace and spellcheck (2) work on cells for free.
**UI**: insert "Table" (palette, Diagram menu, quick connect shape picker: picks 3×3), context menu on a cell (Insert row above/below, column left/right, Delete row/column, Header row on/off, Copy as CSV/Markdown); border drag via App's capture pointerdown (like `zoneEdit.ts`); cell navigation keys in App's capture keydown while a cell's text is being edited; Colors & styles apply to the whole table or the selected cells (`StyleSection` targets). Inventory dialog gets "Insert as table" (`inventoryEntries` → model).
**Data**: cells may hold placeholders (9) once it lands; live data (12) can fill a table bound to a source (rows = source rows).
**MCP**: `add_table {rows: string[][], header?, at | right_of…, columnWidths?, style?}`, `update_table {id, set?: [{r, c, text}], insertRow?, deleteRow?, insertCol?, deleteCol?, rows?}`; `build_diagram` `tables`; get_scene shows `type: "table"` with cells (cell elements folded in, like icon nodes).
**Export**: Markdown / CSV exports include tables; draw.io both ways (`shape=table` / `tableRow` / `partialRectangle` cells; the reader already walks children); Mermaid skips them; lint and diagram quality treat a table as one node box.
**Smoke**: insert 3×3, type in a cell + Tab to the next, long text grows the row, add a column, paste a 2×4 TSV → new table, undo restores, SVG export has the cell text, draw.io round trip keeps cells.

## 21. Master page (title block on every page)  (OmniGraffle shared layers, Visio backgrounds)  ✅ done 2026-12-02
**What**: a title block / legend / logo / date / page number drawn once and shown on every page (frame) and in every export. Fields `{title}`, `{page}`, `{pages}`, `{date}`, `{file}`, `{version}` (latest named version, item 3), `{author}`.
**Build**: a master = a component (19) flagged `master` with an anchor (frame corner + offset). Each frame gets a locked instance (added for new frames, removed with the frame, re-placed when a frame is resized or moved, via App's onChange like `zoneFollow.ts`); in a "Master" layer once item 22 exists. Fields rendered with the placeholder engine (9) using page context (page order from `byPosition`, `shared/pageOrder.ts`). Drawings without frames: added at export time only, anchored to the drawing bounds. Per-page opt-out (`customData.mydrawNoMaster` on a frame).
**UI**: Diagram menu "Master page…": edit the master (Edit component mode), anchor picker, fields help, on/off. Starter title blocks (simple, engineering, network).
**MCP**: `set_master {ids | template, anchor}`, `remove_master`; export gets `master: false` to omit it.
**Smoke**: master with `{page}/{pages}`, 3 frames → each has it with right numbers; PDF export of frames shows it; edit master → all pages update.

## 22. Layers and tags  (draw.io #1) ✅
**What**: named layers (Physical, L2, L3, Notes…); each element in one layer; show/hide and lock per layer; rename, reorder, delete (contents move to the default layer). Tags = free-form labels (`prod`, `vlan10`); a tag filter shows only matching elements.
**Model** (`shared/layers.ts`, pure, tests): drawing meta `layers: [{id, name, visible, locked}]` (first = default "Layer 1"); `customData.mydrawLayer`, `customData.mydrawTags: string[]`; `hiddenIds(elements, meta, tagFilter)` (bound text follows its container; an arrow is in its own layer), `normalizeLayers`.
**Hide / lock**: through the pipeline (8): hidden = `skip` + hit filter; layer lock = hit filter only (visible, not selectable), never Excalidraw's `locked`, so user locks are untouched.
**Exports**: hidden layers left out by default; export dialog + MCP `export` get `layers: "visible" | "all" | string[]`; CLI `--layers`.
**UI**: `web/src/LayersPanel.tsx` floating panel (⇧⌥⌘L, View menu): eye / lock / name / count rows, drag to reorder, + New layer, "Move selection here", active layer = where new elements land (stamped like `stampNewShadows`). Tags chips in `PropertiesSection`, tag filter in the Layers panel. Select by type (2) gains layer / tag.
**Undo**: membership is customData, visibility is meta: neither undoable (like properties / palette). Documented.
**MCP**: `list_layers`, `set_layer {name, visible?, locked?, rename?, order?}`, `layer` and `tags` on add/update/build_diagram nodes and zones; `get_scene` shows them. `build_diagram views` stays (frames); docs point to layers for toggled views.
**draw.io**: layers both ways (children of cell 0; `visible="0"`).
**Smoke**: two layers, hide one: not drawn, not selectable, absent from SVG; lock blocks selection.

## 23. Collapsible zones  (draw.io #8) ✅
**What**: a chevron on a zone title folds it to its title bar: contents hidden, zone shrinks; arrows to hidden contents attach to the folded zone. Unfold restores sizes, positions and bindings exactly.
**Model** (`shared/zoneFold.ts`, pure, tests): `foldPlan(zone, members, arrows)` → folded box, hidden ids, arrow changes; `unfoldPlan`.
**Store**: `customData.mydrawFolded = {w, h}` on the zone rect; members hidden through the pipeline (8). Arrows: real geometry change (bound to the zone while folded, old binding in `customData.mydrawFoldBinding`) so exports and other apps see it; unfold restores and `reroute`s.
**UI**: chevron at the right of the title (App's capture pointerdown next to `zoneTitleAt`, `web/src/zoneEdit.ts`); folded title `▸ Title (5)`; palette "Fold / unfold zone", "Unfold all". Folding doesn't move neighbours.
**Interplay**: `zoneFollow.ts` skips hidden members; lint/quality skip hidden; `auto_layout` unfolds in memory, lays out, re-folds.
**MCP**: `fold_zone {id, folded}`; `get_scene` shows `folded` and hidden members; `build_diagram` zone `folded`.
**Smoke**: fold a zone with an incoming arrow; arrow bound to zone; unfold restores box and binding.

## 24. Swimlanes  (Lucid #5)  ✅ done 2026-12-03
**What**: a pool split into horizontal or vertical lanes with headers; lanes resize together, add / delete / reorder / rename; shapes belong to a lane and move with it; lanes fold like zones (23).
**Model** (`shared/swimlanes.ts`, pure, tests): pool = zone with `customData.mydrawPool = {orientation, lanes: [{id, label, size}]}`; lane = child zone (`mydrawZoneKind: lane`). `laneBoxes`, `resizeLane` (later lanes shift), `laneAt(point)`.
**Behaviour**: membership by drop position (App onChange, like `zoneFollow.ts`); dragging a lane border (zone-edit flow) shifts later lanes and their contents; lanes grow to fit.
**UI**: insert "Swimlanes" (palette / quick connect shape picker, 2-6 lanes); lane header context menu (add above/below, delete, move).
**MCP**: `build_diagram lanes {orientation, lanes}` + node `lane`; `create_swimlanes`; get_scene shows pools and lanes. draw.io `swimlane` / pool both ways.
**Smoke**: 3 lanes, move a node between lanes, resize a lane, the next one shifts.

---

# E. Arrows and motion

## 25. Labels at both arrow ends  (Visio network diagrams)  ✅ done 2026-11-30 (details in docs/notes/arrows.md "Labels at arrow ends"; edited in the Properties section, a double-click on an end label edits it, near-end double-clicks are not caught)
**What**: besides the middle label, an arrow can have a start and an end label (`eth0`, `port 12`, `1..*`) placed near each end, to one side, following the arrow when it or its shapes move. Edit by double-clicking near an end or in the Properties section (Start / Middle / End label).
**Model** (`shared/endLabels.ts`, pure, tests): `endLabelPoint(points, end, along 14, aside 10, side)` (side away from the attached shape and clear of the other end label).
**Store**: real free text elements (exports, search and other apps see them) with `customData.mydrawEndLabelOf = {arrow, end}`; kept in place like step badges: a fixer in executor `commit()` (next to `badgeFixes`, `shared/stepBadges.ts`) and on user edits (next to `followBadges`, `web/src/zoneFollow.ts`); deleted with the arrow. Lint / quality count them for collisions.
**MCP**: `startLabel` / `endLabel` on arrows (add_elements, connect, update_elements), `build_diagram` edge `fromLabel` / `toLabel`; CSV import columns `from_port` / `to_port`; get_scene shows them. draw.io: edge label children at x = -1 / 1, both ways.
**Smoke**: arrow with both end labels; move a node → labels follow; SVG export contains them.


## 26. Line jumps at crossings  (draw.io #2)  ✅ done 2026-11-30 (details in docs/notes/arrows.md "Line jumps")
**What**: where two arrows cross, the upper one shows a hop (arc) or a gap. Per arrow `jump: none | arc | gap`, size 6-16 px (default 8); default for new arrows.
**Model** (`shared/lineJumps.ts`, pure, tests): `crossingsOf(arrow, below)` (crossings with arrows lower in z-order, not near ends or bends; segment intersection from `shared/diagramQuality.ts`), `jumpPath(points, crossings, style, size)`.
**Store**: `customData.mydrawJump = {style, size}`.
**Render**: patch linear-element shape generation to ask `globalThis.__mydrawJumps` (`web/src/jumpRender.ts`) for straight and elbow arrows (curved skip). Crossings depend on other arrows: cache per scene version and invalidate an arrow's cached shape when a crossing arrow moves (decide: shape-cache delete vs NEVER nonce bump; EXCALIDRAW-UPGRADE row). SVG export via the same hook.
**UI**: arrow row `.md-jump` (None / Arc / Gap + size popover), new-shape default `localStorage mydraw.newJump`.
**MCP**: `jump` on add/update/connect/build_diagram (edge + diagram-wide); design guide suggests jumps when `quality` reports crossings.
**draw.io**: `jumpStyle` / `jumpSize` both ways.
**Smoke**: crossing arrows with arc: SVG path has an arc at the crossing; moving the lower one away removes it.

## 27. Flow animation + SVG presentation slides  (draw.io #9)  ✅ done 2026-12-01
**What**: an arrow option "Flow" makes dashes march toward the arrowhead (slow / normal / fast). Animated on screen, in presentation mode and in HTML / SVG exports; static formats show it dashed.
**Store**: `customData.mydrawFlow = {speed}`; forces a dash (`strokeStyle` dashed, fallback for other apps).
**Screen**: `web/src/FlowOverlay.tsx` canvas above the static canvas (like `GridOverlay`), same scroll/zoom, redraws only flow arrows with an advancing `lineDashOffset` per rAF; their static copies are `skip`ped by the pipeline (8). Paused when the window is hidden or with `prefers-reduced-motion`.
**SVG / HTML**: `@keyframes md-flow` style + class on the arrow path (SVG hook); check the CSP in `shared/htmlExport.ts`.
**Presentation**: `PresentationMode.tsx` switches from PNG slides to inline SVG slides (needed for animation, and by item 32 for click areas).
**UI**: arrow row toggle `.md-flow` + speed; palette "Animate arrows (flow)".
**MCP**: `flow: true | {speed}` on arrows in add/update/connect/build_diagram edges and kinds.
**draw.io**: `flowAnimation=1` both ways.
**Smoke**: SVG contains `@keyframes`; overlay present; dash offset changes between frames; presentation slide is SVG.

---

# F. Stories, change planning and interaction

## 28. Path tracing  (IcePanel dependencies, Ilograph, own)  ✅ done 2026-11-30 (details in docs/notes/tracing.md "Path tracing"; "Save as flow" not built: add it with 29)
**What**: select a node (or zone) → Trace: highlight everything downstream (what it reaches = blast radius: "what breaks if the DB is down"), upstream (what depends on / reaches it) or both, to a depth (1, 2, all), optionally only through chosen arrow kinds (`mydrawKind`: data, control, vpn…). Trace between two selected nodes shows every path from A to B (shortest first, capped). Everything else dims, the traced nodes and arrows get an accent outline, a HUD gives counts. View state only: never saved, never undoable.
**Model** (`shared/trace.ts`, pure, `tests/trace.test.ts`): graph from `extractGraph` (`shared/sceneGraph.ts`); arrow direction from its heads (no heads / both heads = both ways); an arrow to a zone reaches the zone, with "enter zones" (default on) it reaches the zone's members too, and members reach out through arrows on their zone; `trace(graph, start, {direction, depth, kinds})` → node ids, arrow ids, per-node depth; `pathsBetween(graph, a, b, {limit 20, kinds})` → paths (simple paths, BFS shortest first).
**Render**: adds the `opacity(el)` stage to the pipeline (8) (dimmed elements at ~18%, like `build_diagram views`), outline overlay like `.md-qc-outline` following scroll/zoom; flows (29) reuse both. Exports honour the dimming only when asked ("Export trace" in the HUD, or MCP export `trace`).
**UI**: context menu "Trace dependencies" / "Trace path between", palette, a shortcut if a free one exists (check `shared/shortcuts.ts`); HUD `.md-trace-hud` (Down / Up / Both, depth chips, kind chips, "12 nodes · 15 arrows", Select them, Copy list, Save as flow (once 29: one step per depth ring or per path), Esc / click empty canvas ends). Clicking another node while tracing re-traces from it.
**MCP**: `trace {from, to?, direction?, depth?, kinds?, show?: boolean}` → `{nodes: [{id, label, depth}], arrows, paths?}` (Claude can answer "what depends on X" without a screenshot); `show: true` shows it in the app; `clear_trace`. MCP instructions mention it for impact / dependency questions.
**Smoke**: chain A→B→C plus D→B; trace B down = B, C; up = A, D, B; path A→C = 1 path; others dimmed (`opacity` stage reports them), Esc restores.

## 29. Flows / story playback  (IcePanel Flows)  ✅ done 2026-12-02 (details in docs/notes/flows.md)
**Choices made while building** (not settled by the plan): flows live in the file's `mydrawData` block and are **not part of undo** (Excalidraw's history doesn't see the drawing meta, same as rules and data sources); an edit marks the tab unsaved instead. Camera "fit" = Excalidraw's own animated `scrollToContent` (350 ms), and Esc puts the view back where it was. A zone in a step lights everything in it. Next past a sub-flow's last step (or back before its first) returns to the step that opened it; in slides and HTML a sub-flow is played inline right after its step (no return navigation needed). HTML / presentation slides are the whole drawing dimmed and cropped to the step's box. A trace saved as a flow = one step per depth ring (path: one per hop of the first path). play_flow screenshots are the whole drawing (not cropped). No keyboard shortcut.
**What**: named flows on a diagram: ordered steps, each = caption + elements to highlight (nodes, arrows, zones) + camera (fit them, or keep). Play: everything else dims, highlighted elements get an accent outline, caption bar at the bottom, arrows / space step, Esc ends. A step can open a more detailed flow and return. Plays in the editor, in presentation mode and in the HTML export.
**Model** (`shared/flows.ts`, pure, tests): drawing meta `flows: [{id, name, steps: [{caption, ids, camera, sub?}]}]`; `stepView(flow, i, scene)` → highlighted ids (+ arrows between highlighted nodes), dimmed ids, camera box; missing ids dropped with a warning.
**Render**: dimming through the pipeline's `opacity(el)` stage and the outline overlay from path tracing (28); playback state is never saved or undoable. A saved trace becomes a flow.
**Authoring**: `web/src/FlowsPanel.tsx` (floating): + Flow, + Step from selection, caption, reorder, sub-flow link, Play. `build_diagram` edge `step`s also produce a flow automatically.
**Presentation / HTML**: each step = a slide on the SVG slides (27); HTML export gets prev / next through a small shared runtime (`shared/htmlRuntime.ts`, also used by item 32).
**MCP**: `list_flows`, `set_flow {name, steps}`, `play_flow` (screenshot per step); `build_diagram flows`.
**Smoke**: 3-step flow, play: step 2 dims the others, Esc restores; HTML export has the steps.

## 30. Sequence view from a flow  (Ilograph sequence perspectives)  ✅ done 2026-12-03
**What**: "Show as sequence diagram" on a flow: a lifeline per participant node (first-appearance order, with its icon), one message per step between its two nodes (direction from the step's arrow), captions as message labels, sub-flows as nested boxes; drawn in a new frame beside the diagram and regenerated when the flow changes (`customData.mydrawSequenceOf`).
**Model** (`shared/sequence.ts`, pure, tests): `flowToSequence(flow, graph)` → participants, messages, activations; layout with column widths from label sizes, one row per message. Elements through `buildElements` + `makeIconNode` heads. Mermaid `sequenceDiagram` import can use the same renderer for a consistent look.
**MCP**: `sequence_from_flow {flow}`. **Smoke**: flow → frame with N lifelines and M messages.

## 31. Drafts / future state  (IcePanel drafts)  ✅ done 2026-12-03
**What**: start a draft ("Add NAS backup") and edit freely; view Current / Draft / Diff (added green, removed red ghost, changed amber); Apply (draft becomes current: one undo step + a named version, item 3) or Discard. Several drafts per drawing. Claude can propose changes as a draft instead of editing live (Ask box option "Propose as draft").
**Model** (`shared/drafts.ts`, pure, tests): stored in the file as `mydrawDrafts: [{id, name, baseHash, changed, added, removed}]` (a delta against the base); `draftFromScenes(base, edited)`, `applyDraft(scene, draft)`, conflicts when the base changed meanwhile (element edited on both sides → listed, user picks). Diff via `diffScenes` (3).
**Editing**: a draft opens as its own tab tied to the drawing (separate undo history, every tool works in it); leaving it stores the delta in the parent drawing. Tab badge "Draft: …", Diff toggle, Apply / Discard.
**MCP**: `create_draft {name}` (returns the draft tab id), `diff_draft`, `apply_draft`, `discard_draft`.
**Smoke**: draft adds a node → diff shows 1 added → apply puts it in the drawing; discard leaves the drawing unchanged.


## 32. Click actions (hotspots)  (Lucid #6)  ✅ done 2026-12-03
**What**: click actions on shapes in presentation mode and the HTML export: go to page (frame), show / hide / toggle a layer (22), switch a rule set (10), play a flow (29), open link. Clickable drill-down network maps and prototypes.
**Model** (`shared/actions.ts`, pure, tests): `customData.mydrawAction = {kind: page|layer|rules|flow|link, target, mode?: show|hide|toggle}`; validated like links (`shared/links.ts`).
**Runtime**: presentation SVG slides (27) get hit areas; HTML export uses the shared runtime from item 29 (`shared/htmlRuntime.ts`, hash-allowed inline script in its CSP) that toggles `<g data-layer>` / `<g data-rule>` groups and switches pages (elements tagged during export). In the editor, ⌘-click runs the action (plain click selects).
**UI**: Properties section "On click" row (kind + target picker); pointer cursor in presentation.
**MCP**: `action` on add/update; get_scene shows it.
**Smoke**: HTML export with a toggle-layer action: click in the page hides the layer group; presentation go-to-page works.

---

## Future: real-time collaboration (design later, not in this round)
Goal: two or more people (or a person and Claude on another machine) edit the same drawing at once, with comments.
Questions to design first:
- **Transport**: LAN peer-to-peer (WebRTC with a local signalling step, or a mydraw-hosted relay), self-hosted server (Excalidraw's `excalidraw-room` socket server, runs on the homelab docker host), or a shared file on a synced folder (iCloud/Syncthing) with merge-on-change. Offline-first app: collaboration must be opt-in and never required.
- **Merging**: Excalidraw's own collab model (element `version` / `versionNonce` reconciliation, `reconcileElements`) vs. a CRDT (Yjs) over elements; files (images, embedded fonts) by SHA-1 id, fetched on demand; `customData` and drawing meta (properties, layers, rules, data sources, templates) must merge too; one MCP call = one undo step must still hold per user.
- **Presence**: cursors, selections, follow mode, names/colours; Claude runs as a participant.
- **Security**: end-to-end encryption of the scene (Excalidraw uses a key in the URL fragment), invite links, read-only share, no data to third parties unless the user chooses a relay; control server stays loopback-only.
- **Comments**: threads pinned to elements or scene points (`customData.mydrawComments` or a side file), resolve/reopen, optional in exports; works without live collaboration (review by file). Lucidchart inputs: comment threads, sticky notes with voting, @mentions.
- **Conflicts with existing features**: version history per participant (named versions, item 3), autosave owner, file-watch conflicts, layers/visibility per user vs. shared, live data sources (who refreshes).
Output of that design: a `plan-collab.md` with a chosen transport, merge model and a first milestone (likely: comments + shared-folder sync, then live sessions).
