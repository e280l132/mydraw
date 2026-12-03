# Click actions / hotspots (plan-upgrades item 32)

Agent notes for click actions (Lucid #6): a shape that does something when clicked in presentation mode or the exported HTML.

## Model (`shared/actions.ts`, pure, `tests/actions.test.ts`)
- `customData.mydrawAction = {kind, target, mode?}` (`ACTION_KEY`). Kinds: `page` (target = frame id), `layer` (layer id, item 22), `rules` (rule set name, item 10), `flow` (flow id, item 29), `link` (http(s) URL or a `.excalidraw` path, `linkProblem`). `mode` toggle / show / hide only for layer / rules (default toggle).
- `normalizeAction` accepts an object or its JSON text (draw.io attributes come back as text) and drops anything else (javascript: links, unknown kinds). `parseAction` is for agent / user input: an object or `"kind:target[:mode]"`; null / "none" clears; throws readable errors.
- `resolveTarget` = by id, then name (case-insensitive). `nextState`, `describeAction` (hot spot `<title>`), `ruleSetsOf` / `withRuleSet`, `drawioLinkOf`.
- Not in Excalidraw's undo (customData); the scene change itself is one step (`setActions` commits IMMEDIATELY).

## Renderer (`web/src/actionOps.ts`)
- `actionTargets(api)` = pages (frames), layers (with visible), rule sets (with on), flows. `resolveActionTarget`, `setActions(api, ids, action|null)` (on the unit's main element: a label counts as its container), `actionFor(api, hit)` (own, container, then group).
- **Editor**: App's capture `pointerdown` on the active tab's canvas with ⌘ (Ctrl off Mac), no ⇧/⌥: `elementAt` → `actionFor` → `runEditorAction` (page = scroll to the frame; layer = `patchLayer`; rules = `setRules(withRuleSet)`; flow = `playFlow`; link = App's `onOpenLink`). Shapes without an action keep Excalidraw's own ⌘-click. Palette / menu: `clickAction` (focuses `.md-props-action-kind`), `runClickAction`, `clearClickAction`.
- **Properties** "On click" row (`ActionRow` in PropertiesSection): `.md-props-action[data-action]`, `.md-props-action-kind` (select), `.md-props-action-target` (frames / layers / sets / flows), `.md-props-action-mode`, `.md-props-action-link` (Enter / blur commits; `.bad` when `linkProblem`).
- **Export** (`withActionExport`, used by `renderExport` for HTML by default and SVG with `actions: true`): registers the pipeline stage `actions` only while it runs, and exports run one at a time (module-level ctx; presentation renders slides in parallel). Elements of a layer an action switches are drawn inside `<g data-layer=id>` (`display:none` if hidden at export; `actionExportLayers` adds hidden targeted layers to `opts.layers`). Rule-set actions add variant copies (`ruleChanges` with the set flipped) in `<g data-rule=set style=display:none>` (`data-el` = the element). Rule badges follow: after the export, a variant whose badges differ (`badgeKey`) gets its own drawn inside its group (`badgesSvg` from web/src/badgeRender.ts) and the element's badge group `<g data-md-badges>` gets `data-rule-base="set …"`; the HTML runtime and presentation hide it while one of those sets is switched. Smoke: a rule-set button shows the rule's badge in the HTML page. On top goes `<g class="md-hots">` with a transparent `rect.md-hot[data-el, data-action, data-target, data-mode, data-href, data-layer]` per action and a `<title>`. Info = `{offset, layers, rules, frames}`.
- **HTML** (`shared/htmlExport.ts` + `ACTIONS_SCRIPT` in `shared/htmlRuntime.ts`): `<script type="application/json" id="md-actions">` holds the export state; a click on `.md-hot` toggles `[data-layer]`, shows `[data-rule]` groups while the set differs from export, `__mdFitBox` for pages, clicks `[data-play=n]` for flows, `window.open` for links (`.excalidraw` → `.html`). Sets `body[data-last-action]`.
- **Presentation** (`PresentationMode`): slides rendered with `actions: true`; layer / rule state per presentation (starts as the drawing's, never changes the drawing), applied to every slide in a layout effect; `.md-hot` click (CSS `pointer-events: all`, the slide itself has none) runs the action and stops the slide advance; page = jump to the frame's slide; flow = `onPlayFlow` (App sets `presentFlow`, the component remounts by key); link = `onOpenLink`. `.md-present[data-last-action]`.

## MCP
- `action` on add_elements / update_elements (object or "kind:target[:mode]", null clears); `resolveActionRefs` turns names into ids and refuses missing targets; get_scene shows `action`. Instructions line "Clickable diagrams".

## draw.io
- Writer `props()`: `mydrawAction` attribute (JSON) always; plus the cell `link` where draw.io has the same thing: `data:page/id,page-N` (the page holding the frame; `scope: frames` makes one page per frame), `data:action/json,{"actions":[{toggle|show|hide:{cells:[mydraw-layer-<id>]}}]}`, or the http link. Reader: with `mydrawAction` present, a `data:` link or the same web link is dropped (the action wins).

## Smoke
"Click actions (item 32)" (before Tables): MCP names → ids, missing target refused, HTML in a hidden BrowserWindow (toggle twice, go to page), presentation (toggle on the slide, page and back), ⌘-click twice, Properties On click, Remove click action, draw.io page link.

## Left out
A link to another drawing opens `<name>.html` beside the HTML file (it must be exported there too); no shortcut (none free that fits); hot spots are boxes (rotation ignored).
