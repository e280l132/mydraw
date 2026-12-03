// Single-file HTML viewer: the exported SVG inline, pan (drag) / zoom (wheel, pinch buttons,
// double-click to fit) and working links (Excalidraw wraps linked elements in <a>). The drawing's
// flows (item 29) come along as step pictures played by the shared step player (shared/htmlRuntime.ts).
import { ACTIONS_SCRIPT, STEP_PLAYER_CSS, STEP_PLAYER_SCRIPT } from "./htmlRuntime";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Drop the XML prolog and any script/event-handler/javascript: content from SVG text. */
export function sanitizeSvg(svg: string): string {
  return svg
    .replace(/^\s*<\?xml[^>]*\?>\s*/i, "")
    .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/(href\s*=\s*["'])\s*javascript:[^"']*/gi, "$1#");
}

export interface HtmlFlowStep {
  caption: string;
  /** Name of the flow the step belongs to (differs from the flow's for a detailed sub-flow). */
  flow: string;
  depth: number;
  svg: string;
}

export interface HtmlFlow {
  name: string;
  steps: HtmlFlowStep[];
}

export interface HtmlOptions {
  title: string;
  svg: string;
  dark?: boolean;
  /** Page background (the drawing's own background when exported with one). */
  background?: string;
  /** Flows to play, one picture per step. */
  flows?: HtmlFlow[];
  /** Click actions (item 32): the state the hot spots in the SVG switch (shared/htmlRuntime.ts ACTIONS_SCRIPT). */
  actions?: HtmlActions;
}

export interface HtmlActions {
  /** Layer id -> visible at export. */
  layers: Record<string, boolean>;
  /** Rule set -> on at export. */
  rules: Record<string, boolean>;
  /** Frame id -> its box in SVG coordinates (go to page zooms there). */
  frames: Record<string, { x: number; y: number; w: number; h: number }>;
  /** Flow id -> index of its player (data-play). */
  flows: Record<string, number>;
}

/** JSON for an inline <script type="application/json"> (never closes the tag). */
export const inlineJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The flow buttons and the step player's markup (empty without flows). */
export function flowsHtml(flows: readonly HtmlFlow[] | undefined): string {
  const list = (flows ?? []).filter((f) => f.steps.length);
  if (!list.length) return "";
  const buttons = list.map((f, n) => `<button type="button" data-play="${n}" title="Play this flow step by step">▶ ${esc(f.name)}</button>`).join("");
  const players = list
    .map(
      (f) =>
        `<div class="md-flow" hidden data-name="${esc(f.name)}">${f.steps
          .map(
            (s, k) =>
              `<section class="md-step" data-step="${k}" hidden><div class="md-step-text"><div class="md-step-crumb">${esc(s.depth > 0 ? `${f.name} › ${s.flow}` : f.name)}</div><div class="md-step-caption">${esc(s.caption)}</div></div><div class="md-step-pic">${sanitizeSvg(s.svg)}</div></section>`,
          )
          .join("")}</div>`,
    )
    .join("");
  return `<div id="flows">${buttons}</div>
<div id="player" hidden>${players}<div id="player-bar"><button type="button" id="player-prev" title="Previous (←)">←</button><span id="player-count"></span><button type="button" id="player-next" title="Next (→ or space)">→</button><button type="button" id="player-close" title="Back to the diagram (Esc)">Close</button></div></div>`;
}

const SCRIPT = `
(() => {
  const stage = document.getElementById("stage");
  const svg = stage.querySelector("svg");
  const view = document.getElementById("view");
  let k = 1, x = 0, y = 0, moved = 0;
  const apply = () => { view.style.transform = "translate(" + x + "px," + y + "px) scale(" + k + ")"; };
  const fit = () => {
    const w = svg.viewBox.baseVal.width || svg.getBoundingClientRect().width;
    const h = svg.viewBox.baseVal.height || svg.getBoundingClientRect().height;
    svg.setAttribute("width", w); svg.setAttribute("height", h);
    k = Math.min(stage.clientWidth / w, stage.clientHeight / h, 1) * 0.95 || 1;
    x = (stage.clientWidth - w * k) / 2; y = (stage.clientHeight - h * k) / 2; apply();
  };
  const zoomAt = (f, cx, cy) => {
    const nk = Math.min(Math.max(k * f, 0.05), 40);
    x = cx - (cx - x) * (nk / k); y = cy - (cy - y) * (nk / k); k = nk; apply();
  };
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  let drag = null;
  stage.addEventListener("pointerdown", (e) => { drag = { px: e.clientX, py: e.clientY, x, y }; moved = 0; });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
    moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
    if (moved > 4) { x = drag.x + dx; y = drag.y + dy; apply(); }
  });
  window.addEventListener("pointerup", () => { drag = null; });
  // A drag that starts on a link must not follow it.
  stage.addEventListener("click", (e) => { if (moved > 4) { e.preventDefault(); e.stopPropagation(); } }, true);
  stage.addEventListener("dblclick", fit);
  const c = () => [stage.clientWidth / 2, stage.clientHeight / 2];
  document.getElementById("in").onclick = () => zoomAt(1.25, ...c());
  document.getElementById("out").onclick = () => zoomAt(0.8, ...c());
  document.getElementById("fit").onclick = fit;
  // Click actions (item 32): go to page zooms to a frame's box (SVG coordinates).
  window.__mdFitBox = (b) => {
    k = Math.min(stage.clientWidth / b.w, stage.clientHeight / b.h) * 0.95 || 1;
    x = (stage.clientWidth - b.w * k) / 2 - b.x * k; y = (stage.clientHeight - b.h * k) / 2 - b.y * k; apply();
  };
  window.addEventListener("resize", fit);
  fit();
})();`;

export function buildHtml(o: HtmlOptions): string {
  const bg = o.background && /^#[0-9a-f]{3,8}$/i.test(o.background) ? o.background : o.dark ? "#121212" : "#ffffff";
  const fg = o.dark ? "#e9ecef" : "#1e1e1e";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(o.title)}</title>
<style>
html, body { margin: 0; height: 100%; background: ${bg}; color: ${fg}; font: 14px system-ui, sans-serif; }
#stage { position: fixed; inset: 0; overflow: hidden; cursor: grab; touch-action: none; }
#stage:active { cursor: grabbing; }
#view { transform-origin: 0 0; position: absolute; left: 0; top: 0; }
#view svg { display: block; max-width: none; }
#bar { position: fixed; right: 12px; top: 12px; display: flex; gap: 6px; z-index: 1; }
#bar button { width: 32px; height: 32px; border: 1px solid #8884; border-radius: 6px; background: ${o.dark ? "#2b2b2b" : "#f1f3f5"}; color: ${fg}; font-size: 16px; cursor: pointer; }
${o.actions ? ".md-hot { cursor: pointer; } .md-hot:hover { fill-opacity: .06; }\n" : ""}#title { position: fixed; left: 12px; top: 12px; opacity: .6; z-index: 1; pointer-events: none; }
${o.flows?.some((f) => f.steps.length) ? STEP_PLAYER_CSS : ""}
</style>
</head>
<body>
<div id="title">${esc(o.title)}</div>
<div id="bar"><button id="in" title="Zoom in">+</button><button id="out" title="Zoom out">−</button><button id="fit" title="Fit (or double-click)">⤢</button></div>
<div id="stage"><div id="view">${sanitizeSvg(o.svg)}</div></div>
${flowsHtml(o.flows)}
<script>${SCRIPT}</script>
${o.flows?.some((f) => f.steps.length) ? `<script>${STEP_PLAYER_SCRIPT}</script>` : ""}
${o.actions ? `<script type="application/json" id="md-actions">${inlineJson(o.actions)}</script>\n<script>${ACTIONS_SCRIPT}</script>` : ""}
</body>
</html>
`;
}
