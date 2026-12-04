// "Set up mydraw" (main process): move the app to Applications (Mac), install the `mydraw`
// command, connect Claude Code. Pure parts and the overview: shared/setup.ts; what differs per
// operating system: app/src/platform/ (test overrides are listed there). Nothing here runs without
// a click in web/src/SetupDialog.tsx.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { mcpServerSpec } from "../../shared/platform";
import { proxyEnvFor } from "../../shared/proxy";
import { claudeStateOf, describeMcp, mcpAddArgs, mcpEntryOf, mcpRemoveArgs, type InstallTarget, type SetupAction, type SetupStatus } from "../../shared/setup";
import { proxyFor } from "./netFetch";
import { platform } from "./platform";

const run = promisify(execFile);
const home = () => process.env.MYDRAW_SETUP_HOME || os.homedir();

export interface SetupDeps {
  /** Start the normal quit flow (unsaved-changes prompt included). */
  quit(): void;
}
let deps: SetupDeps;
export function setupSetup(d: SetupDeps): void {
  deps = d;
}

/** PATH for command-line tools (Mac: the login shell's, since apps started from the Dock get a minimal one). */
export const loginPath = (): Promise<string> => platform.toolPath();

/** Path of Claude Code's `claude`, or null when it isn't installed. Also used by the Ask Claude box. */
export const findClaude = (): Promise<string | null> => platform.findClaude();

/** Environment for running claude: the login shell's PATH (an npm-installed claude needs `node` on it), none of mydraw's own switches. */
export async function claudeEnv(): Promise<NodeJS.ProcessEnv> {
  const env = platform.withPath(process.env, await loginPath());
  for (const k of ["ELECTRON_RUN_AS_NODE", "MYDRAW_TEST", "MYDRAW_DEV_URL"]) delete env[k];
  // Claude Code only reads HTTPS_PROXY & co.; pass on the system proxy (Chromium's answer, PAC
  // included) unless the environment already names one.
  const pac = await proxyFor("https://api.anthropic.com/").catch(() => null);
  Object.assign(env, proxyEnvFor(env, pac));
  return env;
}

/** Runs claude with claudeEnv(). */
async function runClaude(claude: string, args: string[]): Promise<void> {
  const env = await claudeEnv();
  const launch = platform.claudeLaunch(claude);
  try {
    await run(launch.file, [...launch.args, ...args], { timeout: 60_000, env, windowsHide: true });
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new Error((err.stderr || err.message).trim().split("\n").slice(-3).join(" "));
  }
}

function claudeEntry() {
  try {
    return mcpEntryOf(JSON.parse(fs.readFileSync(path.join(home(), ".claude.json"), "utf8")));
  } catch {
    return null;
  }
}

export async function setupStatus(): Promise<SetupStatus> {
  const root = platform.appRoot();
  const location = platform.location(root);
  const ready = location.state === "ok" && !!root;
  const status: SetupStatus = {
    platform: platform.id,
    packaged: app.isPackaged,
    location,
    command: await platform.commandStatus(root, ready),
    claude: { state: "unavailable" },
  };
  if (!ready || !root) return status;
  const claude = await findClaude();
  const entry = claudeEntry();
  status.claude = claude ? { state: claudeStateOf(entry, mcpServerSpec(root, platform.id)), claudePath: claude } : { state: "noClaude" };
  if (entry && status.claude.state === "other") status.claude.existing = describeMcp(entry);
  return status;
}

export async function setupAction(action: SetupAction, target?: InstallTarget): Promise<SetupStatus> {
  const root = platform.appRoot();
  switch (action) {
    case "move":
      if (await platform.move(root, target ?? platform.location(root).suggested)) deps.quit();
      break;
    case "installCommand": {
      const s = await setupStatus();
      if (s.command.state === "unavailable" || !root) throw new Error(platform.id === "mac" ? "Move mydraw to Applications first." : "This is a development build.");
      await platform.installCommand(root);
      break;
    }
    case "removeCommand":
      await platform.removeCommand(root);
      break;
    case "connectClaude": {
      const s = await setupStatus();
      if (!root || s.claude.state === "unavailable") throw new Error(platform.id === "mac" ? "Move mydraw to Applications first." : "This is a development build.");
      if (!s.claude.claudePath) throw new Error("Claude Code is not installed.");
      // The window asked before replacing another "mydraw" registration.
      if (s.claude.state !== "missing") await runClaude(s.claude.claudePath, mcpRemoveArgs());
      await runClaude(s.claude.claudePath, mcpAddArgs(mcpServerSpec(root, platform.id)));
      break;
    }
    case "disconnectClaude": {
      const s = await setupStatus();
      if (s.claude.state === "connected" && s.claude.claudePath) await runClaude(s.claude.claudePath, mcpRemoveArgs());
      break;
    }
  }
  return setupStatus();
}
