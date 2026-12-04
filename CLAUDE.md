# mydraw — notes for agents

Checks + manual tests: `TESTING.md`. Release: `RELEASING.md`. Excalidraw internals we rely on: `EXCALIDRAW-UPGRADE.md`.

## Feature notes
Read the matching `docs/notes/<file>` before changing a feature (files, `customData` keys, selectors, settings, smoke steps). When you add or change a feature, update its notes file (or add one + a row here), not this file.

| File | Covers |
|---|---|
| `agent.md` | MCP path, registering, stale builds, tool list, driving mydraw |
| `ask-claude.md` | Ask Claude box, activity flashes / Follow, Document this diagram |
| `diagrams.md` | build_diagram, ELK, zones, grid, rebuild, steps / views, legend, quality + tidy, looks, roles |
| `arrows.md` | Routing (⌘-link, route_around), align/distribute, Tidy / Auto layout, end labels, line jumps |
| `pin-layout.md` | Pins, Layout commands, select by type, same size, Edit style, spellcheck |
| `stencils.md` | Stencil library, icon packs, draw.io libraries, recolor, hand-drawn icons, dark mode SVG, templates |
| `styles.md` | Colors, presets, themes, style panel, shadows, fills, gradients, dashes, hatches, Clean/Sketch |
| `ease-of-use.md` | Shortcuts, help, menus, palette, style brush, find & replace, pages, links, quick connect, lint |
| `data.md` | Properties, inventory, import, scale, guides, minimap, versions, presentation, rules, badges, live data, infra, diagram as code |
| `drawings.md` | Drawing meta, per-drawing palette, history ids, .excalidrawlib, clipboard, previews, dirty tracking |
| `canvas.md` | Layout grid, static canvas hook, element pipeline |
| `tracing.md` | Path tracing |
| `drafts.md` | Drafts: delta, draft tabs, Diff, conflicts, Apply, MCP drafts |
| `actions.md` | Click actions / hotspots, export stage, HTML runtime, MCP `action` |
| `components.md` | Components (linked instances), overrides, Edit component |
| `master.md` | Master page / title block, MCP set_master |
| `layers.md` | Layers and tags, pipeline stage, panel, exports, MCP |
| `zones.md` | Zone tool, membership sync, zone commands, folding, swimlanes |
| `sketch.md` | Sketch cleanup (shape recognition), MCP clean_up_sketch |
| `tables.md` | Table element, cells, syncTables, MCP tables |
| `flows.md` | Flows / story playback |
| `export.md` | Export formats, auto-export, Print, PDF/PPTX/draw.io, headless CLI |
| `fonts.md` | Extra fonts, font registry, catalog, embedded fonts, Excalidraw asset path |
| `packaging.md` | Packaging, command + MCP, Set up window, install.sh, updater, release, verify-package |
| `windows.md` | Windows x64 build: plan, status, Mac-only parts, decisions |
| `models.md` | Which Claude model for which work, cost, risks |

## Architecture
- `app/src/boot.ts` (package.json `main`): loads `cli.cjs` when `MYDRAW_CLI_ARGS` is set, else `main.cjs`.
- `app/src/main.ts`: Electron main. Serves `web/dist` over `app://mydraw` (dev: `MYDRAW_DEV_URL`). All file I/O, dialogs, menus, settings, crash recovery. Renderer may only write paths the user opened or picked (`allowedPaths`).
- `app/src/cli.ts`: headless `mydraw` CLI. `app/src/pdf.ts`: PDF + printing for both.
- `app/src/preload.ts`: `window.mydraw`, typed by `MydrawBridge` in `shared/types.ts`; add IPC in both together.
- `web/src/App.tsx`: tabs, save/autosave, recovery, file-watch conflicts, close flow. One `<Excalidraw>` per tab (own undo). Read latest state through refs (`tabsRef`, `settingsRef`, `apis`).
- `shared/`: pure logic (no DOM/Electron), vitest in `tests/`. Put logic there when it can be pure.
- Agent: Claude Code → `mcp/src/index.ts` → HTTP 127.0.0.1 → `app/src/control.ts` → `app/src/agent.ts` → IPC → `web/src/agent/executor.ts`. One MCP call = one undo step.

## Gotchas
- **Stale code**: a running app keeps the code it started with. After `npm run build`, restart the app before judging a fix.
- **MCP changes**: tools/schemas only in `mcp/src/index.ts`; handlers in `executor.ts` and `agent.ts`. New parameter = zod schema + description; new capability = MCP `instructions`; bump `VERSION`.
- Excalidraw handles keys only while its canvas has focus. Its undo ignores `customData` and records selection changes.
- Undo: `EVENTUALLY` merges into the *previous* change. Live previews use `NEVER`, then commit once with `IMMEDIATELY`. Post-commit syncs (zones, lanes, rules, layers, master, stamps) use `AFTER_COMMIT` (`web/src/afterCommit.ts`), never `EVENTUALLY` (later commits would drop them from undo); `EVENTUALLY` only during a gesture.
- Swapping an image's `fileId`: `updateScene` first, `addFiles` after.
- `newElementWith` ignores `customData: undefined`: key-removing helpers return an object.
- SVGs need numeric width/height (`ensureSvgSize`); detect by data URL, not mimeType.
- Case-insensitive disk: never name a logic file like a component in the same folder.
- Sibling overlays must not share a React `key`.

## Conventions
- Excalidraw pinned to `0.18.1`; types from `@excalidraw/excalidraw/types` and `.../element/types`. Code relying on Excalidraw internals gets a row in `EXCALIDRAW-UPGRADE.md`; per-element drawing goes through the element pipeline (`canvas.md`).
- `process.env.IS_PREACT` stays `"false"` in `vite.config.ts`.
- Edit menu undo/redo/select-all use `registerAccelerator: false`.
- No browser `alert/confirm`: main-process dialogs or in-app banners/toasts.
- Shortcuts only in `shared/shortcuts.ts` (README table is checked against it).
- Downloads in main use `proxyFetch` (`app/src/netFetch.ts`), never global `fetch`.
- Every npm package is a devDependency.
- Commit and push on `main` only; no feature branches.

## Before committing
`npm run typecheck && npm test && npm run smoke` (~3 min; see `TESTING.md` for smoke rules). Packaging changes also `npm run package && npm run verify-package`.
