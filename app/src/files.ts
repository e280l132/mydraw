import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { OpenedFile, RecoveryEntry } from "../../shared/types";
import { hashContent, writeFileAtomic } from "./fs-utils";

/** Hash of the last content this app wrote to each path, so the watcher ignores our own saves. */
const lastWritten = new Map<string, string>();
const watched = new Map<string, (curr: fs.Stats, prev: fs.Stats) => void>();
/** Size and mtime of the file right after this app read or wrote it: unchanged = no need to read it again. */
const lastStat = new Map<string, string>();
const statKey = (st: fs.Stats) => `${st.size}:${st.mtimeMs}`;
function rememberStat(filePath: string): void {
  try {
    lastStat.set(filePath, statKey(fs.statSync(filePath)));
  } catch {
    lastStat.delete(filePath);
  }
}
const sameAsSeen = (filePath: string, st: fs.Stats) => lastStat.get(filePath) === statKey(st);

export function readDrawing(filePath: string): OpenedFile {
  const content = fs.readFileSync(filePath, "utf8");
  lastWritten.set(filePath, hashContent(content));
  rememberStat(filePath);
  return { path: filePath, content };
}

export function writeDrawing(filePath: string, content: string): void {
  lastWritten.set(filePath, hashContent(content));
  writeFileAtomic(filePath, content);
  rememberStat(filePath);
}

/**
 * The file as it is on disk when someone else changed it since this app last read or wrote it
 * (the watcher polls once a second, so an autosave can come first), else null. A missing file or one
 * this app never touched is not a change. The new content counts as seen, as the watcher would.
 */
export function changedOnDisk(filePath: string): OpenedFile | null {
  const known = lastWritten.get(filePath);
  if (!known) return null;
  let content: string;
  try {
    if (sameAsSeen(filePath, fs.statSync(filePath))) return null; // untouched since our last read / write
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
  const hash = hashContent(content);
  rememberStat(filePath);
  if (hash === known) return null;
  lastWritten.set(filePath, hash);
  return { path: filePath, content };
}

export function writeBinary(filePath: string, data: ArrayBuffer | string): void {
  writeFileAtomic(filePath, typeof data === "string" ? data : new Uint8Array(data));
}

/** Poll-based watcher: survives editors that save via rename, which fs.watch does not. */
export function watchDrawing(filePath: string, onExternalChange: (file: OpenedFile) => void): void {
  if (watched.has(filePath)) return;
  const listener = (curr: fs.Stats, prev: fs.Stats) => {
    if (curr.mtimeMs === prev.mtimeMs || curr.nlink === 0) return;
    if (sameAsSeen(filePath, curr)) return; // our own save
    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch {
      return;
    }
    const hash = hashContent(content);
    rememberStat(filePath);
    if (hash === lastWritten.get(filePath)) return;
    lastWritten.set(filePath, hash);
    onExternalChange({ path: filePath, content });
  };
  watched.set(filePath, listener);
  fs.watchFile(filePath, { interval: 1000 }, listener);
}

export function unwatchDrawing(filePath: string): void {
  const listener = watched.get(filePath);
  if (!listener) return;
  fs.unwatchFile(filePath, listener);
  watched.delete(filePath);
}

// ---------- crash recovery ----------

function recoveryDir(): string {
  return path.join(app.getPath("userData"), "recovery");
}

function recoveryFile(tabId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(tabId)) throw new Error("invalid tab id");
  return path.join(recoveryDir(), `${tabId}.json`);
}

export function writeRecovery(entry: RecoveryEntry): void {
  const { diskChanged: _d, ...rest } = entry;
  void _d;
  // The file version the unsaved edits started from: on recovery, a file that differs was changed after the crash.
  const baseHash = entry.filePath ? (lastWritten.get(entry.filePath) ?? entry.baseHash) : undefined;
  writeFileAtomic(recoveryFile(entry.tabId), JSON.stringify({ ...rest, ...(baseHash ? { baseHash } : {}) }));
}

/**
 * A recovered entry against its file: when the file still matches the version the edits started from,
 * the watcher learns that version (so a later autosave can tell another program's change); when it
 * differs (or the entry is too old to know), the file on disk is reported as the conflict.
 */
export function checkRecovered(entry: RecoveryEntry): RecoveryEntry {
  if (!entry.filePath) return entry;
  let content: string;
  try {
    content = fs.readFileSync(entry.filePath, "utf8");
  } catch {
    return entry; // gone: saving recreates it
  }
  const hash = hashContent(content);
  if (entry.baseHash && hash === entry.baseHash) {
    lastWritten.set(entry.filePath, hash);
    return entry;
  }
  lastWritten.set(entry.filePath, hash);
  return { ...entry, diskChanged: { path: entry.filePath, content } };
}

export function deleteRecovery(tabId: string): void {
  fs.rmSync(recoveryFile(tabId), { force: true });
}

export function listRecovery(): RecoveryEntry[] {
  let names: string[];
  try {
    names = fs.readdirSync(recoveryDir());
  } catch {
    return [];
  }
  const out: RecoveryEntry[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const e = JSON.parse(fs.readFileSync(path.join(recoveryDir(), name), "utf8")) as RecoveryEntry;
      if (typeof e.tabId === "string" && typeof e.content === "string") out.push(e);
    } catch {
      // ignore corrupt entries
    }
  }
  return out.sort((a, b) => a.savedAt - b.savedAt);
}
