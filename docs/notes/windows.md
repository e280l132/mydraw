# Windows build (in progress)

Goal: a full Windows x64 build that installs, updates itself and sets up the `mydraw` command and
Claude Code like the Mac app, and that stays working (CI on every push). Not Windows on ARM, not
Intel Mac. Update this file into normal notes (files, keys, smoke steps) as the work lands.

## What already works on Windows (checked 2026-12-04)
- Renderer: no Mac-only code. Shortcuts accept Ctrl (`e.metaKey || e.ctrlKey`, `IS_MAC_PLATFORM`,
  `formatShortcut` writes Ctrl+Alt+P), file paths split on `[\\/]`.
- `app/src/menu.ts` already builds a non-Mac menu (File → Quit, Help → Check for Updates).
- `app/src/spellcheck.ts` already has the non-Mac branch (languages).
- Downloads go through `proxyFetch` (Electron net, system proxy on Windows too).

## Mac-only today (about 1,600 lines) and what each needs
| Area | Today (Mac) | Windows |
|---|---|---|
| Packaging `electron-builder.yml` | dmg, arm64, ad-hoc signature, `packaging/mydraw` shell wrapper | `win: nsis` x64, per-user install (`oneClick: false`? or oneClick per-user, no admin), `artifactName: mydraw-${version}-x64-setup.${ext}`, icon `.ico` (scripts/make-icon.mjs), a `mydraw.cmd` wrapper next to `bin/mydraw.mjs` |
| Build | `npm run package` on the Mac | electron-builder can't make a proper NSIS installer on macOS (rcedit/wine): build on GitHub Actions `windows-latest` |
| Install | `install.sh` (curl, quarantine, /Applications, ~/.local/bin link) | the NSIS installer is the install; README section "Install on Windows" (SmartScreen: More info → Run anyway while unsigned) |
| Set up window `app/src/setup.ts`, `shared/setup.ts` | location (Applications / translocation), command = symlink in ~/.local/bin, claude via login shell PATH (`$SHELL -ilc`) | location step: always ok on Windows (state "ok", hide the row). Command: `%LOCALAPPDATA%\mydraw\bin\mydraw.cmd` (copy, not symlink) + add that folder to the user PATH (HKCU\Environment via `reg` or PowerShell, broadcast WM_SETTINGCHANGE / tell the user to open a new terminal). findClaude: `where claude`, `%USERPROFILE%\.local\bin\claude.exe`, npm global (`%APPDATA%\npm\claude.cmd`). Claude Code registration: `claude mcp add --scope user -e ELECTRON_RUN_AS_NODE=1 mydraw -- "<install>\mydraw.exe" "<install>\resources\bin\mydraw.mjs" mcp` (check how claude runs .cmd vs .exe on Windows) |
| Command `packaging/mydraw` | sh: readlink, `ELECTRON_RUN_AS_NODE=1 Contents/MacOS/mydraw bin/mydraw.mjs` | `mydraw.cmd`: `set ELECTRON_RUN_AS_NODE=1` then `"%~dp0..\..\mydraw.exe" "%~dp0mydraw.mjs" %*` (paths relative to resources\bin) |
| Updater `app/src/updater.ts`, `shared/update.ts` | download DMG + .sha256, hdiutil attach, ditto, xattr, swap bundle on quit | download `-setup.exe` + .sha256, verify, run it silently (`/S`, per-user) on quit / Restart now, relaunch. Asset name per platform in `shared/update.ts` (unit tests) |
| Release `scripts/release.mjs`, `RELEASING.md` | builds DMG locally, gh release create | Mac release as now; a GitHub Actions workflow on the `v*` tag builds the Windows installer + .sha256 and uploads them to the same release (`gh release upload`). The release script waits for / reports it. Update notes come from the same CHANGELOG section |
| Tests | `scripts/smoke.mjs` (Playwright `_electron`), `scripts/verify-package.mjs` (hdiutil, codesign, plist) | smoke on `windows-latest` in CI (Playwright works; `ControlOrMeta` already used as MOD; replace POSIX-only bits: `/bin/sh` watchdog -> `taskkill` or a node child, `xmllint`, `ps`, fake claude shebang -> `node fake.mjs`). verify-package: a Windows variant (install silently into a temp dir, run `mydraw --version`, MCP handshake, update from a fake release) |
| Shortcuts | ⌥ combos | Ctrl+Alt+<key> = AltGr on many European layouts (types characters, e.g. AltGr+E = €): review every Ctrl+Alt shortcut in `shared/shortcuts.ts` and the capture keydown in App.tsx; lone Alt opens the menu bar |
| Fonts, paths | `~/Documents/mydraw/Library`, `~/Library/Application Support/mydraw` | `app.getPath("documents")` / `userData` already; check every hard-coded `~/` and `/` in main and the CLI |

## Platform seam (landed)
- `app/src/platform/types.ts` = what main needs from the OS; `mac.ts` (code moved from setup.ts / updater.ts unchanged), `win.ts`; `index.ts` exports `platform` for the running OS. Used by `setup.ts` (location, command, claude), `updater.ts` (cannotUpdate, stageUpdate, applyUpdate on will-quit, cleanUpUpdate at start), `askClaude.ts` (claudeLaunch, killTree), `infraSources.ts` (toolPath, withPath).
- Pure, tested for both OSes: `shared/platform.ts` (`tests/platform.test.ts`): app root from exe, exe/resources/command paths, default userData (MCP server: `%APPDATA%\mydraw` on Windows), PATH lists (`onPath`, `addPathEntry`, `removePathEntry`; Windows = `;`, any case), `claudeCandidates`, `npmShimTarget` (npm `.cmd` shim -> the .js run with node or the .exe: Node can't spawn a .cmd without cmd.exe, whose quoting can't carry Ask Claude's multi-line args), `mcpServerSpec`, `installerName`. `shared/winRegistry.ts`: `parseRegValue` (`reg query` output), `expandWinEnv`. `shared/update.ts`: `parseRelease(json, platform)` (`assetUrl`), `cannotUpdateHereWin`, `winInstallerArgs`. `shared/setup.ts`: `claudeStateOf(entry, spec)` compares command, args and env; `mcpAddArgs(spec)` puts `-e K=V` after the name (variadic option) and before `--`. `SetupStatus.platform`.
- Windows decisions: the command = `<app>\resources\bin` (holds `mydraw.cmd`) added to the user PATH in `HKCU\Environment` (read with `reg query`, written with `reg add` keeping REG_EXPAND_SZ, then a .NET SetEnvironmentVariable set/clear broadcasts WM_SETTINGCHANGE); no copy, survives updates (same folder). Claude Code registration = `mydraw.exe` + `ELECTRON_RUN_AS_NODE=1` on `resources\bin\mydraw.mjs mcp` (Claude Code can't start a .cmd directly). No location step (state ok). `findClaude` = process PATH + the registry user PATH (a claude installed after mydraw started is found), then candidates. Test overrides: `MYDRAW_SETUP_HOME`, `MYDRAW_CLAUDE`, `MYDRAW_USER_PATH_FILE` (file instead of the registry value).
- MCP server on Windows: own install = `<root>\resources\mcp\index.js`, launches `<root>\mydraw.exe`.

## Build + CI
- `npm run package:win` = build + `electron-builder --win --x64` -> `release/mydraw-<version>-x64-setup.exe` (NSIS `oneClick`, `perMachine: false`: `%LOCALAPPDATA%\Programs\mydraw`, no admin, desktop + Start menu shortcut, app data kept on uninstall). Icon from `assets/icon.png` (electron-builder makes the .ico). Command wrappers are per platform in `electron-builder.yml` (`mac.extraResources` `packaging/mydraw`, `win.extraResources` `packaging/mydraw.cmd`: `setlocal`, `ELECTRON_RUN_AS_NODE=1`, `"%~dp0..\..\mydraw.exe" "%~dp0mydraw.mjs" %*`). `bin/mydraw.mjs` pipes the Electron child's stdout on Windows (a GUI exe doesn't write to an inherited console).
- `.gitattributes`: LF everywhere, CRLF for `*.cmd` / `*.bat` (Windows checkouts get the same bytes).
- `.github/workflows/windows.yml` (push to main, manual): windows-latest, Node 26, `npm ci`, typecheck, unit tests, `package:win`, `.sha256`, uploads the installer as artifact `mydraw-windows-x64` (14 days). Follow: `gh run watch`, `gh run view --log-failed`.

## Order of work (each step ends green: typecheck, unit tests, Mac smoke)
1. ✅ Platform seam: move Mac-only code behind `app/src/platform/{mac,win}.ts` (setup paths, command install, claude lookup, update apply) with pure parts in `shared/` + unit tests for both platforms. No behaviour change on the Mac.
2. ✅ electron-builder `win` config, icon, `mydraw.cmd`; GitHub Actions workflow `windows.yml`: on push build + `npm test` + typecheck on windows-latest, upload the installer as an artifact.
3. Smoke portable (watchdog, fake claude, xmllint, paths) and run it in that workflow.
4. Set up window on Windows (command + PATH, Claude Code).
5. Updater on Windows + release workflow on tags + RELEASING.md / README "Install on Windows".
6. Shortcut review for AltGr.
7. A Windows verify-package in CI.
Someone tries it by hand on a real Windows PC before the first public Windows release (TESTING.md item).

## Decisions taken
- x64 only, unsigned at first (SmartScreen warning documented; signing later: Azure Trusted Signing ~$10/month or a certificate).
- Windows is built and tested only on GitHub Actions (no Windows machine here).
- Same version numbers and CHANGELOG for both platforms; one GitHub release carries both installers.
