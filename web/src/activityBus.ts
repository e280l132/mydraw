// In-renderer event bus for "Show what Claude is changing" (plan-upgrades item 15): the agent
// executor reports the elements each command touched; the flash overlay (AgentActivity.tsx) and the
// Ask box steps (askRun.ts) listen. Display only: nothing here changes the scene.

export interface AgentActivity {
  /** Tab the command ran against. */
  tabId: string;
  /** Executor method, e.g. "add_elements". */
  method: string;
  /** Touched element ids (labels folded into their shapes). */
  ids: string[];
  at: number;
}

const listeners = new Set<(a: AgentActivity) => void>();

export function emitActivity(a: AgentActivity): void {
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
