# Windows build

Windows x64 (10/11): an NSIS installer that installs per user, updates itself from GitHub releases
and sets up the `mydraw` command and Claude Code like the Mac app. Built and tested only on GitHub
Actions (no Windows machine in development). Not Windows on ARM, not Intel Mac.

## Files
| What | Where |
|---|---|
| OS seam (main) | `app/src/platform/types.ts` (interface), `mac.ts`, `win.ts`, `index.ts` (`platform` for the running OS) |
| Pure, both OSes | `shared/platform.ts` (paths, PATH lists, claude candidates, npm shim, MCP spec, installer names, `isAbsolutePath`), `shared/winRegistry.ts` (`parseRegValue`, `expandWinEnv`), `shared/update.ts` (`parseRelease(json, platform)`, `cannotUpdateHereWin`, `winInstallerArgs`), `shared/setup.ts` (`claudeStateOf(entry, spec)`, `mcpAddArgs(spec)`, `SetupStatus.platform`), `shared/shortcuts.ts` (`typesCharacter`, `menuMayRegister`) |
| Tests | `tests/platform.test.ts`, Windows cases in `tests/setup.test.ts`, `tests/update.test.ts`, `tests/links.test.ts`, `tests/shortcuts.test.ts` |
| Build | `electron-builder.yml` `win` + `nsis`, `npm run package:win`, `packaging/mydraw.cmd`, `.gitattributes` (LF; CRLF for `*.cmd`/`*.bat`) |
| Checks | `scripts/verify-package-win.mjs` (`npm run verify-package:win`), smoke (`scripts/smoke.mjs`, Windows branches marked `win32`) |
| CI | `.github/workflows/windows.yml` (every push to main), `.github/workflows/release-windows.yml` (tags `v*`) |

## Layout of an install
| | Mac | Windows |
|---|---|---|
| app root | `/Applications/mydraw.app` | `%LOCALAPPDATA%\Programs\mydraw` (NSIS `oneClick`, `perMachine: false`, no admin) |
| exe | `<root>/Contents/MacOS/mydraw` | `<root>\mydraw.exe` |
| resources | `<root>/Contents/Resources` | `<root>\resources` |
| command | `bin/mydraw` (sh) | `bin\mydraw.cmd`: `setlocal`, `ELECTRON_RUN_AS_NODE=1`, `"%~dp0..\..\mydraw.exe" "%~dp0mydraw.mjs" %*` |
| userData | `~/Library/Application Support/mydraw` | `%APPDATA%\mydraw` (`defaultUserData`, also used by the MCP server) |
| installer | `mydraw-<v>-arm64.dmg` | `mydraw-<v>-x64-setup.exe` (+ `.sha256` for both) |

Icon: electron-builder makes the .ico from `assets/icon.png`. Shortcuts: desktop + Start menu. App data
kept on uninstall. `.excalidraw` / `.drawio` associations come from `fileAssociations`.

## Set up window (`win.ts`)
- No Applications step: `location` is ok (installed) or dev; `SetupDialog` hides the row when `platform === "win"`.
- **Command**: `<root>\resources\bin` added to the user PATH in `HKCU\Environment` (read with `reg query`, written with `reg add` keeping REG_EXPAND_SZ, then a .NET SetEnvironmentVariable set/clear on a dummy variable broadcasts WM_SETTINGCHANGE). No copy: updates install into the same folder. `installed` = on the registry user PATH; `onPath` false = this process's PATH is older ("open a new terminal"). Remove takes every spelling of the entry out.
- **Claude Code**: `claude mcp add --scope user mydraw -e ELECTRON_RUN_AS_NODE=1 -- <root>\mydraw.exe <root>\resources\bin\mydraw.mjs mcp` (Claude Code can't start a .cmd directly; `-e` goes after the name because it takes several values). `claudeStateOf` compares command, args and env.
- **Finding claude**: this process's PATH + the registry user PATH (so a claude installed after mydraw started is found), `claude.exe` then `claude.cmd` per folder, then `%USERPROFILE%\.local\bin\claude.exe`, `%APPDATA%\npm\claude.cmd`, `~\.bun\bin\claude.exe`.
- **Running claude** (`claudeLaunch`): an npm `.cmd` shim is resolved (`npmShimTarget`) to the `.js` it runs (with the shim's `node.exe` or `node` on PATH) or the `.exe`; cmd.exe can't carry Ask Claude's multi-line arguments. `windowsHide`, `killTree` = `taskkill /T /F`. `withPath` replaces `Path` in any case.
- Test overrides: `MYDRAW_SETUP_HOME`, `MYDRAW_CLAUDE`, `MYDRAW_USER_PATH_FILE` (a file instead of the registry value).

## Updates (`win.ts` + `updater.ts`)
`parseRelease(json, "win")` wants `mydraw-<v>-x64-setup.exe` + `.sha256` on the latest release (a
release without them is not offered on Windows). Only an NSIS install updates itself (`Uninstall
mydraw.exe` next to the exe). The verified installer is kept in `<userData>\update\` until quit,
then started detached with `/S` (and `--force-run` after **Restart now**): it closes what is left of
the app, installs over the same folder and starts the new version. `cleanUpUpdate` removes the
folder at the next start.

## CI
- `windows.yml` job **build**: `npm ci`, typecheck, unit tests, `package:win`, `.sha256`, a second installer of the same build as the next patch version (`-c.extraMetadata.version`, `release-next/`), `verify-package:win` with `MYDRAW_NEXT_INSTALLER`, artifact `mydraw-windows-x64` (14 days). Job **smoke**: `npm run smoke`; on failure artifact `smoke-screenshots` (`failure.png` = the window when it failed).
- `verify-package:win` installs for the runner's user: unpacked contents (no Mac wrapper, CRLF wrapper), silent install, exe version, the bundled MCP server started like Claude Code starts it, Set up (command via `MYDRAW_USER_PATH_FILE`, Claude Code via a fake npm-style `claude.cmd`), a real in-app update to the next version (exe version changes), `mydraw --version` / export / convert through `mydraw.cmd` with the app closed.
- `release-windows.yml`: on a pushed `v*` tag (or by hand with `-f tag=vX.Y.Z`), checks package.json matches the tag, builds, verifies, waits for the release to exist, `gh release upload --clobber`. `npm run release` follows it and only warns on failure (RELEASING.md).
- Follow runs: `gh run watch <id>`, `gh run view <id> --log-failed`, screenshots: `gh run download <id> -n smoke-screenshots`.

## Smoke on Windows
Same script; Windows-specific bits: `ControlOrMeta` for ⌘ keys, the watchdog is a Node process,
test-app check through CIM, no xmllint, no POSIX mode checks, the fake claude reached through an
npm-style `fake-claude.cmd`, Chromium switches `--disable-features=CalculateNativeWinOcclusion
--disable-backgrounding-occluded-windows`, the hidden test window is shown and focused (Windows paints
no frames for a hidden window: screenshots would hang), `OPTION` = "Alt". Skipped on Windows: the
quick connect key rebinding checks (Mac keys; Windows defaults are unit-tested), and the zone title
font size while typing (focusing the number box ends the editing without the title selected there).
`SMOKE_DEBUG=1` prints the fine-tune popover state.

## Windows bugs found and fixed on the way
- `vite.config.ts` built the Excalidraw patch paths with `path.join` (backslashes), which never matched Vite's ids: the whole element pipeline was silently missing on Windows. Paths use `/` now and a production build fails if the patch did not run.
- Settings kept only POSIX absolute paths (`autoExport`, `libraryPath`): `isAbsolutePath`.
- Drill-down links resolve `C:\` paths and write relative links with `/` (`shared/links.ts`).
- `bin/mydraw.mjs` waited for the Electron child's pipes to close; on Windows a helper keeps them open, so it ends 1.5 s after `exit`. It also pipes the child's stdout (a GUI exe doesn't write to an inherited console).
- AltGr (= Ctrl+Alt) typing was taken as Ctrl+Alt shortcuts (`e.code`): `typesCharacter` lets characters like € and ł through; the Windows menu doesn't register Ctrl+Alt accelerators (`menuMayRegister`), the renderer handles Ctrl+Alt+S there.

## Decisions
- x64 only, unsigned (SmartScreen: More info → Run anyway, in README and the release notes). Signing later: Azure Trusted Signing (~$10/month) or a certificate; ask before buying or setting it up.
- Built and tested only on GitHub Actions; same versions and CHANGELOG as the Mac; one GitHub release carries both installers.
- Someone tries it by hand on a real Windows PC before the first public Windows release (TESTING.md).

## Not checked by CI (by hand on a real PC)
SmartScreen flow, Start menu / desktop shortcuts and file associations, the PATH broadcast reaching a
new terminal, a real Claude Code (`claude.exe`) registration and `/mcp` in Claude Code, Alt-click quick
connect vs. the menu bar's Alt key, AltGr typing on a German / Polish layout, high-DPI scaling, the
system proxy, printing.
