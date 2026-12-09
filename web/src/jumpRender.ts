// Line jumps at crossings (model in shared/lineJumps.ts), drawn by a `wrap` stage
// of the element pipeline (web/src/elementPipeline.ts) on screen, in canvas exports (PNG/JPG/WebP/PPTX,
// thumbnails, the headless CLI) and in SVG/HTML/PDF exports. No Excalidraw patch of its own:
// - canvas: the arrow is drawn by Excalidraw as usual inside an even-odd clip that leaves out each jump
//   stretch, then an arc (arc style) is stroked over each stretch in the arrow's colour, width and dash;
// - SVG: Excalidraw renders the arrow into our own <g>, which gets a <mask> cutting the stretches, and the
//   arcs are <path data-md-jump-arc> elements with the stroke attributes of the arrow's own path (so a
//   dark export, whose colours Excalidraw pre-darkens, matches).
// Crossings depend on the OTHER arrows: they are computed from the map of elements Excalidraw renders
// with (canvas: `allElementsMap`, SVG: `elementsMap`; map order = stacking order) and cached per
// signature of every line's id + version. Excalidraw's own shape and element-canvas caches never hold a
// jump (it is applied around them at draw time), and the static canvas redraws every element on each
// scene change, so moving a crossing arrow redraws the jump without invalidating any cache.
import { DASH_STYLES, NATIVE_DASH, dashOf } from "../../shared/dash";
import { arcPath, arcSide, cutPolygon, jumpable, jumpOf, jumpSpansIn, type JumpSpan } from "../../shared/lineJumps";
import { isHidden, registerStage, type El } from "./elementPipeline";

const SVG_NS = "http://www.w3.org/2000/svg";

type Loose = Record<string, unknown>;
type LineEl = El & {
  x: number;
  y: number;
  angle?: number;
  points?: [number, number][];
  strokeWidth?: number;
  strokeColor?: string;
  strokeStyle?: string;
  roughness?: number;
  opacity?: number;
  roundness?: unknown;
  elbowed?: boolean;
  customData?: Loose;
};

declare global {
  // eslint-disable-next-line no-var
  var __mydrawJumpDraws: { canvas: number; svg: number; spans: number; computed: number } | undefined;
}
const draws = (globalThis.__mydrawJumpDraws ??= { canvas: 0, svg: 0, spans: 0, computed: 0 });

// ---------- crossings per scene ----------

interface SceneIndex {
  sig: string;
  lines: LineEl[];
  byId: Map<string, LineEl>;
  spans: Map<string, JumpSpan[]>;
}

/** Recent indexes by signature (several maps may show the same scene: screen, thumbnails, exports). */
const bySig = new Map<string, SceneIndex>();
const byMap = new WeakMap<object, { tick: number; index: SceneIndex }>();
let tick = 0;
let tickQueued = false;

/** One render pass = one task: the index of a map is rebuilt at most once per task. */
function currentTick() {
  if (!tickQueued) {
    tickQueued = true;
    queueMicrotask(() => {
      tick++;
      tickQueued = false;
    });
  }
  return tick;
}

function indexOf(map: Map<string, LineEl>): SceneIndex {
  const t = currentTick();
  const hit = byMap.get(map);
  if (hit && hit.tick === t) return hit.index;
  const lines: LineEl[] = [];
  const parts: string[] = [];
  for (const el of map.values()) {
    if (!el || !jumpable(el as never) || isHidden(el)) continue;
    lines.push(el);
    parts.push(`${el.id}:${el.version}:${el.versionNonce}`);
  }
  const sig = parts.join("|");
  let index = bySig.get(sig);
  if (!index) {
    index = { sig, lines, byId: new Map(lines.map((l) => [l.id, l])), spans: new Map() };
    bySig.set(sig, index);
    if (bySig.size > 8) bySig.delete(bySig.keys().next().value as string);
  }
  byMap.set(map, { tick: t, index });
  return index;
}

function spansFor(el: LineEl, map: unknown): JumpSpan[] {
  if (!(map instanceof Map)) return [];
  const index = indexOf(map as Map<string, LineEl>);
  // The element drawn may be a copy (dimmed by a trace; SVG export draws copies moved to the export's
  // origin while the map keeps the originals): find it by id, compute in map coordinates, then shift.
  const live = index.byId.get(el.id);
  if (!live) return [];
  let spans = index.spans.get(el.id);
  if (!spans) {
    spans = jumpSpansIn(live as never, index.lines as never);
    index.spans.set(el.id, spans);
    draws.computed++;
  }
  const dx = el.x - live.x;
  const dy = el.y - live.y;
  if (!dx && !dy) return spans;
  const m = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
  return spans.map((s) => ({ ...s, a: m(s.a), b: m(s.b), c: m(s.c) }));
}

const wants = (el: El) => {
  const e = el as LineEl;
  return (e.type === "arrow" || e.type === "line") && !!jumpOf(e) && jumpable(e as never);
};

/** Thickness of the stretch cut out of the drawn line (room for a rough stroke's wobble). */
const cutThickness = (el: LineEl) => (el.strokeWidth ?? 1) * 2 + 4 + (el.roughness ?? 0) * 4;

// ---------- canvas ----------

function dashFor(el: LineEl): number[] {
  const w = el.strokeWidth ?? 1;
  const own = dashOf(el as never);
  if (own) return DASH_STYLES[own].pattern(w);
  if (el.strokeStyle === "dashed") return NATIVE_DASH.dashed(w);
  if (el.strokeStyle === "dotted") return NATIVE_DASH.dotted(w);
  return [];
}

function canvasJump(next: (...a: unknown[]) => unknown, args: unknown[]): unknown {
  const [el, , allElementsMap, , ctx, , appState] = args as [LineEl, unknown, unknown, unknown, CanvasRenderingContext2D, unknown, { scrollX: number; scrollY: number }];
  const spans = spansFor(el, allElementsMap);
  if (!spans.length) return next(...args);
  const sx = appState.scrollX;
  const sy = appState.scrollY;
  const thick = cutThickness(el);
  ctx.save();
  let out: unknown;
  try {
    const clip = new Path2D();
    // A huge rectangle minus the jump stretches (even-odd).
    clip.rect(-1e7, -1e7, 2e7, 2e7);
    for (const s of spans) {
      const poly = cutPolygon(s, thick);
      clip.moveTo(poly[0].x + sx, poly[0].y + sy);
      for (const p of poly.slice(1)) clip.lineTo(p.x + sx, p.y + sy);
      clip.closePath();
    }
    ctx.clip(clip, "evenodd");
    out = next(...args);
  } finally {
    ctx.restore();
  }
  draws.canvas++;
  draws.spans += spans.length;
  if (jumpOf(el)?.style !== "arc") return out;
  ctx.save();
  try {
    ctx.globalAlpha *= (el.opacity ?? 100) / 100;
    ctx.strokeStyle = el.strokeColor ?? "#1e1e1e";
    ctx.lineWidth = el.strokeWidth ?? 1;
    ctx.lineCap = "round";
    ctx.setLineDash(dashFor(el));
    for (const s of spans) {
      const { sweep } = arcSide(s.u);
      const a0 = Math.atan2(-s.u.y, -s.u.x);
      ctx.beginPath();
      ctx.arc(s.c.x + sx, s.c.y + sy, s.r, a0, a0 + Math.PI, sweep === 0);
      ctx.stroke();
    }
  } finally {
    ctx.restore();
  }
  return out;
}

// ---------- SVG ----------

let maskSeq = 0;

function svgJump(next: (...a: unknown[]) => unknown, args: unknown[]): unknown {
  const [el, elementsMap, rsvg, svgRoot, files, offsetX, offsetY, renderConfig] = args as [LineEl, unknown, unknown, SVGElement, unknown, number, number, unknown];
  const spans = spansFor(el, elementsMap);
  // Excalidraw passes the element's own position in the SVG (scene x + export offset), not the offset.
  const ox = offsetX - el.x;
  const oy = offsetY - el.y;
  if (!spans.length) return next(...args);
  const doc = svgRoot.ownerDocument;
  const inner = doc.createElementNS(SVG_NS, "g");
  const out = next(el, elementsMap, rsvg, inner, files, offsetX, offsetY, renderConfig);
  if (!inner.childNodes.length) return out;
  const jump = jumpOf(el)!;
  const outer = doc.createElementNS(SVG_NS, "g");
  outer.setAttribute("data-md-jump", jump.style);
  // Mask: white everywhere the arrow can be, black over each stretch.
  const id = `md-jump-${String(el.id).replace(/[^\w-]/g, "_")}-${++maskSeq}`;
  const mask = doc.createElementNS(SVG_NS, "mask");
  mask.setAttribute("id", id);
  mask.setAttribute("maskUnits", "userSpaceOnUse");
  const xs = spans.flatMap((s) => [s.a.x, s.b.x]);
  const pad = 1e5; // the arrow's own extent doesn't matter; keep the white area generous
  const white = doc.createElementNS(SVG_NS, "rect");
  white.setAttribute("x", String(Math.min(...xs) + ox - pad));
  white.setAttribute("y", String(Math.min(...spans.map((s) => s.a.y)) + oy - pad));
  white.setAttribute("width", String(2 * pad));
  white.setAttribute("height", String(2 * pad));
  white.setAttribute("fill", "#fff");
  mask.appendChild(white);
  const thick = cutThickness(el);
  for (const s of spans) {
    const poly = doc.createElementNS(SVG_NS, "polygon");
    poly.setAttribute("points", cutPolygon(s, thick).map((p) => `${p.x + ox},${p.y + oy}`).join(" "));
    poly.setAttribute("fill", "#000");
    mask.appendChild(poly);
  }
  mask.setAttribute("x", white.getAttribute("x")!);
  mask.setAttribute("y", white.getAttribute("y")!);
  mask.setAttribute("width", white.getAttribute("width")!);
  mask.setAttribute("height", white.getAttribute("height")!);
  inner.setAttribute("mask", `url(#${id})`);
  outer.appendChild(mask);
  outer.appendChild(inner);
  if (jump.style === "arc") {
    // Stroke attributes of the arrow's own line (first stroked path), so colours match in dark exports.
    const own = [...inner.querySelectorAll("path")].find((p) => {
      const s = p.getAttribute("stroke");
      return s && s !== "none";
    });
    const opacity = (el.opacity ?? 100) / 100;
    const arcs = doc.createElementNS(SVG_NS, "g");
    if (opacity < 1) arcs.setAttribute("opacity", String(opacity));
    for (const s of spans) {
      const p = doc.createElementNS(SVG_NS, "path");
      const d = arcPath({ ...s, a: { x: s.a.x + ox, y: s.a.y + oy }, b: { x: s.b.x + ox, y: s.b.y + oy } });
      p.setAttribute("d", d);
      p.setAttribute("data-md-jump-arc", "");
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", own?.getAttribute("stroke") ?? el.strokeColor ?? "#1e1e1e");
      p.setAttribute("stroke-width", String(el.strokeWidth ?? 1));
      p.setAttribute("stroke-linecap", "round");
      const dash = own?.getAttribute("stroke-dasharray");
      if (dash) p.setAttribute("stroke-dasharray", dash);
      arcs.appendChild(p);
    }
    outer.appendChild(arcs);
  }
  svgRoot.appendChild(outer);
  draws.svg++;
  draws.spans += spans.length;
  return out;
}

// Inside the shadow (order 10): a shadow follows the jumped line.
registerStage({ id: "jumps", order: 20, wrap: { wants, canvas: canvasJump, svg: svgJump } });
