// Click actions / hotspots (plan-upgrades item 32, shared/actions.ts): setting them on shapes, running
// them in the editor (⌘-click), and preparing SVG exports (presentation slides, the HTML file) so the
// actions can run there:
//   - every element with an action gets a transparent `.md-hot` rect on top of the picture
//     (data-action / data-target / data-mode / data-href, a <title> tooltip);
//   - elements of a layer an action shows / hides are drawn inside `<g data-layer="id">` (hidden
//     layers too, with display:none), so the viewer can switch them;
//   - for a rule set an action switches, each element the set restyles is drawn a second time in its
//     switched look inside `<g data-rule="set" style="display:none">` on top of the first.
// A pipeline stage ("actions", web/src/elementPipeline.ts) is registered only while such an export runs.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ACTION_KEY, actionOf, describeAction, nextState, parseAction, resolveTarget, ruleSetsOf, withRuleSet, type ClickAction } from "../../shared/actions";
import { layerMap, layersOf } from "../../shared/layers";
import { getFlows, getLayers, getRules, setRules } from "./drawingMeta";
import { registerStage, unregisterStage, type El as PEl, type RenderStage } from "./elementPipeline";
import { patchLayer } from "./layerOps";
import { ruleChanges } from "./rulesSync";
import { badgeKey, badgesSvg } from "./badgeRender";

type El = ExcalidrawElement;
const SVG_NS = "http://www.w3.org/2000/svg";

export interface ActionTargets {
  pages: { id: string; name: string }[];
  layers: { id: string; name: string; visible: boolean }[];
  rules: { id: string; name: string; on: boolean }[];
  flows: { id: string; name: string }[];
}

const byPosition = (a: El, b: El) => a.y - b.y || a.x - b.x;

/** What an action can point at in this drawing (frames in page order, layers, rule sets, flows). */
export function actionTargets(api: ExcalidrawImperativeAPI): ActionTargets {
  const frames = api
    .getSceneElements()
    .filter((e) => e.type === "frame" || e.type === "magicframe")
    .slice()
    .sort(byPosition);
  return {
    pages: frames.map((f, i) => ({ id: f.id, name: (f as { name?: string | null }).name?.trim() || `Frame ${i + 1}` })),
    layers: layersOf(getLayers(api)).map((l) => ({ id: l.id, name: l.name, visible: l.visible })),
    rules: ruleSetsOf(getRules(api)).map((s) => ({ id: s.name, name: s.name, on: s.on })),
    flows: getFlows(api).map((f) => ({ id: f.id, name: f.name })),
  };
}

/** The action's target in this drawing ({id, name}), or null when it is missing. Links resolve to themselves. */
export function resolveActionTarget(api: ExcalidrawImperativeAPI, a: ClickAction, targets: ActionTargets = actionTargets(api)): { id: string; name: string } | null {
  if (a.kind === "link") return { id: a.target, name: a.target };
  const list = a.kind === "page" ? targets.pages : a.kind === "layer" ? targets.layers : a.kind === "rules" ? targets.rules : targets.flows;
  const t = resolveTarget(list, a.target);
  return t ? { id: t.id, name: t.name } : null;
}

/** Set (or with null, remove) the click action of elements. customData: not in Excalidraw's undo. */
export function setActions(api: ExcalidrawImperativeAPI, ids: readonly string[], action: ClickAction | null): number {
  const want = new Set(ids);
  let n = 0;
  const next = api.getSceneElementsIncludingDeleted().map((e) => {
    if (!want.has(e.id) || e.isDeleted) return e;
    const data = { ...(e.customData ?? {}) } as Record<string, unknown>;
    if (action) data[ACTION_KEY] = action;
    else if (ACTION_KEY in data) delete data[ACTION_KEY];
    else return e;
    n++;
    return newElementWith(e, { customData: data });
  });
  if (n) api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  return n;
}

/** The action that a click on `hit` runs: its own, its container's (a label), or one on its group. */
export function actionFor(api: ExcalidrawImperativeAPI, hit: El | null): { el: El; action: ClickAction } | null {
  if (!hit) return null;
  const els = api.getSceneElements();
  const own = actionOf(hit.customData);
  if (own) return { el: hit, action: own };
  const containerId = (hit as { containerId?: string | null }).containerId;
  if (containerId) {
    const c = els.find((e) => e.id === containerId);
    const a = c ? actionOf(c.customData) : null;
    if (c && a) return { el: c, action: a };
  }
  const g = hit.groupIds.at(-1);
  if (g) {
    const m = els.find((e) => e.groupIds.includes(g) && actionOf(e.customData));
    if (m) return { el: m, action: actionOf(m.customData)! };
  }
  return null;
}

export interface ActionHost {
  playFlow(flowId: string): void;
  openLink(link: string): void;
  toast(text: string, error?: boolean): void;
}

/** Run an action in the editor (⌘-click): go to the frame, switch the layer or rule set, play the flow, open the link. */
export function runEditorAction(api: ExcalidrawImperativeAPI, a: ClickAction, host: ActionHost): void {
  const targets = actionTargets(api);
  const t = resolveActionTarget(api, a, targets);
  if (!t) return host.toast(`${describeAction(a)}: not found in this drawing`, true);
  switch (a.kind) {
    case "page": {
      const frame = api.getSceneElements().filter((e) => e.id === t.id);
      api.scrollToContent(frame, { fitToViewport: true, viewportZoomFactor: 0.9, animate: true });
      return;
    }
    case "layer": {
      const l = targets.layers.find((x) => x.id === t.id)!;
      const visible = nextState(l.visible, a.mode);
      patchLayer(api, t.id, { visible });
      return host.toast(`Layer “${t.name}” ${visible ? "shown" : "hidden"}`);
    }
    case "rules": {
      const s = targets.rules.find((x) => x.id === t.id)!;
      const on = nextState(s.on, a.mode);
      setRules(api, withRuleSet(getRules(api), t.name, on));
      return host.toast(`Rules “${t.name}” ${on ? "on" : "off"}`);
    }
    case "flow":
      return host.playFlow(t.id);
    case "link":
      return host.openLink(a.target);
  }
}

// ---------- exports ----------

interface HotSpot {
  id: string;
  action: ClickAction;
  /** Resolved target id (frame / layer / set / flow id; the link itself). */
  target: string;
  title: string;
  layer?: string;
  box: { x: number; y: number; w: number; h: number };
}

interface ExportCtx {
  /** Element id -> layer id, for elements of layers an action switches. */
  layerOf: Map<string, string>;
  hiddenLayers: Set<string>;
  /** Element id -> its look with a rule set switched. */
  variants: Map<string, { set: string; el: El }[]>;
  offset: { x: number; y: number } | null;
}

let ctx: ExportCtx | null = null;

const stage: RenderStage = {
  id: "actions",
  order: 1,
  wrap: {
    wants: (el) => !!ctx && (ctx.layerOf.has(el.id) || ctx.variants.has(el.id)),
    canvas: (next, args) => next(...args),
    svg(next, args) {
      const c = ctx;
      const el = args[0] as PEl;
      if (!c) return next(...args);
      const root = args[3] as SVGElement;
      const doc = root.ownerDocument;
      let into: SVGElement = root;
      const layer = c.layerOf.get(el.id);
      if (layer) {
        const g = doc.createElementNS(SVG_NS, "g");
        g.setAttribute("data-layer", layer);
        if (c.hiddenLayers.has(layer)) g.setAttribute("style", "display:none");
        root.appendChild(g);
        into = g;
      }
      const out = next(args[0], args[1], args[2], into, ...args.slice(4));
      for (const v of c.variants.get(el.id) ?? []) {
        const g = doc.createElementNS(SVG_NS, "g");
        g.setAttribute("data-rule", v.set);
        g.setAttribute("data-el", el.id);
        g.setAttribute("style", "display:none");
        into.appendChild(g);
        next(v.el, args[1], args[2], g, ...args.slice(4));
      }
      return out;
    },
  },
  after: {
    svg(_el, info) {
      if (ctx && !ctx.offset) ctx.offset = { x: info.offsetX, y: info.offsetY };
    },
  },
};

function boxOf(e: El): { x: number; y: number; w: number; h: number } {
  const pts = (e as { points?: readonly (readonly [number, number])[] }).points;
  if (pts?.length) {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    return { x: e.x + x0 - 6, y: e.y + y0 - 6, w: Math.max(...xs) - x0 + 12, h: Math.max(...ys) - y0 + 12 };
  }
  return { x: e.x, y: e.y, w: e.width, h: e.height };
}

/** What an action export of `elements` needs; null when none of them has an action. */
export function actionExportPlan(api: ExcalidrawImperativeAPI, elements: readonly El[]) {
  const targets = actionTargets(api);
  const hot: HotSpot[] = [];
  const layers = new Set<string>();
  const sets = new Set<string>();
  const lmap = layerMap(api.getSceneElements() as never, getLayers(api));
  for (const e of elements) {
    if (e.isDeleted) continue;
    const a = actionOf(e.customData);
    if (!a) continue;
    const t = resolveActionTarget(api, a, targets);
    if (!t) continue;
    if (a.kind === "layer") layers.add(t.id);
    if (a.kind === "rules") sets.add(t.id);
    hot.push({ id: e.id, action: a, target: t.id, title: describeAction(a, t.name), layer: lmap.get(e.id), box: boxOf(e) });
  }
  if (!hot.length) return null;
  return { targets, hot, layers, sets, lmap };
}

/** Layers an action export includes: the visible ones plus every layer an action shows or hides. */
export function actionExportLayers(api: ExcalidrawImperativeAPI, elements: readonly El[]): string[] | null {
  const plan = actionExportPlan(api, elements);
  if (!plan?.layers.size) return null;
  return [...new Set([...plan.targets.layers.filter((l) => l.visible).map((l) => l.id), ...plan.layers])];
}

export interface ActionExportInfo {
  /** Scene -> SVG offset of the export. */
  offset: { x: number; y: number };
  /** Layer id -> visible at export (layers an action switches). */
  layers: Record<string, boolean>;
  /** Rule set -> on at export (sets an action switches). */
  rules: Record<string, boolean>;
  /** Frame id -> its box in SVG coordinates. */
  frames: Record<string, { x: number; y: number; w: number; h: number }>;
}

/**
 * Run an SVG export (`run` returns the SVG element) with the action groups, then add the hot spots on
 * top. Returns null info when nothing in `elements` has an action (the export is then a plain one).
 */
// Exports with actions run one at a time: the stage reads one module-level context (presentation
// renders several slides at once).
let queue: Promise<unknown> = Promise.resolve();

export function withActionExport(api: ExcalidrawImperativeAPI, elements: readonly El[], run: () => Promise<SVGSVGElement>): Promise<{ svg: SVGSVGElement; info: ActionExportInfo | null }> {
  const job = queue.then(() => actionExport(api, elements, run));
  queue = job.catch(() => undefined);
  return job;
}

async function actionExport(api: ExcalidrawImperativeAPI, elements: readonly El[], run: () => Promise<SVGSVGElement>): Promise<{ svg: SVGSVGElement; info: ActionExportInfo | null }> {
  const plan = actionExportPlan(api, elements);
  if (!plan) return { svg: await run(), info: null };
  const layerOf = new Map<string, string>();
  for (const e of elements) {
    const l = plan.lmap.get(e.id);
    if (l && plan.layers.has(l)) layerOf.set(e.id, l);
  }
  const hiddenLayers = new Set(plan.targets.layers.filter((l) => plan.layers.has(l.id) && !l.visible).map((l) => l.id));
  const variants = new Map<string, { set: string; el: El }[]>();
  const inExport = new Set(elements.map((e) => e.id));
  for (const set of plan.sets) {
    const on = plan.targets.rules.find((r) => r.id === set)?.on ?? false;
    for (const v of ruleChanges(api.getSceneElements(), withRuleSet(getRules(api), set, !on))) {
      if (!inExport.has(v.id)) continue;
      const list = variants.get(v.id) ?? [];
      list.push({ set, el: v });
      variants.set(v.id, list);
    }
  }
  ctx = { layerOf, hiddenLayers, variants, offset: null };
  registerStage(stage);
  let svg: SVGSVGElement;
  let offset: { x: number; y: number } | null;
  try {
    svg = await run();
    offset = ctx.offset;
  } finally {
    ctx = null;
    unregisterStage(stage.id);
  }
  const off = offset ?? { x: 0, y: 0 };
  // Rule badges (drawn by the badges stage after the element) follow the rule set too: a variant
  // draws its own inside its group, and the drawing's badges hide while a set that changes them is
  // switched (`data-rule-base` = those sets).
  const live = new Map(api.getSceneElements().map((e) => [e.id, e]));
  for (const [id, list] of variants) {
    const base = live.get(id);
    if (!base) continue;
    const differ = list.filter((v) => badgeKey(v.el) !== badgeKey(base));
    if (!differ.length) continue;
    const esc = (s: string) => s.replace(/["\\]/g, "\\$&");
    svg.querySelector(`g[data-md-badges="${esc(id)}"]`)?.setAttribute("data-rule-base", differ.map((v) => v.set).join(" "));
    for (const v of differ) {
      const g = svg.querySelector<SVGGElement>(`g[data-rule="${esc(v.set)}"][data-el="${esc(id)}"]`);
      if (g) badgesSvg(v.el, g, off.x, off.y);
    }
  }
  const doc = svg.ownerDocument;
  const hots = doc.createElementNS(SVG_NS, "g");
  hots.setAttribute("class", "md-hots");
  for (const h of plan.hot) {
    const r = doc.createElementNS(SVG_NS, "rect");
    r.setAttribute("class", "md-hot");
    r.setAttribute("x", String(h.box.x + off.x));
    r.setAttribute("y", String(h.box.y + off.y));
    r.setAttribute("width", String(Math.max(4, h.box.w)));
    r.setAttribute("height", String(Math.max(4, h.box.h)));
    r.setAttribute("fill", "#000");
    r.setAttribute("fill-opacity", "0");
    r.setAttribute("style", "cursor:pointer");
    r.setAttribute("data-el", h.id);
    r.setAttribute("data-action", h.action.kind);
    r.setAttribute("data-target", h.target);
    if (h.action.mode) r.setAttribute("data-mode", h.action.mode);
    if (h.action.kind === "link") r.setAttribute("data-href", /^https?:/i.test(h.target) ? h.target : h.target.replace(/\.excalidraw$/i, ".html"));
    if (h.layer && plan.layers.has(h.layer)) {
      r.setAttribute("data-layer", h.layer);
      if (hiddenLayers.has(h.layer)) r.setAttribute("style", "cursor:pointer;display:none");
    }
    const title = doc.createElementNS(SVG_NS, "title");
    title.textContent = h.title;
    r.appendChild(title);
    hots.appendChild(r);
  }
  svg.appendChild(hots);
  const frames: ActionExportInfo["frames"] = {};
  for (const f of api.getSceneElements()) {
    if ((f.type === "frame" || f.type === "magicframe") && inExport.has(f.id)) frames[f.id] = { x: f.x + off.x, y: f.y + off.y, w: f.width, h: f.height };
  }
  return {
    svg,
    info: {
      offset: off,
      layers: Object.fromEntries(plan.targets.layers.filter((l) => plan.layers.has(l.id)).map((l) => [l.id, l.visible])),
      rules: Object.fromEntries(plan.targets.rules.filter((r) => plan.sets.has(r.id)).map((r) => [r.id, r.on])),
      frames,
    },
  };
}

/**
 * MCP: `action` on skeletons / updates -> a checked action with its target as an id (a frame, layer or
 * flow named by its name is stored by id, so renaming it keeps the action). null stays null (clears).
 */
export function resolveActionRefs<T>(api: ExcalidrawImperativeAPI, items: readonly T[]): T[] {
  let targets: ActionTargets | null = null;
  return items.map((it) => {
    const o = it as Record<string, unknown>;
    if (!o || typeof o !== "object" || o.action === undefined) return it;
    const a = parseAction(o.action);
    if (!a) return { ...o, action: null } as T;
    targets ??= actionTargets(api);
    const t = resolveActionTarget(api, a, targets);
    if (!t) {
      const what = a.kind === "page" ? "frame" : a.kind === "layer" ? "layer" : a.kind === "rules" ? "rule set" : "flow";
      throw new Error(`action: no ${what} "${a.target}" in this drawing`);
    }
    return { ...o, action: { ...a, target: t.id } } as T;
  });
}
