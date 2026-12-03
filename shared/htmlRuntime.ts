// Small runtime for exported HTML files (shared/htmlExport.ts): a step player that shows one
// `.md-step` of a `.md-flow` at a time with previous / next, a counter and keys (← → space, Esc).
// Plain script text (no modules, no network) so it runs under the file's CSP `script-src 'unsafe-inline'`.
// Used by flows (plan-upgrades item 29); click actions (item 32, ACTIONS_SCRIPT below) jump to a flow through it:
// any element with `data-play="<n>"` starts flow n.

export const STEP_PLAYER_CSS = `
#player { position: fixed; inset: 0; z-index: 2; display: flex; flex-direction: column; background: inherit; }
#player[hidden], .md-flow[hidden], .md-step[hidden] { display: none; }
.md-flow, .md-step { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.md-step-pic { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 16px; }
.md-step-pic svg { width: 100%; height: 100%; max-width: 100%; max-height: 100%; }
.md-step-text { padding: 10px 16px 0; text-align: center; }
.md-step-crumb { font-size: 12px; opacity: .6; }
.md-step-caption { font-size: 18px; line-height: 1.35; white-space: pre-wrap; }
#player-bar { display: flex; gap: 8px; justify-content: center; align-items: center; padding: 10px; }
#player-bar button, #flows button { border: 1px solid #8884; border-radius: 6px; background: transparent; color: inherit; font: inherit; padding: 4px 10px; cursor: pointer; }
#flows { position: fixed; left: 12px; top: 40px; display: flex; flex-wrap: wrap; gap: 6px; z-index: 1; max-width: 60vw; }
`;

export const STEP_PLAYER_SCRIPT = `
(() => {
  const player = document.getElementById("player");
  if (!player) return;
  const flows = Array.from(player.querySelectorAll(".md-flow"));
  const count = document.getElementById("player-count");
  let cur = null, i = 0;
  const steps = () => (cur ? Array.from(cur.querySelectorAll(".md-step")) : []);
  const show = () => {
    player.hidden = !cur;
    flows.forEach((f) => { f.hidden = f !== cur; });
    const all = steps();
    i = Math.max(0, Math.min(all.length - 1, i));
    all.forEach((s, k) => { s.hidden = k !== i; });
    if (cur) count.textContent = (i + 1) + " / " + all.length;
  };
  const play = (n) => { cur = flows[n] || null; i = 0; show(); };
  const go = (d) => { i += d; show(); };
  document.querySelectorAll("[data-play]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); play(Number(b.getAttribute("data-play"))); }));
  document.getElementById("player-prev").onclick = () => go(-1);
  document.getElementById("player-next").onclick = () => go(1);
  document.getElementById("player-close").onclick = () => { cur = null; show(); };
  window.addEventListener("keydown", (e) => {
    if (!cur) return;
    if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") go(1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") go(-1);
    else if (e.key === "Home") { i = 0; show(); }
    else if (e.key === "End") { i = steps().length - 1; show(); }
    else if (e.key === "Escape") { cur = null; show(); }
    else return;
    e.preventDefault();
  });
  const m = /^#flow-(\\d+)$/.exec(location.hash);
  if (m) play(Number(m[1]));
})();`;

// Click actions (plan-upgrades item 32, web/src/actionOps.ts): the exported SVG carries `.md-hot`
// rects (data-action page|layer|rules|flow|link, data-target, data-mode, data-href), `<g data-layer>`
// groups of switchable layers and `<g data-rule>` groups with the switched look of a rule set. The
// state at export is in <script type="application/json" id="md-actions">. A click on a hot spot
// switches the groups, zooms to a page (window.__mdFitBox from the viewer), plays a flow (its
// data-play button) or opens a link. A drag never clicks (the viewer stops that click first).
export const ACTIONS_SCRIPT = `
(() => {
  const cfgEl = document.getElementById("md-actions");
  const svg = document.querySelector("#view svg");
  if (!cfgEl || !svg) return;
  const cfg = JSON.parse(cfgEl.textContent || "{}");
  const layers = Object.assign({}, cfg.layers || {});
  const rules = Object.assign({}, cfg.rules || {});
  const next = (v, mode) => (mode === "show" ? true : mode === "hide" ? false : !v);
  const each = (sel, fn) => svg.querySelectorAll(sel).forEach(fn);
  const showLayer = (id) => each("[data-layer]", (g) => { if (g.getAttribute("data-layer") === id) g.style.display = layers[id] ? "" : "none"; });
  const flipped = (set) => rules[set] !== (cfg.rules || {})[set];
  const showRules = (set) => {
    each("[data-rule]", (g) => { if (g.getAttribute("data-rule") === set) g.style.display = flipped(set) ? "" : "none"; });
    each("[data-rule-base]", (g) => { g.style.display = (g.getAttribute("data-rule-base") || "").split(" ").some(flipped) ? "none" : ""; });
  };
  svg.addEventListener("click", (e) => {
    const hot = e.target && e.target.closest ? e.target.closest(".md-hot") : null;
    if (!hot) return;
    e.preventDefault();
    e.stopPropagation();
    const kind = hot.getAttribute("data-action");
    const target = hot.getAttribute("data-target") || "";
    const mode = hot.getAttribute("data-mode");
    if (kind === "layer") { layers[target] = next(!!layers[target], mode); showLayer(target); }
    else if (kind === "rules") { rules[target] = next(!!rules[target], mode); showRules(target); }
    else if (kind === "page") { const b = (cfg.frames || {})[target]; if (b && window.__mdFitBox) window.__mdFitBox(b); }
    else if (kind === "flow") { const n = (cfg.flows || {})[target]; const b = n === undefined ? null : document.querySelector('[data-play="' + n + '"]'); if (b) b.click(); }
    else if (kind === "link") { const href = hot.getAttribute("data-href"); if (href) window.open(href, "_blank", "noopener"); }
    document.body.setAttribute("data-last-action", kind + ":" + target);
  });
})();`;
