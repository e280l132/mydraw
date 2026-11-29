// Version snapshots: a timestamped copy of a drawing's file content on save. Pure helpers; the
// storage is app/src/snapshots.ts.

/** Autosaves are snapshotted at most this often per file (manual saves always, if the content changed). */
export const AUTO_SNAPSHOT_GAP_MS = 2 * 60_000;
/** Snapshots kept per file (the oldest are deleted). */
export const MAX_SNAPSHOTS = 60;

/** Snapshot ids are the creation time in milliseconds. */
export const SNAPSHOT_ID = /^\d{10,16}$/;

export interface SnapshotInfo {
  id: string;
  /** Creation time (ms since epoch). */
  time: number;
  /** Size of the saved drawing in bytes. */
  size: number;
  /** A name the user gave it ("before VLAN change"). Named versions are never pruned. */
  name?: string;
  /** Kept: never pruned (named versions are kept too). */
  pinned?: boolean;
}

/** Names and pins of a drawing's snapshots, in `index.json` next to them. */
export type SnapshotIndex = Record<string, { name?: string; pinned?: boolean }>;

export const MAX_SNAPSHOT_NAME = 80;

/** A clean name, or undefined for an empty one. */
export function cleanSnapshotName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\s+/g, " ").trim().slice(0, MAX_SNAPSHOT_NAME);
  return t || undefined;
}

/** Validate an index read from disk (untrusted). */
export function normalizeSnapshotIndex(raw: unknown): SnapshotIndex {
  const out: SnapshotIndex = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!SNAPSHOT_ID.test(id) || !v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const name = cleanSnapshotName(r.name);
    const pinned = r.pinned === true;
    if (name || pinned) out[id] = { ...(name ? { name } : {}), ...(pinned ? { pinned } : {}) };
  }
  return out;
}

/** Kept from pruning: pinned or named. */
export function isKept(entry: { name?: string; pinned?: boolean } | undefined): boolean {
  return !!entry && (entry.pinned === true || !!entry.name);
}

/** Whether a save should create a snapshot. `last` is the newest existing snapshot, if any. */
export function shouldSnapshot(opts: { last: { time: number; hash: string } | null; hash: string; now: number; auto: boolean }): boolean {
  const { last, hash, now, auto } = opts;
  if (!last) return true;
  if (last.hash === hash) return false;
  return !auto || now - last.time >= AUTO_SNAPSHOT_GAP_MS;
}

/** Ids to delete so that only the newest `max` unkept ones remain (named and pinned ones never go). */
export function snapshotsToPrune(ids: readonly string[], max = MAX_SNAPSHOTS, index: SnapshotIndex = {}): string[] {
  return [...ids]
    .filter((i) => SNAPSHOT_ID.test(i) && !isKept(index[i]))
    .sort((a, b) => Number(b) - Number(a))
    .slice(max);
}

/** "just now", "5 min ago", "3 h ago", "yesterday 14:32", or a date. */
export function describeSnapshotTime(time: number, now: number): string {
  const diff = Math.max(0, now - time);
  if (diff < 45_000) return "just now";
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} min ago`;
  const d = new Date(time);
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= startOfToday) return `today ${hhmm}`;
  if (time >= startOfToday - 86_400_000) return `yesterday ${hhmm}`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${hhmm}`;
}
