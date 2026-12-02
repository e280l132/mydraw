// Flow animation in the element pipeline (plan-upgrades item 27; model in shared/flow.ts):
// - screen: the static canvas draws a flow arrow fully transparent (an `opacity` stage, 0 on screen only)
//   while a FlowOverlay is mounted, which draws the moving copy. NOT a `skip` stage: a skipped element
//   is also unselectable and missing from exports.
// - exports (PNG, PPTX, thumbnails): the arrow is drawn as usual, dashed and still.
// - SVG / HTML / PDF exports: a `wrap` stage marks the arrow's dashed paths with the `md-flow` class
//   (dash styles), or adds animated layers (packets: SMIL animateMotion; pulse, comet: dash paths; both:
//   two lanes) or classes (breathe, draw); `addFlowStyle` puts the @keyframes into the exported <svg>.
// Registered on import; main.tsx imports this module before anything renders.
import {
  COMET_SLICES, FLOW_BREATHE_MS, FLOW_CLASS, FLOW_PX_PER_SECOND, PACKET_GAP, cometLength, drawSeconds, flattenPath, flowCss, flowDashArray, flowOf, flowStyleFor, measure, offsetPath, pathD, pulseLength,
  runSeconds, type Flow,
} from "../../shared/flow";
import { changed, registerStage, type El } from "./elementPipeline";

type AnyFn = (...args: unknown[]) => unknown;

declare global {
  // eslint-disable-next-line no-var
  var __mydrawFlowStats: { overlays: number; svgPaths: number; hidden: number } | undefined;
}
const stats = (globalThis.__mydrawFlowStats ??= { overlays: 0, svgPaths: 0, hidden: 0 });

/** A FlowOverlay mounted (true) or went away (false): while none exists, flow arrows stay visible on the static canvas. */
export function flowOverlayMounted(on: boolean) {
  const before = stats.overlays > 0;
  stats.overlays = Math.max(0, stats.overlays + (on ? 1 : -1));
  if (before !== stats.overlays > 0) changed();
}

const wants = (el: El) => !!flowOf(el);

registerStage({
  id: "flow",
  order: 30,
  opacity: (el, info) => {
    if (info?.exporting || stats.overlays === 0 || !flowOf(el)) return null;
    stats.hidden++;
    return 0;
  },
  wrap: {
    wants,
    canvas: (next, args) => next(...args),
    svg: (next, args) => {
      const el = args[0] as El & { strokeStyle?: string; strokeWidth?: number; points?: [number, number][]; roundness?: unknown; elbowed?: boolean; opacity?: number; strokeColor?: string };
      const svgRoot = args[3] as SVGElement;
      const offsetX = args[5] as number;
      const offsetY = args[6] as number;
      const flow = flowOf(el);
      const before = svgRoot.childNodes.length;
      const out = (next as AnyFn)(...args);
      if (!flow) return out;
      try {
        flowSvg(el, flow, svgRoot, before, offsetX, offsetY);
      } catch (e) {
        console.warn("mydraw: flow animation left out of an SVG", e);
      }
      return out;
    },
  },
});

const NS = "http://www.w3.org/2000/svg";
const setStyle = (n: Element, css: string) => n.setAttribute("style", [n.getAttribute("style"), css].filter(Boolean).join(";"));
const addClass = (n: Element, c: string) => n.setAttribute("class", [n.getAttribute("class"), c].filter(Boolean).join(" "));

/** Adds the animation for `flow` to what Excalidraw just drew for the arrow (the nodes of `svgRoot` after `before`). */
function flowSvg(
  el: El & { strokeStyle?: string; strokeWidth?: number; points?: [number, number][]; roundness?: unknown; elbowed?: boolean; opacity?: number; strokeColor?: string },
  flow: Flow,
  svgRoot: SVGElement,
  before: number,
  offsetX: number,
  offsetY: number,
) {
  const doc = svgRoot.ownerDocument;
  const nodes: Element[] = [];
  for (let i = before; i < svgRoot.childNodes.length; i++) if (svgRoot.childNodes[i].nodeType === 1) nodes.push(svgRoot.childNodes[i] as Element);
  const paths = nodes.flatMap((n) => (n.tagName === "path" ? [n] : [...n.querySelectorAll("path")]));
  const stroked = paths.filter((p) => (p.getAttribute("stroke") ?? "none") !== "none");
  const own = stroked[0];
  const style = flowStyleFor(el, flow);
  const w = el.strokeWidth ?? 2;
  const speed = flow.speed;

  if (flow.style === "dashes" || flow.style === "reverse") {
    // The arrow's own dashed paths march (arrowheads are drawn solid and stay).
    for (const p of paths) {
      if (!p.getAttribute("stroke-dasharray")) continue;
      addClass(p, FLOW_CLASS);
      setStyle(p, style);
      stats.svgPaths++;
    }
    return;
  }

  if (flow.style === "breathe") {
    const g = doc.createElementNS(NS, "g");
    addClass(g, `${FLOW_CLASS}-breathe`);
    setStyle(g, `--md-flow-t:${FLOW_BREATHE_MS[speed] / 1000}s`);
    for (const n of nodes) g.appendChild(n);
    svgRoot.appendChild(g);
    stats.svgPaths++;
    return;
  }

  const raw = (el.points ?? []).map((p) => [offsetX + p[0], offsetY + p[1]] as [number, number]);
  if (raw.length < 2 || !own) return;
  const poly = flattenPath(raw, !!el.roundness && !el.elbowed);
  const m = measure(poly);
  const L = Math.round(m.length * 100) / 100;
  const stroke = own.getAttribute("stroke") ?? el.strokeColor ?? "#1e1e1e";
  const group = doc.createElementNS(NS, "g");
  const op = (el.opacity ?? 100) / 100;
  if (op < 1) group.setAttribute("opacity", String(op));
  const mk = (d: string, width: number, extra: Record<string, string> = {}) => {
    const p = doc.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", stroke);
    p.setAttribute("stroke-width", String(Math.round(width * 100) / 100));
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    for (const [k, v] of Object.entries(extra)) p.setAttribute(k, v);
    group.appendChild(p);
    return p;
  };
  const fade = () => setStyle(own, "opacity:.45");

  if (flow.style === "both") {
    // Two lanes, one marching each way; the arrow's own line is replaced by them.
    const dash = own.getAttribute("stroke-dasharray") ?? flowDashArray(el).join(" ");
    for (const p of stroked) if (p.getAttribute("stroke-dasharray")) setStyle(p, "display:none");
    for (const [side, reverse] of [[1, false], [-1, true]] as const) {
      const p = mk(pathD(offsetPath(poly, side * w * 0.9)), w * 0.7, { "stroke-dasharray": dash });
      addClass(p, FLOW_CLASS);
      setStyle(p, flowStyleFor(el, flow, reverse));
      stats.svgPaths++;
    }
  } else if (flow.style === "packets") {
    fade();
    const r = Math.max(2.5, w * 1.4);
    const n = Math.max(1, Math.round(L / PACKET_GAP));
    const dur = L / FLOW_PX_PER_SECOND[speed];
    const d = pathD(poly);
    for (let k = 0; k < n; k++) {
      const c = doc.createElementNS(NS, "circle");
      c.setAttribute("r", String(r));
      c.setAttribute("fill", stroke);
      const motion = doc.createElementNS(NS, "animateMotion");
      motion.setAttribute("path", d);
      motion.setAttribute("dur", `${Math.round(dur * 1000) / 1000}s`);
      motion.setAttribute("begin", `${Math.round(-(dur / n) * k * 1000) / 1000}s`);
      motion.setAttribute("repeatCount", "indefinite");
      c.appendChild(motion);
      group.appendChild(c);
    }
    stats.svgPaths++;
  } else if (flow.style === "pulse" || flow.style === "comet") {
    fade();
    const tail = flow.style === "pulse" ? pulseLength(L) : cometLength(L);
    const D = L + tail;
    const t = runSeconds(speed, L, tail);
    const d = pathD(poly);
    const layers =
      flow.style === "pulse"
        ? [{ h: tail, o: tail, width: 2.6, alpha: 0.28 }, { h: tail, o: tail, width: 1.25, alpha: 1 }]
        : Array.from({ length: COMET_SLICES }, (_, i) => {
            const h = tail / COMET_SLICES;
            return { h, o: h * (i + 1), width: 1.3 - i * 0.04, alpha: Math.pow(1 - i / COMET_SLICES, 1.5) };
          });
    for (const ly of layers) {
      const p = mk(d, w * ly.width, {
        "stroke-dasharray": `${Math.round(ly.h * 100) / 100} ${Math.round((D + ly.h) * 100) / 100}`,
        "stroke-dashoffset": String(Math.round(ly.o * 100) / 100),
        "stroke-opacity": String(Math.round(ly.alpha * 100) / 100),
      });
      if (flow.style === "comet") p.setAttribute("stroke-linecap", "butt");
      addClass(p, `${FLOW_CLASS}-run`);
      setStyle(p, `--md-flow-d:${Math.round((ly.o - D) * 100) / 100};--md-flow-t:${t}s`);
      stats.svgPaths++;
    }
  } else {
    // draw: the line draws itself, then rests and starts over.
    addClass(own, `${FLOW_CLASS}-draw`);
    setStyle(own, `stroke-dasharray:${L};--md-flow-len:${L};--md-flow-t:${drawSeconds(speed, L)}s`);
    stats.svgPaths++;
    return;
  }
  svgRoot.appendChild(group);
}

/** Add the animation's <style> to an exported SVG when it holds flow paths (idempotent). */
export function addFlowStyle(svg: SVGElement): void {
  if (!svg.querySelector(`[class*="${FLOW_CLASS}"]`) || svg.querySelector("style[data-md-flow]")) return;
  const style = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "style");
  style.setAttribute("data-md-flow", "");
  style.textContent = flowCss();
  svg.insertBefore(style, svg.firstChild);
}
