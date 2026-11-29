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
11. **Layouts and pins on a real diagram.** Smoke checks positions, not looks. Still to do: try each Layout (panel section, menu, palette) on a real diagram with zones, pin a few nodes, and check the results read well and pinned nodes stay put. Flow right / Flow down on boxes without arrows were checked by hand on 2026-11-29 (that found the column/row swap, now fixed).
12. **Live infrastructure sources.** Smoke imports a compose file only. Still to do: Import → Infrastructure against the real homelab: Docker on this Mac, Portainer (self-signed certificate), Proxmox (an API token), and `kubectl` if a cluster is around; then Refresh imported infrastructure after stopping a container. Check icons (needs the Dashboard Icons / Kubernetes packs), that the token is remembered, and that it never appears in the saved file.
13. **Live data from a URL and a cron-written CSV.** Smoke edits a local CSV. Still to do: a data source from an http(s) URL (interval refresh) and a CSV rewritten by a script (`mv` over the file), with a rule and status dots, left running for a while.
14. **Diagram-as-code pane by hand.** Smoke types whole replacements. Still to do: type in the pane character by character on a bigger diagram (homelab fixture): no lost keystrokes, the canvas keeps up, the line marker follows the selection, and Mermaid mode round-trips.
