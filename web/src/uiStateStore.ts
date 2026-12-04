// The page's UiState (shared/commands.ts): what is selected and which panels are open. App.tsx
// sets it; the in-app menu reads it (without re-rendering Excalidraw) and it is pushed to the menu
// bar so items grey out and show check marks.
import { useSyncExternalStore } from "react";
import { DEFAULT_UI_STATE, type UiState } from "../../shared/commands";

let state: UiState = DEFAULT_UI_STATE;
let key = "";
const listeners = new Set<() => void>();

export function setUiState(next: UiState): void {
  const k = JSON.stringify(next);
  if (k === key) return;
  key = k;
  state = next;
  window.mydraw?.setUiState?.(next);
  for (const l of listeners) l();
}

export const getUiState = (): UiState => state;

export function useUiState(): UiState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getUiState,
  );
}
