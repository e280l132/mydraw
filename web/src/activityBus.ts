// In-renderer event bus for "Show what Claude is changing" (plan-upgrades item 15): the agent
// executor reports what each command did; the flash overlay (AgentActivity.tsx), the tab bar (a dot
// on tabs changed while not shown) and the Ask box steps (askRun.ts) listen. Also remembers what
// the user is dragging or typing in, so the executor doesn't credit those changes to Claude.
// Display only: nothing here changes the scene.
import type { AppState } from "@excalidraw/excalidraw/types";
import { liveIds, type ActivityChange } from "../../shared/agentActivity";

export interface AgentActivity {
  /** Tab the command ran against. */
  tabId: string;
  /** Executor method, e.g. "add_elements". */
  method: string;
  changes: ActivityChange[];
  /** Live ids of the changes (added + changed). */
  ids: string[];
  at: number;
}

const listeners = new Set<(a: AgentActivity) => void>();

export function emitActivity(tabId: string, method: string, changes: ActivityChange[]): void {
  if (!changes.length) return;
  const a: AgentActivity = { tabId, method, changes, ids: liveIds(changes), at: Date.now() };
  if (shownTab !== tabId) {
    const list = unseen.get(tabId) ?? [];
    unseen.set(tabId, [...list, a].slice(-MAX_UNSEEN));
    notifyUnseen();
  }
  for (const l of listeners) {
    try {
      l(a);
    } catch (e) {
      console.warn("[mydraw] agent activity listener failed", e);
    }
  }
}

export function onActivity(cb: (a: AgentActivity) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// ---------- tabs changed while not shown ----------

const MAX_UNSEEN = 30;
const unseen = new Map<string, AgentActivity[]>();
const unseenListeners = new Set<() => void>();
/** The tab whose overlay is mounted (the active tab), or null. */
let shownTab: string | null = null;

function notifyUnseen() {
  for (const l of unseenListeners) l();
}

/** The overlay of `tabId` is showing (or none: null). */
export function setShownTab(tabId: string | null): void {
  shownTab = tabId;
}

/** Changes made to `tabId` while it was not shown; clears them (the tab dot goes away). */
export function takeUnseen(tabId: string): AgentActivity[] {
  const list = unseen.get(tabId) ?? [];
  if (unseen.delete(tabId)) notifyUnseen();
  return list;
}

/** Tabs with changes not seen yet. */
export function unseenTabs(): string[] {
  return [...unseen.keys()];
}

export function onUnseenChange(cb: () => void): () => void {
  unseenListeners.add(cb);
  return () => unseenListeners.delete(cb);
}

/** A closed tab forgets its changes. */
export function forgetTab(tabId: string): void {
  if (unseen.delete(tabId)) notifyUnseen();
}

// ---------- what the user is working on ----------

const touched = new Map<string, Map<string, number>>();

/**
 * Called on every scene change of a tab (App's onChange): ids the user is dragging, resizing,
 * rotating, drawing or typing in right now are noted with the time.
 */
export function noteUserTouch(tabId: string, st: AppState): void {
  const ids: string[] = [];
  const moving = st.selectedElementsAreBeingDragged || !!st.resizingElement || st.isRotating;
  if (moving) ids.push(...Object.keys(st.selectedElementIds));
  if (st.newElement) ids.push(st.newElement.id);
  if (st.multiElement) ids.push(st.multiElement.id);
  if (st.editingTextElement) {
    ids.push(st.editingTextElement.id);
    const container = (st.editingTextElement as { containerId?: string | null }).containerId;
    if (container) ids.push(container);
  }
  if (!ids.length) return;
  let m = touched.get(tabId);
  if (!m) touched.set(tabId, (m = new Map()));
  const now = Date.now();
  for (const id of ids) m.set(id, now);
  if (m.size > 500) for (const [id, t] of m) if (now - t > 60000) m.delete(id);
}

/** Ids the user worked on in `tabId` since `since` (ms). */
export function userTouchedSince(tabId: string, since: number): Set<string> {
  const out = new Set<string>();
  for (const [id, t] of touched.get(tabId) ?? []) if (t >= since) out.add(id);
  return out;
}
