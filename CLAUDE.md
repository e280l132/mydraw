# mydraw — notes for agents

Manual checks still open: `TESTING.md`. Release steps: `RELEASING.md`. Excalidraw internals we rely on: `EXCALIDRAW-UPGRADE.md`.

## Feature notes (read the one you're working on)
Detailed notes per area live in `docs/notes/`. Read the matching file before changing a feature: it names the files, `customData` keys, selectors, settings and smoke steps.

| File | Covers |
|---|---|
| `docs/notes/agent.md` | MCP path (Claude Code → MCP server → control.ts → agent.ts → executor), registering, stale builds, keeping the tool list up to date, how to drive mydraw |
| `docs/notes/ask-claude.md` | Ask Claude box (spawned `claude`), activity flashes / Follow, Document this diagram |
| `docs/notes/diagrams.md` | build_diagram, ELK layout, zones, grid, stored spec / rebuild, steps / views, legend, quality measure + tidy, looks, roles, drawn shapes, arrow semantics |
| `docs/notes/arrows.md` | Routing around shapes (⌘-link, route_around), align/distribute, Tidy / Re-layout, end labels, line jumps |
| `docs/notes/pin-layout.md` | Pin elements, Layout commands, select by type, same size, Edit style, spellcheck |
| `docs/notes/stencils.md` | Stencil library, icon packs, draw.io shape libraries, icon recolor, hand-drawn icons, caption fonts, dark mode + SVG truecolor, eyedropper |
| `docs/notes/styles.md` | Colors, presets, themes, panel order, bold/italic, pin style panel, text outline, shadows, fills, gradients, dashes, hatch patterns, floating sub-windows, fine-tune sliders |
| `docs/notes/ease-of-use.md` | Shortcuts + help, menus, command palette, style brush, find & replace, pages, links, quick connect (+ its key settings), lint |
| `docs/notes/data.md` | Properties, inventory, text import, drawing scale, canvas guides, minimap, replace shape, version history, presentation, draw.io open; placeholders, conditional formatting, badges, live data, infra import, diagram as code |
| `docs/notes/drawings.md` | Drawing meta in the file, per-drawing palette, history ids, .excalidrawlib export, clipboard, page previews, property tips |
| `docs/notes/canvas.md` | Layout grid, static canvas hook (in-canvas dark theme), element pipeline (stages, hidden = not selectable) |
| `docs/notes/tracing.md` | Path tracing |
| `docs/notes/drafts.md` | Drafts / future state: delta in the file, draft tabs (own undo), Diff view, conflicts, Apply = one step + named version, Drafts dialog, Ask box Propose as draft, MCP create_draft / diff_draft / apply_draft / discard_draft |
| `docs/notes/actions.md` | Click actions / hotspots: `mydrawAction` model, On click row, ⌘-click, export stage (layer / rule groups, hot rects), HTML runtime, presentation, MCP `action`, draw.io links |
| `docs/notes/components.md` | Components (linked instances): model, sync + overrides, Edit component mode, This drawing tab, MCP |
| `docs/notes/master.md` | Master page: title block on every frame (a component flagged master), anchor, fields, sync on frame changes, exports, dialog, MCP set_master |
| `docs/notes/layers.md` | Layers and tags: model, pipeline stage (hidden / locked), active layer, Layers panel, tag chips + filter, exports `layers` / CLI `--layers`, draw.io layers, MCP list_layers / set_layer |
| `docs/notes/zones.md` | Zones by hand: Zone tool (toolbar, draw by drag), membership sync when shapes move in / out, zone commands (kind, fit, select contents, rename, remove, around selection), collapsible zones (fold / unfold, chevron, fold_zone), swimlanes (pools / lanes, create_swimlanes, draw.io pools) |
| `docs/notes/sketch.md` | Sketch cleanup: shape recognition of pen strokes (shared/shapeRecognize.ts, stroke fixtures), Clean up sketch, bound arrows, recognise while drawing, MCP clean_up_sketch |
| `docs/notes/tables.md` | Table element: model, cells as elements, syncTables, cell keys / border drag / paste, context menu, MCP add_table / update_table, exports, draw.io |
| `docs/notes/flows.md` | Flows / story playback: model, playback stage, Flows panel, presentation + HTML step player, MCP |
| `docs/notes/export.md` | Export formats, auto-export, PDF/PPTX/draw.io writer + reader, headless CLI |
| `docs/notes/fonts.md` | Extra fonts, Excalidraw's font registry, catalog downloads, fonts embedded in drawings |
| `docs/notes/packaging.md` | Packaging, bundled command + MCP, Set up window, install.sh, proxy, versions, updater, release, verify-package |
| `docs/notes/windows.md` | Windows x64 build: plan and status, what is Mac-only (packaging, setup, updater, release, tests), order of work, decisions |
| `docs/notes/models.md` | Which Claude model for which work, cost, project risks |

When you add or change a feature, update its notes file (or add a new one and a row here), not this file.

## Architecture
- `app/src/boot.ts` (`app/dist/boot.cjs`, package.json `main`): requires `cli.cjs` when `MYDRAW_CLI_ARGS` is set, else `main.cjs` (a packaged app can only start through its own entry). See `docs/notes/packaging.md`.
- `app/src/main.ts`: Electron main. Serves `web/dist` over the privileged `app://mydraw` scheme (prod) or loads `MYDRAW_DEV_URL` (dev). All file I/O, dialogs, menus, settings and the crash-recovery folder live here. The renderer may only write to paths the user opened or picked (`allowedPaths`).
- `app/src/cli.ts`: the headless `mydraw` CLI main process (see `docs/notes/export.md`). `app/src/pdf.ts`: PDF printing for both.
- `app/src/preload.ts`: exposes `window.mydraw` (typed by `MydrawBridge` in `shared/types.ts`). Context isolation + sandbox on; add new IPC here and in `shared/types.ts` together.
- `web/src/App.tsx`: tabs, save/autosave, recovery, file-watch conflicts, close flow. One mounted `<Excalidraw>` per tab (hidden when inactive) so each keeps its own undo history. Latest state is read through refs (`tabsRef`, `settingsRef`, `apis`) because callbacks come from Excalidraw, IPC and timers.
- `shared/`: pure logic (no DOM, no Electron), unit-tested in `tests/` with vitest. Put new logic there when it can be pure.
- Agent control: Claude Code → `mcp/src/index.ts` (stdio MCP server) → HTTP `127.0.0.1` → `app/src/control.ts` → `app/src/agent.ts` (main) → IPC → `web/src/agent/executor.ts` (renderer). One MCP call = one undo step. Details: `docs/notes/agent.md`.
- Dirty tracking: `sceneHash` (element versions + count + background) compared with a per-tab baseline set on first `onChange` after load, after save, and after reload.
- Drawing style (Clean/Sketch) sets `currentItem*` app state only; it never edits existing elements. Shown and switched by the tab bar's `.md-style-switch [data-drawing-style]` (`TabBar` props `drawingStyle` / `onDrawingStyle`), besides the menus and palette.
- Fonts: `EXCALIDRAW_ASSET_PATH` is set by the classic script `web/public/asset-path.js`, loaded before the module entry, so Excalidraw's own fonts come from the app and not the CSP-blocked CDN.

## Gotchas (all areas)
- **Stale code**: a running app keeps the web UI and main process it started with, and the MCP server its own file. After `npm run build`, restart the app before judging a fix (the MCP server adds a `WARNING:` to tool results when it notices).
- **MCP changes**: tools and schemas live only in `mcp/src/index.ts`; handlers are `case`s in `web/src/agent/executor.ts` and `app/src/agent.ts`. A new agent parameter needs the zod schema + description, the MCP `instructions` for a new capability, and a `VERSION` bump.
- Excalidraw handles keyboard shortcuts only while its canvas has focus (tests click the canvas first; after closing the palette we focus `[data-md-tab=<id>] .excalidraw`). The first `.excalidraw` in the DOM may belong to a hidden tab: tests use `.md-drawing:not([style*="display: none"]) .excalidraw`.
- Excalidraw's undo does not track `customData`. Excalidraw 0.18 records selection changes in undo history.
- `CaptureUpdateAction.EVENTUALLY` merges into the *previous* committed change. Live previews use `NEVER`, then restore and commit once with `IMMEDIATELY` (one undo step).
- Syncs that run after a commit (onChange / timer: zone membership, swimlanes, rules, layers, master, stamps) use `AFTER_COMMIT` (`web/src/afterCommit.ts`, = `NEVER`), not `EVENTUALLY`: an `EVENTUALLY` change leaves elements ahead of Excalidraw's undo snapshot and later `IMMEDIATELY` commits silently drop them from undo. `EVENTUALLY` only for changes made during a gesture (zone follow).
- When swapping an image's `fileId`, call `updateScene` first and `addFiles` after; Excalidraw only starts loading images for files added while an element references them.
- `newElementWith` ignores `customData: undefined`: helpers that remove a key always return an object.
- SVG files must have numeric width/height (`ensureSvgSize`). Detect SVGs by data URL, not mimeType (icons use `image/svg+xml;mydraw=truecolor`).
- The disk is case-insensitive: never name a logic file like a component in the same folder (`textSearch.ts` vs `FindReplace.tsx`).
- Sibling overlays must not share a React `key` (`key={activeId}` twice duplicated DOM); use distinct keys (`tip-${activeId}`).
- Toolbars cover the top ~250 px of the canvas in tests: put shapes at y >= 300. Autosave keeps rewriting files of open tabs: tests that need a file as it was copy it first.
- Console "font-src" CSP errors for `esm.sh` are expected: Excalidraw lists a CDN fallback after our local fonts.

## Conventions
- **Excalidraw upgrades**: follow `EXCALIDRAW-UPGRADE.md` (procedure + every internal mydraw relies on, with where it lives in Excalidraw and how it is tested). When you add code that depends on Excalidraw internals (DOM classes, test ids, renderer behaviour, undocumented API quirks), add a row there. Per-element drawing goes through the element pipeline (`docs/notes/canvas.md`), not a new patch.
- Excalidraw is pinned to `0.18.1`. Import types from `@excalidraw/excalidraw/types` and `@excalidraw/excalidraw/element/types`.
- `process.env.IS_PREACT` must stay defined as `"false"` in `vite.config.ts`.
- Fonts are copied from the package into `web/public/fonts` by `scripts/build-app.mjs` (gitignored).
- Edit menu: undo/redo/select-all use `registerAccelerator: false` so the keys reach Excalidraw.
- No browser `alert/confirm`; use the main-process dialogs (`askUnsaved`) or in-app banners/toasts.
- mydraw's own keyboard shortcuts are written only in `shared/shortcuts.ts`; the README table is checked against it.
- Every download in main goes through `proxyFetch` (`app/src/netFetch.ts`), never Node's global `fetch` (it ignores the macOS proxy).
- Every npm package is a devDependency (everything is bundled); keep it that way.

## Branches
Develop and push on `main` only. Don't create feature branches (local or on origin); commit straight to `main` and `git push origin main`.

## Checks before committing
`npm run typecheck && npm test && npm run smoke` (`npm run build` also builds the MCP server); packaging changes also `npm run package && npm run verify-package`

The smoke test runs the built app with `MYDRAW_TEST=1`, a temp `MYDRAW_USER_DATA` and a temp `MYDRAW_LIBRARY`, and uses the test-only `window.__mydrawTest` hook (`web/src/App.tsx`). Extend it when adding features. A run takes about 3 minutes and ends with its slowest steps (and, on failure, the step that was running). The test app never outlives the run: a watchdog per launch kills it when the test process dies, even by SIGKILL, and a run first kills copies listed in `$TMPDIR/mydraw-smoke.pids`. In checks, compare text or booleans, never Playwright handles: a failed `assert.equal` on a handle makes Node format its whole object graph (gigabytes).
