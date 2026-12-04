// Windows side of the platform seam (types.ts). The app is an NSIS per-user install
// (%LOCALAPPDATA%\Programs\mydraw); the command is <app>\resources\bin\mydraw.cmd, put on the user
// PATH (HKCU\Environment) by the Set up window; updates run the next release's installer silently
// after the app quits.
//
// Test overrides: MYDRAW_SETUP_HOME (home folder: .claude.json, claude candidates),
// MYDRAW_CLAUDE (the claude program), MYDRAW_USER_PATH_FILE (a text file standing in for the user
// PATH in the registry, so tests never change the real one).
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { addPathEntry, appCommand, appCommandDir, appRootOfExe, claudeCandidates, claudeNames, npmShimTarget, onPath, removePathEntry } from "../../../shared/platform";
import { INSTALL_TARGETS, type LocationStatus } from "../../../shared/setup";
import { cannotUpdateHereWin, winInstallerArgs } from "../../../shared/update";
import { expandWinEnv, parseRegValue } from "../../../shared/winRegistry";
import type { Platform, StagedUpdate } from "./types";

const run = promisify(execFile);
const home = () => process.env.MYDRAW_SETUP_HOME || os.homedir();
const UNINSTALLER = "Uninstall mydraw.exe";

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

// ---------- the user PATH (registry) ----------

interface UserPath {
  value: string;
  /** REG_EXPAND_SZ (the usual) or REG_SZ: written back with the same type. */
  type: "REG_EXPAND_SZ" | "REG_SZ";
}

async function readUserPath(): Promise<UserPath> {
  const file = process.env.MYDRAW_USER_PATH_FILE;
  if (file) return { value: fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "", type: "REG_EXPAND_SZ" };
  try {
    const { stdout } = await run("reg", ["query", "HKCU\\Environment", "/v", "Path"], { windowsHide: true });
    return parseRegValue(stdout, "Path") ?? { value: "", type: "REG_EXPAND_SZ" };
  } catch {
    return { value: "", type: "REG_EXPAND_SZ" }; // no user PATH yet
  }
}

async function writeUserPath(p: UserPath): Promise<void> {
  const file = process.env.MYDRAW_USER_PATH_FILE;
  if (file) return fs.writeFileSync(file, p.value);
  // reg.exe gets the value as one argument (no cmd.exe, so nothing in it is expanded or parsed).
  await run("reg", ["add", "HKCU\\Environment", "/v", "Path", "/t", p.type, "/d", p.value, "/f"], { windowsHide: true });
  // Tell Explorer the environment changed, so terminals opened from now on see the new PATH.
  // Setting and clearing a variable through .NET broadcasts WM_SETTINGCHANGE "Environment".
  await run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "[Environment]::SetEnvironmentVariable('MYDRAW_PATH_CHANGED','1','User');[Environment]::SetEnvironmentVariable('MYDRAW_PATH_CHANGED',$null,'User')"],
    { windowsHide: true, timeout: 30_000 },
  ).catch(() => undefined);
}

/** This process's PATH plus the user PATH as it is now (a newly installed claude is found without restarting mydraw). */
async function toolPath(): Promise<string> {
  const user = await readUserPath();
  const own = process.env.PATH ?? "";
  return user.value ? addPathList(own, expandWinEnv(user.value, process.env)) : own;
}
const addPathList = (pathVar: string, more: string) => more.split(";").reduce((acc, dir) => (dir.trim() ? addPathEntry(acc, dir, "win") : acc), pathVar);

export const winPlatform: Platform = {
  id: "win",

  appRoot: () => (app.isPackaged ? appRootOfExe(app.getPath("exe"), "win") : null),

  /** The installer chose the folder: nothing to move on Windows. */
  location(root): LocationStatus {
    const targets = Object.fromEntries(INSTALL_TARGETS.map((t) => [t, { dir: root ?? "", writable: false }])) as LocationStatus["targets"];
    return { bundle: root, state: root ? "ok" : "dev", targets, suggested: "user", ...(root ? { installedIn: "user" as const } : {}) };
  },

  async move() {
    throw new Error("On Windows the installer places mydraw: there is nothing to move.");
  },

  async commandStatus(root, ready) {
    const dir = root ? appCommandDir(root, "win") : "";
    const user = await readUserPath();
    const there = !!root && onPath(expandWinEnv(user.value, process.env), dir, "win");
    return {
      state: !ready || !root ? "unavailable" : there ? "installed" : "missing",
      link: root ? appCommand(root, "win") : "",
      // Terminals started before the change keep their old PATH: "installed" but not yet on this process's PATH.
      onPath: !!root && onPath(process.env.PATH ?? "", dir, "win"),
    };
  },

  async installCommand(root) {
    const user = await readUserPath();
    await writeUserPath({ ...user, value: addPathEntry(user.value, appCommandDir(root, "win"), "win") });
  },

  async removeCommand(root) {
    if (!root) return;
    const user = await readUserPath();
    const next = removePathEntry(user.value, appCommandDir(root, "win"), "win");
    if (next !== user.value) await writeUserPath({ ...user, value: next });
  },

  toolPath,

  withPath(env, pathValue) {
    const out: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(env)) if (k.toUpperCase() !== "PATH") out[k] = v;
    out.Path = pathValue || process.env.PATH;
    return out;
  },

  async findClaude() {
    if (process.env.MYDRAW_CLAUDE) return isFile(process.env.MYDRAW_CLAUDE) ? process.env.MYDRAW_CLAUDE : null;
    for (const dir of (await toolPath()).split(";")) {
      if (!dir.trim()) continue;
      for (const name of claudeNames("win")) {
        const p = path.join(dir.trim().replace(/^"(.*)"$/, "$1"), name);
        if (isFile(p)) return p;
      }
    }
    return claudeCandidates(home(), "win", process.env).find(isFile) ?? null;
  },

  claudeLaunch(claude) {
    if (!/\.(cmd|bat)$/i.test(claude)) return { file: claude, args: [] };
    let text = "";
    try {
      text = fs.readFileSync(claude, "utf8");
    } catch {
      // unreadable shim: reported below
    }
    const target = npmShimTarget(text, path.dirname(claude));
    if (!target) throw new Error(`mydraw can't start ${claude}. Install Claude Code with its Windows installer (claude.exe) instead.`);
    if ("exe" in target) return { file: target.exe, args: [] };
    // npm's shim prefers a node.exe next to it, else the one on PATH.
    const localNode = path.join(path.dirname(claude), "node.exe");
    return { file: isFile(localNode) ? localNode : "node", args: [target.script] };
  },

  killTree(pid) {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => undefined);
  },

  cannotUpdate(root) {
    return cannotUpdateHereWin(root, !!root && isFile(path.join(root, UNINSTALLER)));
  },

  /** Keeps the verified installer in userData until the app quits (the download folder is deleted). */
  async stageUpdate(download, version, target): Promise<StagedUpdate> {
    const dir = path.join(app.getPath("userData"), "update");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `mydraw-${version}-setup.exe`);
    fs.copyFileSync(download, dest);
    return { version, path: dest, target };
  },

  /**
   * Runs the installer silently, detached: it waits for / closes the old app, installs over it
   * (same per-user folder) and with `--force-run` starts the new version.
   */
  applyUpdate(staged, relaunch) {
    spawn(staged.path, winInstallerArgs(relaunch), { detached: true, stdio: "ignore", windowsHide: true }).unref();
  },

  cleanUpUpdate() {
    // The installer that ran last time (it can't delete itself while running).
    fs.rm(path.join(app.getPath("userData"), "update"), { recursive: true, force: true }, () => undefined);
  },
};
