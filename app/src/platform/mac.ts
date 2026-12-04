// macOS side of the platform seam (types.ts). The app is a bundle in /Applications or
// ~/Applications; the command is a symlink ~/.local/bin/mydraw; updates are a DMG whose app is
// swapped in by a detached shell script after the app quits.
//
// Test overrides (scripts/verify-package.mjs): MYDRAW_SETUP_HOME (home folder for ~/.local/bin and
// ~/.claude.json, and ~/Applications), MYDRAW_CLAUDE (the claude program), MYDRAW_APPLICATIONS_DIR
// (stands in for /Applications: counts as Applications and is the "system" target),
// MYDRAW_APPLICATIONS_READONLY=1 (treat the system target as not writable, like a standard user).
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { appRootOfExe, claudeCandidates, onPath } from "../../../shared/platform";
import { bundleCommand, canReplaceCommand, commandStateOf, locationOf, pickTarget, targetOf, type InstallTarget, type LocationStatus } from "../../../shared/setup";
import { SWAP_SCRIPT, cannotUpdateHere } from "../../../shared/update";
import type { Platform, StagedUpdate } from "./types";

const run = promisify(execFile);
const BUNDLE_ID = "dev.mydraw.app";

const home = () => process.env.MYDRAW_SETUP_HOME || os.homedir();
const binDir = () => path.join(home(), ".local", "bin");
const linkPath = () => path.join(binDir(), "mydraw");
const systemApps = () => process.env.MYDRAW_APPLICATIONS_DIR || "/Applications";
const userApps = () => path.join(home(), "Applications");
const applicationsDirs = () => [...new Set([systemApps(), "/Applications", userApps(), path.join(os.homedir(), "Applications")])];
const shell = () => process.env.SHELL || "/bin/zsh";

function writable(dir: string): boolean {
  if (dir === systemApps() && process.env.MYDRAW_APPLICATIONS_READONLY === "1") return false;
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    // ~/Applications may not exist yet: it is created in the home folder, which is writable.
    return !fs.existsSync(dir) && dir === userApps();
  }
}

function readLink(p: string): string | null {
  try {
    const st = fs.lstatSync(p);
    return st.isSymbolicLink() ? fs.readlinkSync(p) : "";
  } catch {
    return null;
  }
}

function isExecutable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The login shell's PATH (apps started from the Dock get a minimal one). Cached. */
let shellPath: string | null = null;
async function loginPath(): Promise<string> {
  if (shellPath !== null) return shellPath;
  try {
    const { stdout } = await run(shell(), ["-ilc", 'printf "\\n__MYDRAW_PATH__%s\\n" "$PATH"'], { timeout: 10_000 });
    shellPath = /__MYDRAW_PATH__(.*)/.exec(stdout)?.[1] ?? "";
  } catch {
    shellPath = process.env.PATH ?? "";
  }
  return shellPath;
}

async function bundleId(bundle: string): Promise<string> {
  return run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", path.join(bundle, "Contents", "Info.plist")])
    .then((r) => r.stdout.trim())
    .catch(() => "");
}

export const macPlatform: Platform = {
  id: "mac",

  appRoot: () => (app.isPackaged ? appRootOfExe(app.getPath("exe"), "mac") : null),

  location(bundle: string | null): LocationStatus {
    const targets = {
      system: { dir: systemApps(), writable: writable(systemApps()) },
      user: { dir: userApps(), writable: writable(userApps()) },
    };
    const loc: LocationStatus = { bundle, ...locationOf(bundle, applicationsDirs()), targets, suggested: pickTarget(targets.system.writable) };
    const here = targetOf(bundle, targets);
    if (here && loc.state === "ok") loc.installedIn = here;
    // A copy in the other folder (an older install): macOS may open drawings with that one.
    const other = (["system", "user"] as const).find((t) => t !== here && fs.existsSync(path.join(targets[t].dir, "mydraw.app")) && path.join(targets[t].dir, "mydraw.app") !== bundle);
    if (other) loc.otherCopy = path.join(targets[other].dir, "mydraw.app");
    return loc;
  },

  /**
   * Copies the app into /Applications ("system") or ~/Applications ("user", no admin rights needed)
   * and schedules the restart from there (the caller runs the normal quit flow).
   */
  async move(bundle: string | null, target: InstallTarget): Promise<boolean> {
    if (!bundle) throw new Error("This is a development build.");
    const destDir = target === "user" ? userApps() : systemApps();
    const dest = path.join(destDir, "mydraw.app");
    if (dest === bundle) return false;
    if (!writable(destDir)) {
      throw new Error(
        target === "system"
          ? `You don't have permission to add apps to ${destDir} (it needs an administrator). Choose "Just for me" to install in your own Applications folder.`
          : `mydraw can't write to ${destDir}.`,
      );
    }
    fs.mkdirSync(destDir, { recursive: true });
    // Replace only another copy of mydraw (e.g. an older version), never some other app.
    if (fs.existsSync(dest) && (await bundleId(dest)) !== BUNDLE_ID) throw new Error(`${dest} exists and is not mydraw.`);
    const staging = path.join(destDir, ".mydraw-move.app");
    fs.rmSync(staging, { recursive: true, force: true });
    await run("ditto", [bundle, staging]);
    await run("xattr", ["-cr", staging]).catch(() => undefined);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(staging, dest);
    app.relaunch({ execPath: path.join(dest, "Contents", "MacOS", "mydraw"), args: [] });
    return true;
  },

  async commandStatus(bundle, ready) {
    const link = linkPath();
    const target = readLink(link);
    return {
      state: ready && bundle ? commandStateOf(target, bundleCommand(bundle)) : "unavailable",
      link,
      onPath: onPath(await loginPath(), binDir()),
      ...(target ? { target } : {}),
    };
  },

  async installCommand(bundle) {
    const current = readLink(linkPath());
    if (!canReplaceCommand(current)) throw new Error(`${linkPath()} already exists and is not a link to mydraw. Remove it first.`);
    fs.mkdirSync(binDir(), { recursive: true });
    fs.rmSync(linkPath(), { force: true });
    fs.symlinkSync(bundleCommand(bundle), linkPath());
  },

  async removeCommand() {
    const current = readLink(linkPath());
    if (current && canReplaceCommand(current)) fs.rmSync(linkPath(), { force: true });
  },

  toolPath: loginPath,

  withPath: (env, pathValue) => ({ ...env, PATH: pathValue || env.PATH }),

  async findClaude() {
    if (process.env.MYDRAW_CLAUDE) return fs.existsSync(process.env.MYDRAW_CLAUDE) ? process.env.MYDRAW_CLAUDE : null;
    for (const dir of (await loginPath()).split(":")) {
      if (!dir) continue;
      const p = path.join(dir, "claude");
      if (isExecutable(p)) return p;
    }
    return claudeCandidates(home(), "mac").find(isExecutable) ?? null;
  },

  claudeLaunch: (claude) => ({ file: claude, args: [] }),

  killTree(pid) {
    // Started detached: its own process group.
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // already gone
      }
    }
  },

  cannotUpdate(bundle) {
    const why = cannotUpdateHere(bundle);
    if (why || !bundle) return `${why}.`;
    try {
      fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    } catch {
      return `mydraw can't write to ${path.dirname(bundle)}. Download the new version from the release page instead.`;
    }
    return null;
  },

  /** Mounts the DMG, copies the app next to the running one (.mydraw-update.app) and checks it. */
  async stageUpdate(dmg, version, target): Promise<StagedUpdate> {
    const mount = fs.mkdtempSync(path.join(os.tmpdir(), "mydraw-mnt-"));
    let mounted = false;
    try {
      await run("hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, dmg]);
      mounted = true;
      const src = path.join(mount, "mydraw.app");
      if (!fs.existsSync(src)) throw new Error("the disk image holds no mydraw.app");

      const dest = path.join(path.dirname(target), ".mydraw-update.app");
      fs.rmSync(dest, { recursive: true, force: true });
      await run("ditto", [src, dest]);
      // Node-written files carry no quarantine, but clear any flag macOS may still attach
      // (quarantine, provenance) so Gatekeeper never blocks the swapped-in app.
      await run("xattr", ["-cr", dest]).catch(() => undefined);
      const plist = path.join(dest, "Contents", "Info.plist");
      const read = async (key: string) => (await run("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plist])).stdout.trim();
      if ((await read("CFBundleIdentifier")) !== BUNDLE_ID) throw new Error("the downloaded app is not mydraw");
      const got = await read("CFBundleShortVersionString");
      if (got !== version) throw new Error(`the downloaded app is version ${got}, expected ${version}`);
      await run("codesign", ["--verify", "--deep", "--strict", dest]);
      return { version, path: dest, target };
    } finally {
      if (mounted) await run("hdiutil", ["detach", "-force", mount]).catch(() => undefined);
      fs.rmSync(mount, { recursive: true, force: true });
    }
  },

  /** A detached shell script waits for this process to exit, swaps the bundles, and opens the new one after Restart. */
  applyUpdate(staged, relaunch) {
    const script = path.join(os.tmpdir(), `mydraw-swap-${process.pid}.sh`);
    fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o700 });
    const old = path.join(path.dirname(staged.target), ".mydraw-old.app");
    spawn("/bin/sh", [script, String(process.pid), staged.path, staged.target, old, relaunch ? "open" : ""], {
      detached: true,
      stdio: "ignore",
    }).unref();
  },

  cleanUpUpdate: () => undefined,
};
