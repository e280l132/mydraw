// Per-platform facts about an installed mydraw (pure, unit-tested in tests/platform.test.ts).
// The main-process side is app/src/platform/{mac,win}.ts; docs/notes/windows.md has the overview.
//
//            Mac                                         Windows (NSIS, per user)
// app root   /Applications/mydraw.app                    %LOCALAPPDATA%\Programs\mydraw
// exe        <root>/Contents/MacOS/mydraw                <root>\mydraw.exe
// resources  <root>/Contents/Resources                   <root>\resources
// command    <resources>/bin/mydraw (sh)                 <resources>\bin\mydraw.cmd
// userData   ~/Library/Application Support/mydraw        %APPDATA%\mydraw
// installer  mydraw-<v>-arm64.dmg                        mydraw-<v>-x64-setup.exe

export type PlatformId = "mac" | "win";

/** An absolute file path on either system (`/…`, `C:\…`, `C:/…`, `\\server\share\…`). */
export const isAbsolutePath = (p: string) => /^(\/|[a-z]:[\\/]|\\\\)/i.test(p);

/** Node's process.platform -> ours (everything that isn't Windows is treated as the Mac). */
export const platformOf = (nodePlatform: string): PlatformId => (nodePlatform === "win32" ? "win" : "mac");

const winJoin = (...parts: string[]) => parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, ""))).join("\\");

/** The installed app's root from the running executable; null when it isn't an installed mydraw. */
export function appRootOfExe(exe: string, platform: PlatformId): string | null {
  if (platform === "win") {
    const m = /^(.*)[\\/]mydraw\.exe$/i.exec(exe);
    return m ? m[1] : null;
  }
  const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe);
  return m ? m[1] : null;
}

export const exeOf = (root: string, platform: PlatformId) => (platform === "win" ? winJoin(root, "mydraw.exe") : `${root}/Contents/MacOS/mydraw`);
export const resourcesOf = (root: string, platform: PlatformId) => (platform === "win" ? winJoin(root, "resources") : `${root}/Contents/Resources`);
/** The `mydraw` command inside an installed app. */
export const appCommand = (root: string, platform: PlatformId) => (platform === "win" ? winJoin(resourcesOf(root, platform), "bin", "mydraw.cmd") : `${root}/Contents/Resources/bin/mydraw`);
/** The folder holding the command: what goes on PATH on Windows. */
export const appCommandDir = (root: string, platform: PlatformId) => (platform === "win" ? winJoin(resourcesOf(root, platform), "bin") : `${root}/Contents/Resources/bin`);

/** Electron's userData folder for the app (the MCP server finds control.json there). */
export function defaultUserData(platform: PlatformId, home: string, env: Record<string, string | undefined>): string {
  if (platform === "win") return winJoin(env.APPDATA || winJoin(home, "AppData", "Roaming"), "mydraw");
  return `${home}/Library/Application Support/mydraw`;
}

// ---------- PATH lists ----------

const normEntry = (p: string, platform: PlatformId) => {
  const t = p.trim().replace(/^"(.*)"$/, "$1");
  return platform === "win" ? t.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase() : t.replace(/\/+$/, "");
};
export const pathSep = (platform: PlatformId) => (platform === "win" ? ";" : ":");

/** Is `dir` on a PATH string? (Windows: `;`, any case, quotes and trailing slashes ignored.) */
export function onPath(pathVar: string, dir: string, platform: PlatformId = "mac"): boolean {
  const want = normEntry(dir, platform);
  return pathVar.split(pathSep(platform)).some((p) => p.trim() && normEntry(p, platform) === want);
}

/** PATH with `dir` appended (unchanged when it is already there). */
export function addPathEntry(pathVar: string, dir: string, platform: PlatformId): string {
  if (onPath(pathVar, dir, platform)) return pathVar;
  const sep = pathSep(platform);
  const trimmed = pathVar.replace(new RegExp(`${sep}+$`), "");
  return trimmed ? `${trimmed}${sep}${dir}` : dir;
}

/** PATH without `dir` (every spelling of it); empty entries elsewhere are kept as they were. */
export function removePathEntry(pathVar: string, dir: string, platform: PlatformId): string {
  const want = normEntry(dir, platform);
  return pathVar
    .split(pathSep(platform))
    .filter((p) => !p.trim() || normEntry(p, platform) !== want)
    .join(pathSep(platform))
    .replace(new RegExp(`${pathSep(platform)}+$`), "");
}

// ---------- Claude Code ----------

/** Where Claude Code's `claude` usually is, besides PATH. */
export function claudeCandidates(home: string, platform: PlatformId = "mac", env: Record<string, string | undefined> = {}): string[] {
  if (platform === "win") {
    const appData = env.APPDATA || winJoin(home, "AppData", "Roaming");
    return [winJoin(home, ".local", "bin", "claude.exe"), winJoin(appData, "npm", "claude.cmd"), winJoin(home, ".bun", "bin", "claude.exe")];
  }
  return [`${home}/.local/bin/claude`, `${home}/.claude/local/claude`, "/opt/homebrew/bin/claude", "/usr/local/bin/claude", `${home}/.npm-global/bin/claude`, `${home}/.bun/bin/claude`];
}

/** File names that run `claude` on a PATH entry, in Windows' PATHEXT order for the ones we accept. */
export const claudeNames = (platform: PlatformId) => (platform === "win" ? ["claude.exe", "claude.cmd"] : ["claude"]);

/**
 * What an npm `.cmd` shim runs: Node can't start a .cmd without cmd.exe, whose quoting can't carry
 * the multi-line arguments the Ask Claude box passes, so we start the target directly.
 * `"%dp0%\node_modules\x\cli.js" %*` -> {script: <dir>\node_modules\x\cli.js} (run with node);
 * `"%dp0%\node_modules\x\claude.exe" %*` -> {exe: …}. Null when the shim isn't understood.
 */
export function npmShimTarget(shimText: string, shimDir: string): { exe: string } | { script: string } | null {
  // The last quoted %dp0% path that isn't the shim's own node.exe check.
  const found = [...shimText.matchAll(/"%(?:~)?dp0%?\\?([^"%]+\.(?:js|cjs|mjs|exe))"/gi)].map((m) => m[1]).filter((p) => !/^node\.exe$/i.test(p));
  if (!found.length) return null;
  const target = winJoin(shimDir, found[found.length - 1]);
  return /\.exe$/i.test(target) ? { exe: target } : { script: target };
}

/** How Claude Code runs the app's MCP server (what `claude mcp add` registers). */
export interface McpServerSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/**
 * Mac: the command inside the bundle (`…/bin/mydraw mcp`). Windows: the app's exe in Node mode on
 * bin\mydraw.mjs: Claude Code can't start a .cmd directly.
 */
export function mcpServerSpec(root: string, platform: PlatformId): McpServerSpec {
  if (platform === "win") return { command: exeOf(root, "win"), args: [winJoin(appCommandDir(root, "win"), "mydraw.mjs"), "mcp"], env: { ELECTRON_RUN_AS_NODE: "1" } };
  return { command: appCommand(root, "mac"), args: ["mcp"] };
}

// ---------- updates ----------

/** The installer asset of a release (electron-builder.yml `dmg.artifactName` / `nsis.artifactName`). */
export const installerName = (version: string, platform: PlatformId) => (platform === "win" ? `mydraw-${version}-x64-setup.exe` : `mydraw-${version}-arm64.dmg`);
