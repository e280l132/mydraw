// Flow animation in the element pipeline (plan-upgrades item 27; model in shared/flow.ts):
// - screen: the static canvas draws a flow arrow fully transparent (an `opacity` stage, 0 on screen only)
//   while a FlowOverlay is mounted, which draws the moving copy. NOT a `skip` stage: a skipped element
//   is also unselectable and missing from exports.
// - exports (PNG, PPTX, thumbnails): the arrow is drawn as usual, dashed and still.
// - SVG / HTML / PDF exports: a `wrap` stage marks the arrow's dashed paths with the `md-flow` class and
//   its speed; `addFlowStyle` puts the @keyframes into the exported <svg> when any path carries the class.
// Registered on import; main.tsx imports this module before anything renders.
import { FLOW_CLASS, flowCss, flowOf, flowStyleFor } from "../../shared/flow";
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
      const el = args[0] as El & { strokeStyle?: string; strokeWidth?: number };
      const svgRoot = args[3] as SVGElement;
      const flow = flowOf(el);
      const before = svgRoot.childNodes.length;
      const out = (next as AnyFn)(...args);
      if (!flow) return out;
      const style = flowStyleFor(el, flow);
      // The arrow's own dashed paths (arrowheads are drawn solid): they march; nothing else does.
      for (let i = before; i < svgRoot.childNodes.length; i++) {
        const node = svgRoot.childNodes[i] as Element;
        if (node.nodeType !== 1) continue;
        const paths = node.tagName === "path" ? [node] : [...node.querySelectorAll("path")];
        for (const p of paths) {
          if (!p.getAttribute("stroke-dasharray")) continue;
          p.setAttribute("class", [p.getAttribute("class"), FLOW_CLASS].filter(Boolean).join(" "));
          p.setAttribute("style", `${p.getAttribute("style") ?? ""}${p.getAttribute("style") ? ";" : ""}${style}`);
          stats.svgPaths++;
        }
      }
      return out;
    },
  },
});

/** Add the animation's <style> to an exported SVG when it holds flow paths (idempotent). */
export function addFlowStyle(svg: SVGElement): void {
  if (!svg.querySelector(`.${FLOW_CLASS}`) || svg.querySelector("style[data-md-flow]")) return;
  const style = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "style");
  style.setAttribute("data-md-flow", "");
  style.textContent = flowCss();
  svg.insertBefore(style, svg.firstChild);
}
