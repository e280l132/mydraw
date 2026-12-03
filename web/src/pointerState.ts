// Whether a pointer is really down. Excalidraw's appState.cursorButton can stay "down" after a press
// it never saw released (a right-click that opened the context menu, a press we took), so code that
// waits for the end of a gesture checks both: `isPressing(appState)`. Used by tables and layers.
import type { AppState } from "@excalidraw/excalidraw/types";

let pointerDown = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerDown = true), true);
  window.addEventListener("pointerup", () => (pointerDown = false), true);
  window.addEventListener("pointercancel", () => (pointerDown = false), true);
  window.addEventListener("blur", () => (pointerDown = false));
}

/** A real press in progress: Excalidraw says the button is down and a pointer really is. */
export const isPressing = (st: Pick<AppState, "cursorButton">): boolean => st.cursorButton === "down" && pointerDown;
