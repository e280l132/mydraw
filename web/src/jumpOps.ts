// Line jumps panel logic (web/src/JumpSection.tsx, palette): which selected elements take a jump, the
// one-undo-step change, size slider previews, and the default for new arrows and lines
// (localStorage mydraw.newJump, stamped onto what the user draws by `stampNewShadows` in shadowOps.ts).
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { jumpOf, jumpStateOf, normalizeJump, sameJump, withJump, withNoJump, type Jump } from "../../shared/lineJumps";
import type { El } from "./agent/sceneOps";
import { commitElements, replaceQuietly } from "./uiActions";

const NEW_KEY = "mydraw.newJump";
export const NEW_JUMP_EVENT = "mydraw-new-jump";

/** Maps an element's current jump to its next one (null = none). */
export type JumpChange = (current: Jump | null) => Jump | null;

/** Selected, unlocked arrows and lines (curved ones too: the setting is kept, they just don't jump). */
export function jumpTargets(api: ExcalidrawImperativeAPI): El[] {
  const sel = api.getAppState().selectedElementIds;
  return api.getSceneElements().filter((e) => sel[e.id] && !e.locked && (e.type === "arrow" || e.type === "line")) as unknown as El[];
}

/** The common jump of `els` (null = none, "mixed"). */
export function commonJump(els: readonly El[]): Jump | null | "mixed" {
  if (!els.length) return null;
  const first = jumpOf(els[0]);
  return els.every((e) => sameJump(jumpOf(e), first)) ? first : "mixed";
}

export function newArrowJump(): Jump | null {
  try {
    const raw = localStorage.getItem(NEW_KEY);
    return raw ? normalizeJump(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function setNewArrowJump(j: Jump | null) {
  try {
    if (j) localStorage.setItem(NEW_KEY, JSON.stringify(j));
    else localStorage.removeItem(NEW_KEY);
  } catch {
    /* private mode: the default just isn't kept */
  }
  window.dispatchEvent(new Event(NEW_JUMP_EVENT));
}

function changes(els: readonly El[], change: JumpChange): ExcalidrawElement[] {
  const out: ExcalidrawElement[] = [];
  for (const e of els) {
    const cur = jumpOf(e);
    const state = jumpStateOf(e);
    const next = normalizeJump(change(cur));
    // A pick on an arrow is its own: an automatic stamp becomes its own jump, None = never jump (kept
    // when the drawing has line jumps at every crossing on; harmless when it is off).
    if (sameJump(cur, next) && state !== "auto" && (next || state === "none")) continue;
    out.push(newElementWith(e as unknown as ExcalidrawElement, { customData: next ? withJump(e.customData, next) : withNoJump(e.customData) } as never));
  }
  return out;
}

/** Apply `change` to the selected arrows/lines as ONE undo step, or (nothing selected) to the default. */
export function applyJump(api: ExcalidrawImperativeAPI, change: JumpChange): number {
  const els = jumpTargets(api);
  if (!els.length) {
    setNewArrowJump(normalizeJump(change(newArrowJump())));
    return 0;
  }
  const changed = changes(els, change);
  if (changed.length) commitElements(api, changed);
  return changed.length;
}

/** A size slider drag: previews quietly from the starting elements, one commit on release. */
export class JumpSession {
  private readonly originals: El[];
  constructor(private readonly api: ExcalidrawImperativeAPI, els: readonly El[]) {
    this.originals = [...els];
  }
  preview(change: JumpChange) {
    replaceQuietly(this.api, changes(this.originals, change));
  }
  commit(change: JumpChange): number {
    const live = new Set(this.api.getSceneElements().map((e) => e.id));
    const originals = this.originals.filter((e) => live.has(e.id));
    replaceQuietly(this.api, originals as unknown as ExcalidrawElement[]);
    const changed = changes(originals, change);
    if (changed.length) commitElements(this.api, changed);
    return changed.length;
  }
}
