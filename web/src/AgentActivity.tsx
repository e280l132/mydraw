// "Show what Claude is changing" (plan-upgrades item 15): what an agent command did (activityBus.ts,
// reported by the executor) flashes over the canvas and fades out over 1.5 s: green = added,
// accent = changed, red dashed = deleted (where it was); a lone arrow or line is traced along its
// path; more than MAX_UNITS outlines = one outline around the changed area with a count. A DOM
// overlay over the active tab's canvas like PinMarks / QuickConnect's outline: never part of the
// scene, of exports or of the undo history. Changes made while the tab was not shown play when it
// is shown again. With `follow`, the view moves to the changes once commands pause, and never while
// the user is dragging, drawing or typing.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { activityUnits, contains, liveIds, mergeChanges, unionBox, type ActivityChange, type ActivityEl, type Box, type Unit } from "../../shared/agentActivity";
import { onActivity, setShownTab, takeUnseen } from "./activityBus";
import { selectInApp } from "./selectOps";

/** The outline pops in over this long and fades out over FADE_MS at the end of its time. */
const POP_MS = 250;
const FADE_MS = 600;
/** Follow waits for commands to pause this long, then shows them all at once. */
export const FOLLOW_SETTLE_MS = 500;

interface Props {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  show: boolean;
  follow: boolean;
  /** How long a highlight stays (ms); Infinity = until a click on the drawing or Esc. */
  hold: number;
}

interface Flash {
  key: number;
  method: string;
  units: Unit[];
  ids: string[];
  until: number;
}

interface DrawnUnit {
  kind: Unit["kind"];
  rect: { x: number; y: number; w: number; h: number };
  path?: string;
  label?: string;
}

interface Drawn {
  key: number;
  method: string;
  ids: string;
  units: DrawnUnit[];
}

/** The part of the scene the canvas shows now. */
export function visibleScene(st: AppState): Box {
  const z = st.zoom.value;
  return { x: -st.scrollX, y: -st.scrollY, width: st.width / z, height: st.height / z };
}

/** The user is in the middle of something: dragging, resizing, drawing, typing, panning. */
export function userBusy(st: AppState): boolean {
  return st.cursorButton === "down" || !!st.editingTextElement || !!st.newElement || !!st.multiElement || !!st.resizingElement || st.selectedElementsAreBeingDragged || st.isRotating;
}

/**
 * Brings `ids` into view: left alone when already visible, centred when they fit at the current
 * zoom, else zoomed out to fit. View only (not an undo step).
 */
export function showElements(api: ExcalidrawImperativeAPI, ids: readonly string[]): void {
  const scene = api.getSceneElements();
  const boxes = activityUnits(
    ids.map((id) => ({ id, kind: "changed" as const })),
    scene as unknown as ActivityEl[],
    Infinity,
  ).map((u) => u.box);
  if (!boxes.length) return;
  const box = unionBox(boxes);
  const st = api.getAppState();
  const view = visibleScene(st);
  if (contains(view, box, 16 / st.zoom.value)) return;
  const set = new Set(ids);
  const els = scene.filter((e) => set.has(e.id)) as ExcalidrawElement[];
  const fits = box.width <= view.width * 0.9 && box.height <= view.height * 0.9;
  api.scrollToContent(els, fits ? { animate: true, duration: 300 } : { fitToViewport: true, viewportZoomFactor: 0.85, animate: true, duration: 300 });
}

/** Select `ids` (whole groups, like a click) and bring them into view. Returns how many were found. */
export function revealElements(api: ExcalidrawImperativeAPI, ids: readonly string[]): number {
  const live = new Set(api.getSceneElements().map((e) => e.id));
  const found = ids.filter((id) => live.has(id));
  if (!found.length) return 0;
  selectInApp(api, found);
  showElements(api, found);
  return found.length;
}

export function AgentActivity({ tabId, getApi, show, follow, hold }: Props) {
  const flashes = useRef<Flash[]>([]);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const last = useRef("");
  const opts = useRef({ show, follow, hold });
  opts.current = { show, follow, hold };

  useEffect(() => {
    let raf = 0;
    let key = 0;
    let disposed = false;
    // Follow: changes since the view last moved, shown once commands pause and the user is idle.
    let pending: ActivityChange[][] = [];
    let followTimer = 0;

    const tick = () => {
      raf = 0;
      const api = getApi();
      const now = Date.now();
      flashes.current = flashes.current.filter((f) => f.until > now);
      const st = api?.getAppState();
      const next: Drawn[] = st
        ? flashes.current.map((f) => {
            const z = st.zoom.value;
            const sx = (x: number) => (x + st.scrollX) * z + st.offsetLeft;
            const sy = (y: number) => (y + st.scrollY) * z + st.offsetTop;
            return {
              key: f.key,
              method: f.method,
              ids: f.ids.join(" "),
              units: f.units.map((u) => ({
                kind: u.kind,
                rect: { x: sx(u.box.x), y: sy(u.box.y), w: u.box.width * z, h: u.box.height * z },
                ...(u.path ? { path: u.path.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ") } : {}),
                ...(u.label ? { label: u.label } : {}),
              })),
            };
          })
        : [];
      const k = next.map((d) => `${d.key}:${d.units.map((u) => `${Math.round(u.rect.x)},${Math.round(u.rect.y)},${Math.round(u.rect.w)},${Math.round(u.rect.h)}`).join(";")}`).join("|");
      if (k !== last.current) {
        last.current = k;
        setDrawn(next);
      }
      if (flashes.current.length) raf = requestAnimationFrame(tick);
    };

    const flash = (api: ExcalidrawImperativeAPI, method: string, changes: ActivityChange[]) => {
      if (!opts.current.show) return;
      const units = activityUnits(changes, api.getSceneElementsIncludingDeleted() as unknown as ActivityEl[]);
      if (!units.length) return;
      flashes.current.push({ key: ++key, method, units, ids: changes.map((c) => c.id), until: Date.now() + Math.max(opts.current.hold, POP_MS + FADE_MS) });
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const followNow = () => {
      followTimer = 0;
      const api = getApi();
      if (!api || !opts.current.follow) {
        pending = [];
        return;
      }
      // Never move the view under the user's hands: try again once they let go.
      if (userBusy(api.getAppState())) {
        followTimer = window.setTimeout(followNow, 300);
        return;
      }
      const ids = liveIds(mergeChanges(pending));
      pending = [];
      if (ids.length) showElements(api, ids);
    };
    const queueFollow = (changes: ActivityChange[]) => {
      if (!opts.current.follow) return;
      pending.push(changes);
      window.clearTimeout(followTimer);
      followTimer = window.setTimeout(followNow, FOLLOW_SETTLE_MS);
    };

    setShownTab(tabId);
    // Changes made while this tab was not shown play once, as one flash.
    const replay = () => {
      if (disposed) return;
      const api = getApi();
      if (!api || api.getAppState().isLoading) {
        raf = requestAnimationFrame(replay);
        return;
      }
      raf = 0;
      const missed = takeUnseen(tabId);
      if (!missed.length) return;
      const changes = mergeChanges(missed.map((a) => a.changes));
      flash(api, "replay", changes);
      queueFollow(changes);
    };
    replay();

    // A click on the drawing or Esc clears the highlights (the only way for "until click").
    const clear = () => {
      if (!flashes.current.length) return;
      flashes.current = [];
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.(`[data-md-tab="${tabId}"]`)) clear();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);

    const off = onActivity((a) => {
      if (a.tabId !== tabId) return;
      const api = getApi();
      if (!api) return;
      flash(api, a.method, a.changes);
      queueFollow(a.changes);
    });
    return () => {
      disposed = true;
      off();
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      setShownTab(null);
      window.clearTimeout(followTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [tabId, getApi]);

  useEffect(() => {
    if (!show) {
      flashes.current = [];
      last.current = "";
      setDrawn([]);
    }
  }, [show]);

  // Pop in, hold, fade over the last FADE_MS (no fade while sticky: a click clears it).
  const timing = (Number.isFinite(hold) ? { "--md-agent-fade-at": `${Math.max(POP_MS, hold - FADE_MS)}ms` } : { animationName: "md-agent-in" }) as CSSProperties;
  const traces = drawn.flatMap((d) => d.units.filter((u) => u.path).map((u, i) => ({ key: `${d.key}-${i}`, u, d })));
  return (
    <>
      {drawn.map((d) => (
        <div key={d.key} className="md-agent-flashes" data-method={d.method} data-ids={d.ids}>
          {d.units
            .filter((u) => !u.path)
            .map((u, i) => (
              <div
                key={i}
                className="md-agent-flash md-agent-box"
                data-kind={u.kind}
                style={{ left: u.rect.x - 5, top: u.rect.y - 5, width: u.rect.w + 10, height: u.rect.h + 10, ...timing }}
              >
                {u.label && <span className="md-agent-area-label">{u.label}</span>}
              </div>
            ))}
        </div>
      ))}
      {!!traces.length && (
        <svg className="md-agent-traces" aria-hidden="true">
          {traces.map(({ key, u, d }) => (
            <polyline key={key} className="md-agent-flash md-agent-trace" data-kind={u.kind} data-method={d.method} points={u.path} style={timing} />
          ))}
        </svg>
      )}
    </>
  );
}
