// Flow animation on screen (plan-upgrades item 27, shared/flow.ts): a canvas above the drawing
// (pointer-events: none, like GridOverlay) that redraws ONLY the flow arrows with a lineDashOffset that
// advances every animation frame. Their static copies are drawn fully transparent by the pipeline stage
// in flowRender.ts while an overlay exists, so the arrow is never seen twice. Same scroll and zoom as the
// drawing (DrawingView's `gridView`). The loop runs only while there are flow arrows, the tab is shown,
// the window is visible and the user does not prefer reduced motion (then the arrows stand still).
// The overlay draws the line and the common arrowheads cleanly (no sketch wobble): what the static
// canvas draws for the same arrow in "architect" roughness 0 is a close match; exports are exact.
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { dashOffsetAt, flowDashArray, flowOf, flowPeriod } from "../../shared/flow";
import { THEME_FILTER } from "./darkImages";
import { flowOverlayMounted } from "./flowRender";
import type { GridViewRef } from "./GridOverlay";

/** The fields of an Excalidraw arrow the overlay reads. */
export interface FlowArrow {
  id: string;
  type: string;
  x: number;
  y: number;
  points: readonly (readonly [number, number])[];
  strokeColor: string;
  strokeWidth: number;
  strokeStyle?: string;
  opacity?: number;
  roundness?: unknown;
  elbowed?: boolean;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  customData?: Record<string, unknown> | null;
  isDeleted?: boolean;
}

interface Props {
  /** The flow arrows of this drawing, kept current by DrawingView's onChange. */
  arrows: { current: readonly FlowArrow[] };
  viewRef: GridViewRef;
  dark: boolean;
  /** The tab is shown. */
  active: boolean;
  /** DrawingView calls this after each change of the scene or the view. */
  registerRedraw(fn: () => void): void;
}

type Pt = readonly [number, number];

/** Catmull-Rom through the points as cubic segments (how Excalidraw's curved arrows bend). */
function curveThrough(ctx: CanvasRenderingContext2D, pts: readonly Pt[]) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
}

const HEAD_SIZE: Record<string, number> = { arrow: 25, bar: 15, dot: 15, circle: 15, circle_outline: 15, triangle: 15, triangle_outline: 15, diamond: 12, diamond_outline: 12 };

/** An arrowhead at `tip`, pointing along (dx, dy) (from the previous point to the tip). */
function drawHead(ctx: CanvasRenderingContext2D, kind: string, tip: Pt, from: Pt, width: number) {
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (!len) return;
  const ux = dx / len;
  const uy = dy / len;
  // Short arrows get smaller heads (Excalidraw does the same).
  const size = Math.min(HEAD_SIZE[kind] ?? 25, len * 0.5 + width);
  const nx = -uy;
  const ny = ux;
  const at = (back: number, side: number): Pt => [tip[0] - ux * back + nx * side, tip[1] - uy * back + ny * side];
  ctx.setLineDash([]);
  ctx.beginPath();
  if (kind === "bar") {
    const a = at(0, size / 2);
    const b = at(0, -size / 2);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  } else if (kind === "dot" || kind === "circle" || kind === "circle_outline") {
    const c = at(size / 2, 0);
    ctx.arc(c[0], c[1], size / 2, 0, Math.PI * 2);
    if (kind === "circle_outline") ctx.stroke();
    else ctx.fill();
  } else if (kind === "triangle" || kind === "triangle_outline") {
    const a = at(size, size / 2.4);
    const b = at(size, -size / 2.4);
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.closePath();
    if (kind === "triangle") ctx.fill();
    ctx.stroke();
  } else if (kind === "diamond" || kind === "diamond_outline") {
    const m = at(size / 2, size / 2.2);
    const m2 = at(size / 2, -size / 2.2);
    const back = at(size, 0);
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(m[0], m[1]);
    ctx.lineTo(back[0], back[1]);
    ctx.lineTo(m2[0], m2[1]);
    ctx.closePath();
    if (kind === "diamond") ctx.fill();
    ctx.stroke();
  } else {
    // arrow, and the heads this overlay has no drawing for (cardinality marks): the open chevron
    const ang = (20 * Math.PI) / 180;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    for (const s of [1, -1]) {
      ctx.moveTo(tip[0], tip[1]);
      ctx.lineTo(tip[0] - (ux * cos - s * uy * sin) * size, tip[1] - (uy * cos + s * ux * sin) * size);
    }
    ctx.stroke();
  }
}

export function FlowOverlay({ arrows, viewRef, dark, active, registerRedraw }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);
  const live = useRef({ dark, active });
  live.current = { dark, active };
  const reduced = useRef(typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null);

  const draw = useCallback(
    (now: number) => {
      const c = canvas.current;
      const host = c?.parentElement;
      if (!c || !host) return;
      const dpr = window.devicePixelRatio || 1;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      const list = live.current.active ? arrows.current.filter((a) => !a.isDeleted && a.points.length >= 2) : [];
      c.dataset.flowCount = String(list.length);
      if (!list.length || !w || !h) return;
      const { scrollX, scrollY, zoom } = viewRef.current;
      const still = !!reduced.current?.matches;
      ctx.filter = live.current.dark ? THEME_FILTER : "none";
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, scrollX * zoom * dpr, scrollY * zoom * dpr);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      let first: number | null = null;
      for (const a of list) {
        const flow = flowOf(a);
        if (!flow) continue;
        const pts = a.points.map((p) => [a.x + p[0], a.y + p[1]] as Pt);
        ctx.save();
        ctx.globalAlpha = (a.opacity ?? 100) / 100;
        ctx.strokeStyle = a.strokeColor;
        ctx.fillStyle = a.strokeColor;
        ctx.lineWidth = a.strokeWidth;
        const offset = still ? 0 : dashOffsetAt(flow.speed, now, flowPeriod(a));
        first ??= offset;
        ctx.setLineDash(flowDashArray(a));
        ctx.lineDashOffset = offset;
        ctx.beginPath();
        if (a.roundness && !a.elbowed && pts.length > 2) curveThrough(ctx, pts);
        else {
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        }
        ctx.stroke();
        const n = pts.length;
        if (a.endArrowhead) drawHead(ctx, a.endArrowhead, pts[n - 1], pts[n - 2], a.strokeWidth);
        if (a.startArrowhead) drawHead(ctx, a.startArrowhead, pts[0], pts[1], a.strokeWidth);
        ctx.restore();
      }
      c.dataset.flowOffset = String(Math.round((first ?? 0) * 100) / 100);
    },
    [arrows, viewRef],
  );

  const animating = useCallback(() => live.current.active && arrows.current.length > 0 && !document.hidden && !reduced.current?.matches, [arrows]);

  const frame = useCallback(
    (t: number) => {
      raf.current = 0;
      draw(t);
      if (animating()) raf.current = requestAnimationFrame(frame);
    },
    [draw, animating],
  );

  const redraw = useCallback(() => {
    draw(performance.now());
    if (!raf.current && animating()) raf.current = requestAnimationFrame(frame);
  }, [draw, animating, frame]);

  useLayoutEffect(() => {
    registerRedraw(redraw);
    redraw();
  }, [registerRedraw, redraw, dark, active]);

  // While an overlay exists the static canvas hides flow arrows (flowRender.ts).
  useEffect(() => {
    flowOverlayMounted(true);
    return () => flowOverlayMounted(false);
  }, []);

  // Paused while the window is hidden; reduced motion is followed live.
  useEffect(() => {
    const mq = reduced.current;
    document.addEventListener("visibilitychange", redraw);
    mq?.addEventListener?.("change", redraw);
    return () => {
      document.removeEventListener("visibilitychange", redraw);
      mq?.removeEventListener?.("change", redraw);
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [redraw]);

  useEffect(() => {
    const host = canvas.current?.parentElement;
    if (!host) return;
    const ro = new ResizeObserver(redraw);
    ro.observe(host);
    return () => ro.disconnect();
  }, [redraw]);

  return <canvas ref={canvas} className="md-flow-canvas" aria-hidden="true" />;
}
