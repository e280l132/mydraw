# Testing mydraw

Automated checks, and the manual checks that still have no test. Release steps are in `RELEASING.md`.

## Automated

Before every commit:

```bash
npm run typecheck && npm test && npm run smoke
```

- `npm test`: vitest unit tests in `tests/`.
- `npm run smoke`: runs the built app with `MYDRAW_TEST=1` and drives it end to end (editor, MCP, exports, CLI, Ask Claude with a fake `claude`).
- Packaging changes also need `npm run package && npm run verify-package`.

## Manual checks still open

These are not covered by the smoke test. Tick them off as they are done.

1. **Quit and reopen by hand.** Draw, save, quit, reopen. Smoke covers save, autosave, reload and crash recovery, but not a manual quit and relaunch.
2. **Open every export in its own app.** Smoke checks PNG, JPG, SVG, WebP, Mermaid, CSV, Markdown, HTML, PDF, PPTX and draw.io by file signature and structure. Still to do: open each in Preview, a browser, Keynote and draw.io.
3. **Real stencil searches.** Smoke uses a fake pack. Still to do: search "ec2" and "cloud run" against the real packs.
4. **Library persistence.** Still to do: new tab after relaunch, a second tab, reinstall, and whether a deleted stencil still renders in an old drawing.
5. **Swatch persistence.** Still to do: a colour picked in a drawing survives restart.
6. **`mydraw` registration.** Check `claude mcp list`. After installing the app, Set up → Connect Claude Code should offer to replace the checkout entry.
7. **Live Ask Claude run.** Smoke uses a fake `claude`. Still to do: a real Claude Code run with the AWS three-tier prompt.
8. **Hand edits while Claude works.** Still to do: edit by hand while Claude adds shapes, and check the edits are kept.
9. **Installed app update from GitHub.** Still to do: install an older release by hand, then check Help → Check for Updates offers the newer one. (`verify-package` covers the swap against a fake server.)
10. **Install by hand.** Still to do: install to /Applications and launch by double-click in Finder.
11. **Layouts and pins on a real diagram.** Smoke checks positions, not looks. Still to do: try each Layout (panel section, menu, palette) on a real diagram with zones, pin a few nodes, and check the results read well and pinned nodes stay put. Also drag a pinned node by hand, with and without other shapes selected, and nudge it with the arrow keys: it must not move (smoke checks one plain rectangle). Flow right / Flow down on boxes without arrows were checked by hand on 2026-11-29 (that found the column/row swap, now fixed).
12. **Live infrastructure sources.** Checked 2026-11-29 with the new build against the real homelab (scripted, temporary user data): Portainer with a self-signed certificate and an API token: 39 containers in 23 compose projects, the "keep status live" source matched 39/39; refresh without the token worked (remembered, encrypted), the token is not in the saved file. This found and fixed: the live status source dropped the self-signed setting, and many separate projects were laid out in one long row (now packed as a block). Proxmox from its real `/cluster/resources` (exported over SSH): host zone, LXC, storage. The Docker source through its real CLI path (`docker ps -aq` + `docker inspect`, run on the Docker host over SSH by a `MYDRAW_DOCKER` wrapper): 39 containers in 23 projects, live status 39/39. Icons with the Dashboard Icons, Kubernetes and AWS packs installed in a temporary library: 17 of the 39 containers got their app's logo (the rest stay boxes, with a warning each; "jackett" matched a jacket picture), the Kubernetes fixture got 6/6 Kubernetes icons, the Terraform fixture 2/2 AWS icons.
13. **Live data from a URL and a cron-written CSV.** Checked 2026-11-29: an http URL polled every 10 s picked up a change after 10 s (rule fill, label placeholder, status dot); a CSV replaced with `mv` three times was followed each time.
14. **Diagram-as-code pane by hand.** Checked 2026-11-29 (Playwright, real key presses 35 ms apart) on a 16-node, 2-zone diagram: 22 keys, none lost; the node appeared; all 16 nodes kept their places, including one moved by hand; the line marker followed the canvas selection; Mermaid showed 15 arrows and 2 subgraphs. Still to do: a long session typing by hand.
15. **Path tracing on the real homelab diagram.** Smoke uses a four-node chain. Still to do: on the homelab drawing (zones, icon nodes, arrows into zones), trace a NAS / database down and a client up, try depth 1 / 2 / All and the kind chips, Trace path between two hosts, check the dimming and outlines read well (light and dark), and Export trace to PNG.
16. **Arrow end labels on a real network diagram.** Smoke uses two boxes. Still to do: on a real network diagram (switches, firewall, elbow arrows into zones), add port labels at both ends of several links, drag nodes around, run Tidy / Re-layout, check the labels stay beside their ends and readable, double-click one to edit it, and check the draw.io export opens in draw.io with the labels at the ends.
17. **Line jumps on a busy real diagram.** Smoke checks two crossing arrows by SVG structure. Still to do: on a busy real diagram (elbow arrows crossing each other and zone outlines), turn on Arc and then Gap for all arrows; check light and dark mode, zoomed far in and out, while dragging a crossing arrow, and in PNG / SVG / PDF exports and Copy as PNG, that the hop sits on the crossing, nothing else is cut, and rough (Sketch) arrows look acceptable.
18. **Components by hand.** Smoke drives create / place / Edit mode (recolor via the agent) / detach / update_component. Still to do by hand: resize an instance from a corner handle and check it stays in proportion and the next Done keeps that size; edit a component in Edit mode with real mouse edits (move a member, add a shape, change a label inside it) and check every copy, including one in a zone and one with arrows; Cancel; undo after Done (the instances go back, the definition keeps its new version); drag a component from This drawing onto the canvas; Save to My Stencils and insert that stencil (not linked).
19. **Tables by hand.** Smoke drives insert, typing + Tab, a long cell, Insert column right from the right-click menu, a TSV paste, undo, SVG / Markdown / draw.io exports and build_diagram tables. Still to do by hand: drag a column and a row border (cursor, guide line, Esc cancels, one undo step); Enter, ⇧Tab and the arrow keys at the edges of a cell's text; Tab past the last cell (adds a row); ⇧Enter line break; paste a range copied from Numbers / Excel / Google Sheets into a selected cell (fills and grows); highlight cells by dragging and ⇧-click (and that a drag inside an entered table never moves a cell out), Delete 2 rows / columns from a highlighted block; Colors & styles on cells: Any color…, shades, the eyedropper and style brush on cells, Text target, Excalidraw's font family incl. an added font and alignment (the row should regrow / shrink), all surviving header row on / off; resize the whole table from a corner (it scales, fonts too); duplicate a table (⌘D, Alt-drag) and edit the copy; open the exported .drawio in draw.io itself and check it is a real table there; a native draw.io table opens as a table.
20. **Zones by hand.** Smoke drives the toolbar picker, a drag, title typing, a drag in / out, kind / fit / select contents / remove + undo and Put in a zone. Still to do by hand: draw a zone inside another (it nests: moving the outer one moves it), draw a zone over a group, an icon node and a table (each joins whole), resize a zone with a corner handle over and away from shapes, drag a shape from one zone straight into a sibling, paste / duplicate shapes into a zone, undo right after each of those (one step, membership back too), Esc while the Zone tool is armed, change kind on a renamed zone (its name stays), and check dark mode and a Sketch-style drawing.
