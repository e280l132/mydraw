// What setup.ts, updater.ts, askClaude.ts and infraSources.ts need from the operating system.
// Implementations: mac.ts, win.ts (pure parts in shared/platform.ts, shared/setup.ts, shared/update.ts).
import type { PlatformId } from "../../../shared/platform";
import type { InstallTarget, LocationStatus, SetupStatus } from "../../../shared/setup";

export interface StagedUpdate {
  version: string;
  /** The staged new app (Mac) or the verified installer (Windows). */
  path: string;
  /** The app root it replaces. */
  target: string;
}

export interface Platform {
  id: PlatformId;
  /** Root of the running installed app (Mac bundle, Windows install folder); null for a development build. */
  appRoot(): string | null;

  // ---- Set up window ----
  location(root: string | null): LocationStatus;
  /** Mac: copy the app to Applications and schedule the relaunch. True = moved (the caller then quits). */
  move(root: string | null, target: InstallTarget): Promise<boolean>;
  commandStatus(root: string | null, ready: boolean): Promise<SetupStatus["command"]>;
  installCommand(root: string): Promise<void>;
  removeCommand(root: string | null): Promise<void>;

  // ---- running tools (claude, docker, kubectl, …) ----
  /** PATH to find and run command-line tools with (Mac: the login shell's; apps from the Dock get a minimal one). */
  toolPath(): Promise<string>;
  /** `env` with PATH replaced by `pathValue` (Windows env keys are case-insensitive). */
  withPath(env: NodeJS.ProcessEnv, pathValue: string): NodeJS.ProcessEnv;
  /** Claude Code's `claude`, or null. */
  findClaude(): Promise<string | null>;
  /** How to start `claude` (Windows: an npm .cmd shim is resolved to what it runs). */
  claudeLaunch(claude: string): { file: string; args: string[] };
  /** Stop a process and its children. */
  killTree(pid: number): void;

  // ---- updates ----
  /** Why the app can't update itself where it runs (null = it can). */
  cannotUpdate(root: string | null): string | null;
  /** Checks the verified download and stages it next to the app. */
  stageUpdate(download: string, version: string, root: string): Promise<StagedUpdate>;
  /** Called on will-quit: replaces the app once this process is gone; `relaunch` starts the new one. */
  applyUpdate(staged: StagedUpdate, relaunch: boolean): void;
  /** At start: remove what an applied update left behind. */
  cleanUpUpdate(): void;
}
