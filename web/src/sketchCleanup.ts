// Sketch cleanup (plan-upgrades item 18), renderer side: freehand pen strokes -> real shapes and
// arrows at the same place and size (shared/shapeRecognize.ts recognises them). Arrows whose ends
// touch a shape (a new one or one already there) are bound to it. New elements take the stroke's
// colour and width and the drawing style's sloppiness (Sketch = rough), one undo step.
// "Recognise shapes while drawing" (Settings.recognizeShapes) runs `recognizeNewStroke` on each
// finished stroke as its own undo step, so ⌘Z brings the stroke back.
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { planSketch, type Recognized, type SketchPlan, type Stroke, type Target } from "../../shared/shapeRecognize";
import { addBound, buildElements, randomId } from "./agent/sceneOps";
import { commitElements } from "./uiActions";

type El = ExcalidrawElement;
type Loose = Record<string, unknown>;

export interface CleanupResult {
  /** New elements: id + kind (arrows with what they are bound to). */
  shapes: { id: string; kind: Recognized["kind"]; from?: string; to?: string }[];
  /** Freehand strokes left as they were (unclear, or handwriting). */
  left: string[];
  /** Of those, the ones that look like handwriting. */
  text: string[];
  /** Strokes replaced. */
  removed: number;
}

const BINDABLE = new Set(["rectangle", "ellipse", "diamond", "image"]);

/** A freehand element as a stroke in scene coordinates. */
export function strokeOf(el: ExcalidrawFreeDrawElement): Stroke {
  return { id: el.id, points: el.points.map(([x, y]) => [el.x + x, el.y + y]), time: el.updated };
}

function targetsOf(scene: readonly El[], skip: ReadonlySet<string>): Target[] {
  return scene.filter((e) => !e.isDeleted && BINDABLE.has(e.type) && !skip.has(e.id)).map((e) => ({ id: e.id, x: e.x, y: e.y, width: e.width, height: e.height }));
}

/** The freehand strokes among `ids` (with their groups' members), or every one in the drawing. */
export function freehandOf(api: ExcalidrawImperativeAPI, ids?: readonly string[]): ExcalidrawFreeDrawElement[] {
  const live = api.getSceneElements();
  if (!ids) return live.filter((e) => e.type === "freedraw") as unknown as ExcalidrawFreeDrawElement[];
  const want = new Set(ids);
  const groups = new Set(live.filter((e) => want.has(e.id)).flatMap((e) => e.groupIds));
  return live.filter((e) => e.type === "freedraw" && (want.has(e.id) || e.groupIds.some((g) => groups.has(g)))) as unknown as ExcalidrawFreeDrawElement[];
}

/** Turns a plan into new elements (via buildElements: bound arrows, drawing-style defaults). */
function build(api: ExcalidrawImperativeAPI, plan: SketchPlan, strokes: Map<string, ExcalidrawFreeDrawElement>) {
  const st = api.getAppState();
  const scene = api.getSceneElements();
  const ids = plan.shapes.map(() => randomId());
  const ref = (b: { index: number } | { id: string } | undefined) => (!b ? undefined : "index" in b ? ids[b.index] : b.id);
  const skeletons: Loose[] = [];
  const halfBound: { id: string; end: "start" | "end"; target: string }[] = [];
  const out: CleanupResult["shapes"] = [];
  plan.shapes.forEach((s, i) => {
    const src = strokes.get(s.strokeIds[0]);
    const look: Loose = src ? { strokeColor: src.strokeColor, strokeWidth: Math.max(1, Math.min(4, src.strokeWidth)), opacity: src.opacity } : {};
    const id = ids[i];
    if (s.kind === "rectangle" || s.kind === "ellipse" || s.kind === "diamond") {
      skeletons.push({ type: s.kind, id, x: s.x, y: s.y, width: s.width, height: s.height, ...look, backgroundColor: "transparent" });
      out.push({ id, kind: s.kind });
      return;
    }
    if (s.kind === "triangle" && s.points) {
      const [a, ...rest] = s.points;
      skeletons.push({ type: "line", id, x: a[0], y: a[1], points: [[0, 0], ...rest.map((p) => [p[0] - a[0], p[1] - a[1]]), [0, 0]], ...look });
      out.push({ id, kind: s.kind });
      return;
    }
    if (!s.points) return;
    const bind = plan.bindings.find((b) => b.shape === i);
    const from = ref(bind?.start);
    const to = ref(bind?.end);
    const heads = {
      startArrowhead: s.kind === "arrow" && (s.head === "start" || s.head === "both") ? "arrow" : null,
      endArrowhead: s.kind === "arrow" && (s.head === "end" || s.head === "both" || !s.head) ? "arrow" : null,
    };
    if (s.kind === "curve") {
      // A smooth curve through the stroke's points (rounded line); bound ends make it an arrow without
      // heads (only arrows bind).
      const [p0] = s.points;
      const rel = s.points.map((p) => [p[0] - p0[0], p[1] - p0[1]]);
      skeletons.push({ type: from || to ? "arrow" : "line", id, x: p0[0], y: p0[1], points: rel, roundness: { type: 2 }, ...look, startArrowhead: null, endArrowhead: null });
      if (from) halfBound.push({ id, end: "start", target: from });
      if (to) halfBound.push({ id, end: "end", target: to });
      out.push({ id, kind: s.kind, ...(from ? { from } : {}), ...(to ? { to } : {}) });
      return;
    }
    if (from && to) {
      // A connector between two shapes: an arrow (a plain line has no heads; only arrows bind).
      skeletons.push({ type: "arrow", id, from, to, ...look, ...heads });
      out.push({ id, kind: s.kind, from, to });
      return;
    }
    const [p0, p1] = [s.points[0], s.points[s.points.length - 1]];
    const one = from ?? to;
    skeletons.push({ type: s.kind === "line" && !one ? "line" : "arrow", id, x: p0[0], y: p0[1], points: [[0, 0], [p1[0] - p0[0], p1[1] - p0[1]]], ...look, ...heads });
    if (one) halfBound.push({ id, end: from ? "start" : "end", target: one });
    out.push({ id, kind: s.kind, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  });
  const r = buildElements(skeletons, scene, st);
  const added = [...r.added];
  const changed = new Map(r.changed.map((c) => [c.id, c]));
  const find = (id: string) => added.find((a) => a.id === id) ?? changed.get(id) ?? scene.find((e) => e.id === id);
  const put = (el: El) => {
    const i = added.findIndex((a) => a.id === el.id);
    if (i >= 0) added[i] = el;
    else changed.set(el.id, el);
  };
  // Curves stay rounded (whatever the skeleton conversion does with roundness).
  const curves = new Set(out.filter((o) => o.kind === "curve").map((o) => o.id));
  for (let i = 0; i < added.length; i++) if (curves.has(added[i].id)) added[i] = { ...added[i], roundness: { type: 2 } } as El;
  // Ends on a shape bound one by one (Excalidraw keeps them on the shape when it moves).
  for (const h of halfBound) {
    const arrow = find(h.id);
    const target = find(h.target);
    if (!arrow || !target) continue;
    put({ ...arrow, [h.end === "start" ? "startBinding" : "endBinding"]: { elementId: target.id, focus: 0, gap: 4 } } as El);
    put(addBound(target, { id: h.id, type: "arrow" }));
  }
  // New shapes join the frame of the strokes they replace.
  const frameId = strokes.values().next().value?.frameId ?? null;
  if (frameId) for (let i = 0; i < added.length; i++) added[i] = { ...added[i], frameId } as El;
  return { added, changed: [...changed.values()], shapes: out };
}

/**
 * Clean up sketch: recognises the freehand strokes (`ids`, else all), replaces the clear ones with
 * shapes and arrows (one undo step) and selects them. `minConfidence` 0..1 (default 0.5).
 */
export function cleanUpSketch(api: ExcalidrawImperativeAPI, ids?: readonly string[], opts: { minConfidence?: number; select?: boolean } = {}): CleanupResult {
  const strokes = freehandOf(api, ids);
  if (!strokes.length) return { shapes: [], left: [], text: [], removed: 0 };
  const byId = new Map(strokes.map((s) => [s.id, s]));
  const plan = planSketch(strokes.map(strokeOf), targetsOf(api.getSceneElements(), new Set(byId.keys())), { minConfidence: opts.minConfidence ?? 0.5 });
  if (!plan.shapes.length) return { shapes: [], left: plan.left, text: plan.text, removed: 0 };
  const built = build(api, plan, byId);
  const gone = plan.shapes.flatMap((s) => s.strokeIds).map((id) => newElementWith(byId.get(id)!, { isDeleted: true }));
  commitElements(api, [...built.changed, ...gone], built.added, opts.select === false ? undefined : ({ selectedElementIds: Object.fromEntries(built.shapes.map((s) => [s.id, true])) } as never));
  return { shapes: built.shapes, left: plan.left, text: plan.text, removed: gone.length };
}

/** While drawing: a clear single stroke becomes its shape (high bar), its own undo step. Null = left alone. */
export function recognizeNewStroke(api: ExcalidrawImperativeAPI, el: ExcalidrawFreeDrawElement): CleanupResult | null {
  const plan = planSketch([strokeOf(el)], targetsOf(api.getSceneElements(), new Set([el.id])), { minConfidence: 0.8 });
  if (plan.shapes.length !== 1 || plan.left.length) return null;
  return cleanUpSketch(api, [el.id], { minConfidence: 0.8, select: false });
}
