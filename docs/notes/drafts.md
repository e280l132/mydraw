# Drafts / future state (plan-upgrades item 31)

Agent notes for drafts (IcePanel drafts): changes kept apart from a drawing until applied.

## Model (`shared/drafts.ts`, pure, `tests/drafts.test.ts`)
- Stored in the drawing's file: `"mydrawData".drafts = [{id, name, created, baseHash, base, added, changed, removed, files?}]` (`DrawingMeta.drafts`, `dataBlockOf` / `dataFromFile`, `normalizeDrafts`, ≤ 50). A delta against the scene the draft tab started from: `added` / `changed` = whole elements, `removed` = ids, `base` = `fingerprint` of each changed / removed element when the draft took it (conflict check), `baseHash` = `sceneFingerprint` of that base, `files` = image files only the draft's elements use.
- `fingerprint` = FNV-1a of the element without bookkeeping (`version`, `versionNonce`, `updated`, `seed`, `index`, `boundElements`). A `boundElements` change alone still makes an element `changed` (a new arrow bound to an old shape).
- `draftFromScenes(base, edited, {prev})`: an element `prev` already touched keeps its first base fingerprint (re-storing never hides a conflict); an element the drawing deleted while the draft edits it stays `changed` (not `added`).
- `draftConflicts(scene, draft)`: changed in both (unless both made the same edit) = `edited`; deleted in the drawing while the draft edits it = `deleted`. `applyDraft(scene, draft, {resolve, prefer})`: changed replace in place, added go on top (`index: null`), removed are marked deleted, versions bumped; a changed shape keeps the drawing's bound arrows as well as the draft's; `repairBindings` then drops links to gone elements and adds missing back-links.

## Renderer (`web/src/drafts.ts`, `web/src/DraftBar.tsx`, App.tsx)
- **Draft tab**: `Tab.draft = {parent, id}` (TabInfo; tab `.md-tab-draft[data-draft-of]`, title `Draft: <name>`). Its own `<Excalidraw>` = its own undo history; every tool and MCP call works in it. Meta is a copy of the drawing's (rules, layers, flows ... work) with `drafts: []`; meta edits made in a draft stay in the draft tab (not carried back). `openDraft(parentId, ref?, name?)` in App: `draftScene` (drawing now + draft, the draft wins conflicts), same scroll / zoom, inserted right after the drawing, `startSession` keeps the drawing's elements as the base.
- **Storing**: a draft tab is never dirty. Its `onChange` schedules `storeDraft` (600 ms); `setActive` away from it, closing it, `closeTab` of its drawing and the close flow store it at once. `storeDraft` writes the delta with `setDrafts` (fires `DRAFTS_EVENT` edited → the drawing is marked unsaved, like flows / components) only when the delta JSON changed.
- **Closing**: a draft tab closes without asking; closing a drawing closes its draft tabs (`removeTab`); leaving a draft tab goes back to its drawing.
- **Apply** (`applyDraftNow`): store, `applyDraftTo` = one `updateScene(IMMEDIATELY)` in the drawing (+ `addFiles` after), draft removed, tab closed, then `bridge.addSnapshot(path, content, "Draft: <name>")` when the drawing has a file. **Discard** (`discardDraftNow`): remove from meta, close the tab.
- **DraftBar** (`.md-draft-bar[data-draft]`, bottom left): `.md-draft-summary` (diffScenes of drawing vs draft tab, labels folded), view `.md-draft-current` (switches to the drawing) / `.md-draft-plain` / `.md-draft-diff-btn`, `.md-draft-discard`, `.md-draft-apply`; with conflicts the first Apply opens `.md-draft-conflict-box` (`.md-draft-conflicts li[data-id]`, radio Draft / Drawing), the second applies. **Diff overlay** `.md-draft-diff .md-draft-box[data-kind=added|changed|removed][data-id]` (DOM boxes like AgentActivity; removed = red dashed ghost with the struck-through label), follows `onChange` / `onScrollChange`.
- **Drafts dialog** (`DraftsDialog`, Modal): `.md-drafts-name` + `.md-drafts-create`, `.md-drafts-item[data-draft]` with `.md-drafts-sum`, `.md-drafts-conflicts`, `.md-drafts-open` / `.md-drafts-apply` (conflicts listed first) / `.md-drafts-discard`. In a draft tab it lists its drawing's drafts.
- **Commands**: `MenuCommand` `drafts` (⇧⌥⌘D `SHORTCUTS.drafts`, File menu both, palette), `newDraft`, `applyDraft` (clicks the bar's Apply), `discardDraft`.
- **Ask box**: `.md-ask-draft` "Propose as draft" (localStorage `mydraw.askDraft`): `onDraft(name)` opens a new draft named after the request, the run targets the draft tab and `AskRequest.draftOf` adds the PROPOSE AS DRAFT system-prompt line and `ASK_DRAFT_DISALLOWED_TOOLS` (apply_draft, discard_draft). Not for Document, an outline, or inside a draft (disabled there).

## MCP
- `create_draft {drawing?, name?, draft?}` → `{draft, name, drawing: <draft tab id>, of}`; `diff_draft` (read-only, in `READ_ONLY_TOOLS`), `apply_draft {resolve?, prefer?}` (refuses open conflicts), `discard_draft`. `drawing` = the draft tab, or the drawing + `draft` (id or name; the only draft when omitted). Host methods `draftOf`, `openDraft`, `applyDraft`, `discardDraft` (App). `get_scene` of a draft tab: `draft {id, name, of, base, changes}`; of a drawing: `drafts [{id, name, changes, tab?}]`; `list_drawings` entries of draft tabs carry `draftOf`.

## Smoke
"Drafts (item 31)" (create, edit, diff, Diff view, conflict via the bar, Apply + undo / redo + named version, discard, saved delta, dialog) and the Propose-as-draft part of "Ask Claude box".

## Left out
Meta edits (flows, rules, layers, components) made inside a draft tab are not carried back; no shortcut for Apply / Discard (palette and bar); the draft's own Current view is the drawing's tab (no in-place toggle).
