# Zones by hand

Zones (VPC, subnet, AZ, VLAN, cluster, …) drawn and managed by hand; the agent's `create_zone` and build_diagram zones are the same elements. Model and moving/locking are in `docs/notes/diagrams.md` ("Zone"); this file covers the hand tools.

## Files
- `shared/zoneMembership.ts` (pure, `tests/zoneMembership.test.ts`): `unitsOf` (shapes / texts / images / groups that can sit in a zone; arrows, lines, bound text, zone titles, legends, step badges, end labels follow something else; table cells travel with their table), `zoneAt` (innermost zone under a point = smallest area), `zoneHolding` (innermost zone fully holding a box, for zones inside zones), `zoneFamily`, `membershipChanges(elements, changed)`, `unitsInBox`, `zoneBoxAround`, `HAND_ZONE_KINDS` (kinds offered + default titles, all in `ZONE_KINDS`).
- `web/src/zoneOps.ts`: `createZone` (moved from the executor; `create_zone` calls it with the executor's `commit`), `zoneFromBox`, `zoneAroundSelection`, `selectedZone` (rectangle or title selected), `setZoneKind` (stroke / fill / dash of the kind; title colour follows when it matched the border; a title still at the old kind's default name takes the new one), `fitZone` (pad 24 + title strip), `selectZoneContents`, `removeZone` (contents move up to the parent zone), `syncZoneMembership`.
- `web/src/zoneDraw.ts`: the Zone tool. `armZoneTool(api, kind, root)` (class `md-zone-arming` = crosshair, Esc cancels, `mydraw:zone-tool` event for the toolbar button state); `zoneDrawDown` first in App's capture pointerdown: drag draws a dashed `.md-zone-draw` box (viewport px, converted with `viewportCoordsToSceneCoords`), a click without a drag makes 360 × 240 centred there; then `editZoneTitle`.
- `editZoneTitle`: unlocks zone + title (`setLocked` from `web/src/zoneEdit.ts`), selects the title inside the zone's group (`editingGroupId`), dispatches a synthetic `dblclick` on the canvas at the title so Excalidraw opens its text editor, and selects the textarea's text so typing replaces the default name. `relockZones` locks it again after.
- `web/src/ToolbarExtras.tsx`: Zone button `[data-md-tool="zone"]` + `ZonePicker` (`.md-zone-picker [data-zone-kind]`, swatch per kind) → `{type:"drawZone", kind}`.

## Zone section of the style panel
`web/src/ZoneSection.tsx` (in the style host after Colors): shown when a zone is selected (rectangle, or rectangle + title), hidden when the title alone is selected (Excalidraw's text controls apply then). Why: a click on a title selects the zone rectangle alone (so a resize doesn't scale the title: a multi-selection with text is resized with a locked aspect ratio), and Excalidraw shows font controls only when text is among the targets. Title size S / M / L / XL (`setZoneTitleSize`, keeps the top-left, re-measures), **Title text…** (`selectZoneTitle`: the title alone inside the zone's group; a second click on the title does the same), Kind select (`setZoneKind`), Fit to contents, Select contents. The font size slider also reaches the title (`fontSizeTargets`: a selected zone's title, or the title while it is being typed). Selectors `.md-zone-section [data-zone-title-size]`, `[data-zone-action=title|fit|contents]`.

## Membership by hand
App `onChange` → `syncZoneMembership(api, elements, appState)`: keeps per-api geometry snapshot; waits while a pointer is down / text editing / new element; only acts when a pointer / key / paste happened in the last 1.5 s (agent commands set membership themselves). Changed ids → `membershipChanges`: a unit whose centre is in a zone gets the innermost zone; out of every zone → key removed; when any zone changed every unit is checked (zone moved over / resized around shapes takes them in); a changed zone gets the innermost zone that fully holds it as parent (its own family excluded). Written with `EVENTUALLY` in a `setTimeout(0)` so it joins the gesture's undo step (a microtask would merge into the previous step, see tables notes).

## Commands (`MenuCommand`)
- `drawZone {kind}`: arm the tool (toolbar picker, Diagram → Draw Zone ›, AppMenu "Zones", palette "Draw zone: …").
- `zoneAround {kind}`: zone around the selection (selected zones go inside it), title opens for typing (Diagram → Put Selection in a Zone ›, right-click "Put in a zone ›", palette).
- `zoneOp {op: rename | kind | fit | selectContents | remove}` on the selected zone (right-click a selected zone: "Zone ›" and "Zone kind ›"; Diagram menu; palette).
Each is one undo step.

## Smoke
"Zones by hand: toolbar Zone picker + drag a box …": picker, drag, kind + colour, members, title typing, drag in / out, kind / fit / select contents / remove + undo, Put in a zone from the right-click menu, get_scene lists them. The context-menu step expects "Put in a zone" between Link and Component.
