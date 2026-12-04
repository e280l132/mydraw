// A panel's "?" button opens the Help Center at its topic without passing callbacks down: the
// panel sends this event and App listens (web/src/App.tsx).
export const HELP_EVENT = "mydraw:help";

export function openHelp(topic: string): void {
  window.dispatchEvent(new CustomEvent(HELP_EVENT, { detail: topic }));
}
