// In-app updates from GitHub Releases (main process). Pure parts: shared/update.ts.
//
// The app is unsigned, so Squirrel can't be used. Instead:
//   check   GET <api>/repos/<repo>/releases/latest -> newer version? tell the renderer (banner)
//   install download this platform's installer + .sha256 (GitHub hosts only), verify the hash,
//           stage it (app/src/platform: Mac mounts the DMG and copies the app next to the running
//           one, checking bundle id / version / signature; Windows keeps the setup.exe)
//   quit    Mac: a detached shell script (SWAP_SCRIPT) waits for this process to exit, swaps the
//           bundles and (after "Restart") opens the new app. Windows: the installer runs silently
//           (and starts the app after "Restart"). Quitting without restarting also installs the
//           staged update; the next start is the new version.
// Files written by Node carry no quarantine flag, so Gatekeeper does not block the new copy.
// MYDRAW_UPDATE_API points the check at a test server (smoke test, verify-package).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, shell, type BrowserWindow } from "electron";
import { APP_VERSION } from "../../shared/appVersion";
import {
  CHECK_INTERVAL_MS,
  RELEASES_PAGE,
  UPDATE_API,
  UPDATE_REPO,
  allowedDownloadUrl,
  isNewer,
  parseRelease,
  parseSha256,
  type ReleaseInfo,
  type UpdateAction,
  type UpdateStatus,
} from "../../shared/update";
import type { Settings } from "../../shared/types";
import { appRootOfExe } from "../../shared/platform";
import { fetchNoRedirect } from "./netFetch";
import { platform, type StagedUpdate } from "./platform";

const MAX_DMG_BYTES = 1_000_000_000;
const testApi = process.env.MYDRAW_UPDATE_API?.replace(/\/+$/, "") || null;

export interface UpdaterDeps {
  getWin(): BrowserWindow | null;
  getSettings(): Settings;
  updateSettings(patch: Partial<Settings>): void;
  /** Start the normal quit flow (unsaved-changes prompt included). */
  quit(): void;
}

let deps: UpdaterDeps;
let status: UpdateStatus = { state: "idle" };
let release: ReleaseInfo | null = null;
let staged: StagedUpdate | null = null;
let relaunch = false;
let busy = false;

/** Updates are possible in the installed app, and anywhere when a test server is set. */
const enabled = () => app.isPackaged || !!testApi;

function setStatus(s: UpdateStatus): void {
  status = s;
  deps.getWin()?.webContents.send("update:status", s);
}

export function updateStatus(): UpdateStatus {
  return status;
}

export function setupUpdater(d: UpdaterDeps): void {
  deps = d;
  app.on("will-quit", applyStagedUpdate);
  if (app.isPackaged) platform.cleanUpUpdate();
  // A quiet check a little after start, at most once a day (installed app only: test runs check by hand).
  setTimeout(() => {
    const u = deps.getSettings().updates;
    if (!app.isPackaged || !u.check || Date.now() - u.lastCheck < CHECK_INTERVAL_MS) return;
    void check(false);
  }, 10_000).unref();
}

export async function updateAction(action: UpdateAction): Promise<UpdateStatus> {
  switch (action) {
    case "check":
      await check(true);
      break;
    case "install":
      await install();
      break;
    case "skip":
      if (release) deps.updateSettings({ updates: { ...deps.getSettings().updates, skipped: release.version } });
      setStatus({ state: "idle" });
      break;
    case "dismiss":
      // Hides the banner. A staged update still installs when the app quits.
      if (status.state !== "downloading") setStatus({ state: "idle" });
      break;
    case "restart":
      if (staged) {
        relaunch = true;
        deps.quit();
      }
      break;
    case "openPage":
      void shell.openExternal(release?.page ?? RELEASES_PAGE);
      break;
  }
  return status;
}

/** The quit was cancelled (unsaved-changes prompt): don't reopen the app at the next normal quit. */
export function quitCancelled(): void {
  relaunch = false;
}

// ---------- check ----------

async function check(manual: boolean): Promise<void> {
  if (busy) return;
  if (!enabled()) {
    if (manual) setStatus({ state: "unavailable", reason: "Updates work in the installed app (this is a development build)." });
    return;
  }
  if (staged) {
    setStatus({ state: "ready", version: staged.version });
    return;
  }
  busy = true;
  setStatus({ state: "checking", manual });
  try {
    const res = await fetchChecked(`${testApi ?? UPDATE_API}/repos/${UPDATE_REPO}/releases/latest`, "application/vnd.github+json");
    if (res.status === 404) throw new Error("no release has been published yet");
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const r = parseRelease(await res.json(), platform.id);
    const settings = deps.getSettings();
    deps.updateSettings({ updates: { ...settings.updates, lastCheck: Date.now() } });
    // A manual check offers a skipped version again.
    if (isNewer(r.version, APP_VERSION, manual ? null : settings.updates.skipped)) {
      release = r;
      setStatus({ state: "available", version: r.version, notes: r.notes, page: r.page });
    } else {
      setStatus(manual ? { state: "latest", version: APP_VERSION } : { state: "idle" });
    }
  } catch (e) {
    setStatus(manual ? { state: "error", message: `Could not check for updates: ${(e as Error).message}`, page: RELEASES_PAGE } : { state: "idle" });
  } finally {
    busy = false;
  }
}

// ---------- download + stage ----------

async function install(): Promise<void> {
  if (busy || !release) return;
  const r = release;
  // Not only when packaged: the smoke test updates a development build against a test server.
  const target = appRootOfExe(app.getPath("exe"), platform.id);
  const why = platform.cannotUpdate(target);
  if (why || !target) return setStatus({ state: "error", message: why ?? "mydraw is not installed.", page: r.page });

  busy = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mydraw-update-"));
  try {
    setStatus({ state: "downloading", version: r.version, progress: 0 });
    const shaRes = await fetchChecked(r.shaUrl);
    if (!shaRes.ok) throw new Error(`checksum download failed (${shaRes.status})`);
    const expected = parseSha256(await shaRes.text());
    if (!expected) throw new Error("the release checksum file is not readable");

    const file = path.join(tmp, platform.id === "win" ? "mydraw-setup.exe" : "mydraw.dmg");
    const actual = await download(r.assetUrl, file, r.size, (p) => setStatus({ state: "downloading", version: r.version, progress: p }));
    if (actual !== expected) throw new Error("the download is damaged (checksum mismatch); try again");

    staged = await platform.stageUpdate(file, r.version, target);
    setStatus({ state: "ready", version: r.version });
  } catch (e) {
    setStatus({ state: "error", message: `Update failed: ${(e as Error).message}`, page: r.page });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    busy = false;
  }
}

/** Downloads to `file` while hashing; returns the SHA-256 hex. */
async function download(url: string, file: string, size: number, progress: (p: number) => void): Promise<string> {
  const res = await fetchChecked(url);
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
  const total = Number(res.headers.get("content-length")) || size || 0;
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(file);
  let got = 0;
  let last = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      if (got > MAX_DMG_BYTES) throw new Error("the download is too large");
      hash.update(value);
      if (!out.write(value)) await new Promise((r) => out.once("drain", r));
      const p = total ? Math.min(1, got / total) : 0;
      if (p - last >= 0.02) {
        last = p;
        progress(p);
      }
    }
  } finally {
    await new Promise<void>((r) => out.end(() => r()));
  }
  return hash.digest("hex");
}

/** fetch that follows redirects by hand, refusing any hop that isn't GitHub over HTTPS. */
async function fetchChecked(url: string, accept = "*/*"): Promise<Response> {
  const extra = testApi ? [new URL(testApi).origin] : [];
  for (let hop = 0; hop < 6; hop++) {
    if (!allowedDownloadUrl(url, extra)) throw new Error(`refusing to download from ${new URL(url).host}`);
    // Chromium's network stack, so the system proxy (manual, PAC, keychain certificates) applies.
    const hopRes = await fetchNoRedirect(url, { Accept: accept, "User-Agent": `mydraw-updater/${APP_VERSION}` }, hop === 0 && accept !== "*/*" ? 20_000 : 60_000);
    if (hopRes.location) {
      url = hopRes.location;
      continue;
    }
    return hopRes.response!;
  }
  throw new Error("too many redirects");
}

// ---------- swap on quit ----------

function applyStagedUpdate(): void {
  if (!staged || !fs.existsSync(staged.path)) return;
  try {
    platform.applyUpdate(staged, relaunch);
    staged = null;
  } catch (e) {
    console.error("[mydraw] could not start the update:", e);
  }
}
