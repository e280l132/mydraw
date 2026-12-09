// Patches Excalidraw's `showSelectedShapeActions(appState, elements)`: the style panel column
// (.App-menu__left .panelColumn) is only rendered while something is selected or a drawing tool is
// active. With the "Pin style panel" setting on (`globalThis.__mydrawPinPanel`, set by
// web/src/panelPin.ts) the function also returns true for the select tool with nothing selected.
//
// Excalidraw exposes no option for this, so we rewrite its bundled code: the function gets a
// prefix `(pinned && !viewMode && no link dialog) || <original expression>`. Dev (readable) and
// prod (minified) differ only in spelling. If the pattern stops matching after an Excalidraw
// upgrade the plugin throws, so a build never silently loses the pin.
// See EXCALIDRAW-UPGRADE.md ("Pin style panel").

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const PATCH_HASH = createHash("sha1").update(readFileSync(new URL(import.meta.url))).digest("hex").slice(0, 10);

const FLAG = "globalThis.__mydrawPinPanel";

// dev:  var showSelectedShapeActions = (appState, elements) => Boolean(
const DEV = /var showSelectedShapeActions = \(appState, elements\) => (?=Boolean\(\s*!appState\.viewModeEnabled)/;
// prod: =(e,t)=>!!(!e.viewModeEnabled&&e.openDialog?.name!=="elementLinkSelector"&&(e.activeTool.type!=="custom"
const PROD = /=\((\w+),(\w+)\)=>(?=!!\(!\1\.viewModeEnabled&&\1\.openDialog\?\.name!=="elementLinkSelector"&&\(\1\.activeTool\.type!=="custom")/;

const pinned = (state) => `(${FLAG}&&!${state}.viewModeEnabled&&${state}.openDialog?.name!=="elementLinkSelector")||`;

/** Returns the patched source, or null when `code` has no such function. */
export function patchPanelPin(code) {
  if (DEV.test(code)) return code.replace(DEV, (m) => m + pinned("appState"));
  if (PROD.test(code)) return code.replace(PROD, (m, state) => m + pinned(state));
  return null;
}

// ---------- text outline ----------
// Excalidraw draws text with `fillText` only (canvas) or a filled <text> (SVG). The text outline
// (customData.mydrawTextOutline, web/src/textOutline.ts) needs a stroke behind the fill:
// - canvas (`drawElementOnCanvas`, text branch): a call to `globalThis.__mydrawTextOutline(ctx,
//   element, lines, x, lineHeightPx, verticalOffset)` right before the line loop that fills, so every
//   line's outline sits under every line's fill.
// - SVG (`renderElementToSvg`, text branch): `globalThis.__mydrawSvgTextOutline(textNode, element)`
//   after the <text> gets its fill.
// The regexes accept both the readable dev build and the minified prod build. See EXCALIDRAW-UPGRADE.md
// ("Text outline").

// ctx.fillStyle = el.strokeColor; ctx.textAlign = el.textAlign; ... for (let i = 0; i < lines.length; i++) { ctx.fillText(lines[i], x, i * lh + vo)
const CANVAS_TEXT =
  /(\w+)\.fillStyle\s*=\s*(\w+)\.strokeColor[,;]\s*\1\.textAlign\s*=\s*\2\.textAlign;[\s\S]{0,900}?(for\s*\(let (\w+)\s*=\s*0;\s*\4\s*<\s*(\w+)\.length;\s*\4\+\+\)\s*\{?\s*\1\.fillText\(\s*\5\[\4\],\s*(\w+),\s*\4\s*\*\s*(\w+)\s*\+\s*(\w+)\s*\))/;
// text.setAttribute("fill", el.strokeColor), text.setAttribute("text-anchor", ...)
const SVG_TEXT = /(\w+)\.setAttribute\(\s*"fill",\s*(\w+)\.strokeColor\s*\)(?=[,;]\s*\1\.setAttribute\(\s*"text-anchor")/;

/** Returns the patched source, or null when either text renderer is not found. */
export function patchTextOutline(code) {
  const c = CANVAS_TEXT.exec(code);
  const s = SVG_TEXT.exec(code);
  if (!c || !s) return null;
  const [, ctx, el, loop, , lines, x, lh, vo] = c;
  const at = c.index + c[0].length - loop.length;
  let out = `${code.slice(0, at)}globalThis.__mydrawTextOutline?.(${ctx},${el},${lines},${x},${lh},${vo});${code.slice(at)}`;
  out = out.replace(SVG_TEXT, (m, node, elem) => `${m},globalThis.__mydrawSvgTextOutline?.(${node},${elem})`);
  return out;
}

// ---------- element pipeline (shadows, skip, dim, decorations) ----------
// Both per-element renderers delegate to the element pipeline (web/src/elementPipeline.ts) when it is
// installed and wants the element:
// - canvas `renderElement(element, elementsMap, allElementsMap, rc, context, renderConfig, appState)`
//   (static scene AND exportToCanvas): `globalThis.__mydrawRender.run(renderElement, args)`.
// - SVG `renderElementToSvg(element, elementsMap, rsvg, svgRoot, files, offsetX, offsetY, renderConfig)`
//   (exportToSvg: SVG, HTML, PDF): `globalThis.__mydrawSvgRender.run(renderElementToSvg, args)`.
// The pipeline calls the function again (its `wants` is false while it runs), so the original body
// still does all the drawing; or it returns without calling it (a skipped element). Anchored on the
// first statement of each body. See EXCALIDRAW-UPGRADE.md ("Element pipeline", "Shadows").

// dev:  var renderElement = (element, ..., appState) => {\n const reduceAlphaForSelection = appState.openDialog?.name === "elementLinkSelector" && !appState.selectedElementIds[element.id]
// prod: Fn=(e,t,n,r,o,i,a)=>{let s=a.openDialog?.name==="elementLinkSelector"&&!a.selectedElementIds[e.id]
const RENDER_ELEMENT =
  /(\w+)\s*=\s*\((\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+)\)\s*=>\s*\{(?=\s*(?:let|const)\s+\w+\s*=\s*\8\.openDialog\?\.name\s*===\s*"elementLinkSelector"\s*&&\s*!\8\.selectedElementIds\[\2\.id\])/g;
// dev:  var renderElementToSvg = (element, elementsMap, rsvg, svgRoot, files, offsetX, offsetY, renderConfig) => {\n const offset = { x: offsetX, y: offsetY };
// prod: wi=(e,t,n,r,o,i,a,s)=>{let d={x:i,y:a}
const RENDER_SVG =
  /(\w+)\s*=\s*\((\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+)\)\s*=>\s*\{(?=\s*(?:let|const)\s+\w+\s*=\s*\{\s*x:\s*\7,\s*y:\s*\8\s*\})/g;

const delegate = (hook, name, params) =>
  `if(globalThis.${hook}?.wants(${params[0]}))return globalThis.${hook}.run(${name},[${params.join(",")}]);`;

/** Returns the patched source, or null unless each renderer is found exactly once. */
export function patchRenderers(code) {
  const canvas = [...code.matchAll(RENDER_ELEMENT)];
  const svg = [...code.matchAll(RENDER_SVG)];
  if (canvas.length !== 1 || svg.length !== 1) return null;
  const edits = [
    { at: canvas[0].index + canvas[0][0].length, text: delegate("__mydrawRender", canvas[0][1], canvas[0].slice(2, 9)) },
    { at: svg[0].index + svg[0][0].length, text: delegate("__mydrawSvgRender", svg[0][1], svg[0].slice(2, 10)) },
  ].sort((a, b) => b.at - a.at);
  let out = code;
  for (const e of edits) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

// ---------- placed arrow labels ----------
// Excalidraw puts an arrow's label at the arrow's middle wherever it was stored: drawing, mask, bounds,
// hit test and both exporters ask LinearElementEditor.getBoundTextElementPosition. mydraw places labels
// on free stretches of their route (customData.mydrawLabelAt, shared/labelGuard.ts): the function first
// asks `globalThis.__mydrawLabelAt(arrow, text)` (web/src/labelRender.ts) and keeps its answer.
// dev:  __publicField(_LinearElementEditor, "getBoundTextElementPosition", (element, boundTextElement, elementsMap) => {
// prod: P(K,"getBoundTextElementPosition",(t,n,r)=>{
const LABEL_POSITION = /"getBoundTextElementPosition",\s*\((\w+),\s*(\w+),\s*\w+\)\s*=>\s*\{/g;

/** Chunk: returns the patched source, or null unless the function is found exactly once. */
export function patchLabelPosition(code) {
  const m = [...code.matchAll(LABEL_POSITION)];
  if (m.length !== 1) return null;
  return code.replace(LABEL_POSITION, (all, arrow, text) => `${all}{const __at=globalThis.__mydrawLabelAt?.(${arrow},${text});if(__at)return __at;}`);
}

// ---------- side captions ----------
// An icon node whose caption sits beside the icon (build_diagram node `labelPosition: right | left`,
// customData.mydrawCaptionSide) keeps it there: computeBoundTextPosition (every re-layout of a
// container's bound text: move, resize, text edit, restore) first asks
// `globalThis.__mydrawBoundTextAt(container, text)` (web/src/labelRender.ts) and keeps its answer.
// dev:  var computeBoundTextPosition = (container, boundTextElement, elementsMap) => {
//         if (isArrowElement(container)) { return LinearElementEditor.getBoundTextElementPosition(container, boundTextElement, elementsMap);
// prod: (e,t,n)=>{if(X(e))return z.getBoundTextElementPosition(e,t,n);
const SIDE_CAPTION = /\((\w+),\s*(\w+),\s*(\w+)\)\s*=>\s*\{(?=\s*if\s*\(\w+\(\1\)\)\s*\{?\s*return\s+\w+\.getBoundTextElementPosition\(\s*\1,\s*\2,\s*\3\s*\))/g;

/** Chunk: returns the patched source, or null unless computeBoundTextPosition is found exactly once. */
export function patchSideCaption(code) {
  const m = [...code.matchAll(SIDE_CAPTION)];
  if (m.length !== 1) return null;
  return code.replace(SIDE_CAPTION, (all, container, text) => `${all}{const __s=globalThis.__mydrawBoundTextAt?.(${container},${text});if(__s)return __s;}`);
}

// ---------- hit filter (element pipeline) ----------
// Hidden elements (a pipeline `skip` stage) must not be clicked, hovered or marquee-selected. Two spots
// ask `globalThis.__mydrawHitFilter(el)` (true = ignore):
// - chunk `getElementsWithinSelection` (marquee): its filter returns `element.locked === false && ...`.
// - index.js `App.getElementsAtPosition` (getElementAtPosition, hover, double-click, eraser...):
//   `.filter((el) => this.hitElement(x, y, el))`.
// dev:  return element.locked === false && element.type !== "selection" && !isBoundToContainer(element)
// prod: return c.locked===!1&&c.type!=="selection"&&!Ne(c)
const MARQUEE = /return\s+(\w+)\.locked\s*===\s*(?:false|!1)\s*&&\s*\1\.type\s*!==\s*"selection"/g;
// dev:  .filter((el) => this.hitElement(x, y, el))
// prod: .filter(c=>this.hitElement(t,r,c))
const HIT = /\.filter\(\s*\(?(\w+)\)?\s*=>\s*(?=this\.hitElement\(\w+,\s*\w+,\s*\1\)\))/g;

/** Chunk: returns the patched source, or null unless the marquee filter is found exactly once. */
export function patchMarqueeFilter(code) {
  const m = [...code.matchAll(MARQUEE)];
  if (m.length !== 1) return null;
  const at = m[0].index + "return".length;
  return `${code.slice(0, at)} !globalThis.__mydrawHitFilter?.(${m[0][1]})&&${code.slice(at)}`;
}

/** index.js: returns the patched source, or null unless the hit-test filter is found exactly once. */
export function patchHitTest(code) {
  const m = [...code.matchAll(HIT)];
  if (m.length !== 1) return null;
  const at = m[0].index + m[0][0].length;
  return `${code.slice(0, at)}!globalThis.__mydrawHitFilter?.(${m[0][1]})&&${code.slice(at)}`;
}

// ---------- dash patterns ----------
// Excalidraw's roughjs options set `strokeLineDash` from strokeStyle (dashed / dotted / none). Extra dash
// styles (customData.mydrawDash, shared/dash.ts) ask `globalThis.__mydrawDash(element)` first; it returns
// undefined for everything else, so Excalidraw's own value is kept. One spot covers canvas, SVG and all
// exports (roughjs writes stroke-dasharray). See EXCALIDRAW-UPGRADE.md ("Dash patterns").
// dev:  strokeLineDash: element.strokeStyle === "dashed" ? getDashArrayDashed(...)
// prod: strokeLineDash:e.strokeStyle==="dashed"?Cm(...)
const DASH = /strokeLineDash:\s*(?=(\w+)\.strokeStyle\s*===\s*"dashed")/g;

/** Returns the patched source, or null unless the expression is found exactly once. */
export function patchDash(code) {
  const m = [...code.matchAll(DASH)];
  if (m.length !== 1) return null;
  const at = m[0].index + m[0][0].length;
  // A conditional prefix (right-associative) leaves the original `a ? b : c ? d : e` intact.
  const el = m[0][1];
  return `${code.slice(0, at)}globalThis.__mydrawDash?.(${el})?globalThis.__mydrawDash(${el}):${code.slice(at)}`;
}

// ---------- fill pattern ----------
// Excalidraw derives the hatch line width and spacing from the stroke width (`fillWeight:
// strokeWidth / 2, hachureGap: strokeWidth * 4`). A stored pattern (customData.mydrawFillPattern,
// shared/fillPattern.ts) comes from `globalThis.__mydrawFillPattern(element)` first; it returns
// undefined for everything else, so Excalidraw's own values are kept. Same options object as the dash
// patch, so canvas, SVG and every export follow. See EXCALIDRAW-UPGRADE.md ("Fill pattern").
// dev:  fillWeight: element.strokeWidth / 2,\n    hachureGap: element.strokeWidth * 4,
// prod: fillWeight:e.strokeWidth/2,hachureGap:e.strokeWidth*4,
const FILL_PATTERN = /fillWeight:\s*(\w+)\.strokeWidth\s*\/\s*2,\s*hachureGap:\s*\1\.strokeWidth\s*\*\s*4/g;

/** Returns the patched source, or null unless the options are found exactly once. */
export function patchFillPattern(code) {
  const m = [...code.matchAll(FILL_PATTERN)];
  if (m.length !== 1) return null;
  const el = m[0][1];
  const hook = `globalThis.__mydrawFillPattern?.(${el})`;
  const text = `fillWeight:${hook}?.fillWeight??${el}.strokeWidth/2,hachureGap:${hook}?.hachureGap??${el}.strokeWidth*4`;
  return code.slice(0, m[0].index) + text + code.slice(m[0].index + m[0][0].length);
}

// ---------- pinned units stay put ----------
// Pinned units (web/src/pinDrag.ts) must not move when dragged or nudged by hand. Two spots pass the
// elements about to move through `globalThis.__mydrawDragFilter(els)` (returns the ones that may move):
// - chunk `dragSelectedElements(pointerDownState, _selectedElements, ...)`: first statement.
// - index.js keydown arrow-key nudge: after the elbow arrows are dropped from `selectedElements`.
// See EXCALIDRAW-UPGRADE.md ("Pinned units").
// dev:  var dragSelectedElements = (pointerDownState, _selectedElements, offset, scene, snapOffset, gridSize) => {\n  if (_selectedElements.length === 1 && isElbowArrow(_selectedElements[0]) && (_selectedElements[0].startBinding
// prod: N9=(e,t,n,r,o,i)=>{if(t.length===1&&X(t[0])&&(t[0].startBinding
const DRAG = /=\s*\((\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+)\)\s*=>\s*\{(?=\s*if\s*\(\s*\2\.length\s*===\s*1\s*&&\s*\w+\(\2\[0\]\)\s*&&\s*\(\2\[0\]\.startBinding)/g;
// dev:  selectedElements = selectedElements.filter(\n (el) => !arrowIdsToRemove.has(el.id)\n );\n const step = this.getEffectiveGridSize()
// prod: a=a.filter(p=>!s.has(p.id));let c=this.getEffectiveGridSize()
const NUDGE = /(\w+)\s*=\s*\1\.filter\(\s*\(?(\w+)\)?\s*=>\s*!\w+\.has\(\2\.id\)\s*\)[;,](?=\s*(?:let|const)\s+\w+\s*=\s*this\.getEffectiveGridSize\(\))/g;

const dragFilter = (v) => `${v}=globalThis.__mydrawDragFilter?.(${v})??${v};`;

/** Chunk: returns the patched source, or null unless `dragSelectedElements` is found exactly once. */
export function patchPinDrag(code) {
  const m = [...code.matchAll(DRAG)];
  if (m.length !== 1) return null;
  const v = m[0][2];
  const at = m[0].index + m[0][0].length;
  return `${code.slice(0, at)}${dragFilter(v)}if(!${v}.length)return;${code.slice(at)}`;
}

/** index.js: returns the patched source, or null unless the arrow-key nudge is found exactly once. */
export function patchPinNudge(code) {
  const m = [...code.matchAll(NUDGE)];
  if (m.length !== 1) return null;
  const at = m[0].index + m[0][0].length;
  return `${code.slice(0, at)}${dragFilter(m[0][1])}${code.slice(at)}`;
}

// ---------- arrowhead size follows the stroke width ----------
// Excalidraw draws every arrowhead at a fixed size (arrow 25, diamond 12, others 15 scene px) however thick
// the line is, so a heavy arrow gets a thin little head. `getArrowheadPoints(element, shape, position,
// arrowhead)` takes `size = getArrowheadSize(arrowhead)`; mydraw multiplies it by
// `globalThis.__mydrawHeadScale?.(element) ?? 1` (shared/arrowhead.ts). The same function feeds canvas,
// SVG and bounds, so every export follows. See EXCALIDRAW-UPGRADE.md ("Arrowhead size").
// dev:  var getArrowheadPoints = (element, shape, position, arrowhead) => {\n  if (shape.length < 1) {  ...  const size = getArrowheadSize(arrowhead);\n  let length = 0;\n  {\n    const [cx, cy]
// prod: Tm=(e,t,n,r)=>{if(t.length<1)return null; ...  w=km(r),I=0;{let[V,ce]=
const HEAD_FN = /=\s*\(\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*\)\s*=>\s*\{\s*if\s*\(\s*\2\.length\s*<\s*1\s*\)/g;
const HEAD_SIZE = /(\w+)\s*=\s*(\w+)\(\s*(\w+)\s*\)\s*[;,]\s*(?:let\s+)?\w+\s*=\s*0\s*[;,]\s*\{\s*(?:const|let)\s*\[/g;

/** Returns the patched source, or null unless both spots are found exactly once. */
export function patchArrowheadSize(code) {
  const fn = [...code.matchAll(HEAD_FN)];
  if (fn.length !== 1) return null;
  const el = fn[0][1];
  const rest = code.slice(fn[0].index);
  const size = [...rest.matchAll(HEAD_SIZE)];
  if (!size.length) return null;
  const m = size[0];
  // `size = getArrowheadSize(arrowhead)` -> `... * (globalThis.__mydrawHeadScale?.(element) ?? 1)`
  const call = m[0].slice(0, m[0].indexOf(m[2] + "(")) + `${m[2]}(${m[3]})`;
  const at = fn[0].index + m.index + call.length;
  return `${code.slice(0, at)}*(globalThis.__mydrawHeadScale?.(${el})??1)${code.slice(at)}`;
}

// ---------- opacity stays on the selection ----------
// Excalidraw's `changeOpacity` action also writes `currentItemOpacity`, so dimming one shape made every
// shape drawn after it dim too. mydraw keeps the default while something is selected (or text is being
// edited): the slider then changes only those elements. With nothing selected (a drawing tool, or the
// pinned panel) it still sets the default for new shapes. See EXCALIDRAW-UPGRADE.md ("Opacity default").
// dev:  appState: { ...appState, currentItemOpacity: value },
// prod: appState:{...o,currentItemOpacity:t},
const OPACITY = /appState:\s*\{\s*\.\.\.(\w+),\s*currentItemOpacity:\s*(\w+)\s*\}/g;

/** index.js: returns the patched source, or null unless the opacity action is found exactly once. */
export function patchOpacityDefault(code) {
  const m = [...code.matchAll(OPACITY)];
  if (m.length !== 1) return null;
  const [all, s, v] = m[0];
  const keep = `(${s}.editingTextElement||Object.keys(${s}.selectedElementIds||{}).length)?${s}.currentItemOpacity:${v}`;
  return `${code.slice(0, m[0].index)}appState:{...${s},currentItemOpacity:${keep}}${code.slice(m[0].index + all.length)}`;
}

// ---------- "Layers" section is called "Arrange" ----------
// Excalidraw's style panel titles its z-order buttons (send to back / backward / forward / to front)
// "Layers". mydraw has real layers (item 22, the Layers panel), so the section is relabelled
// "Arrange", like the right-click menu's Arrange submenu. Panel section order is keyed by the
// buttons' aria-labels (web/src/panelOrder.ts), not this text. See EXCALIDRAW-UPGRADE.md ("Arrange label").
// dev:  jsx70("legend", { children: t("labels.layers") })
// prod: Me("legend",{children:g("labels.layers")})
const LAYERS_LEGEND = /(\(\s*"legend",\s*\{\s*children:\s*)\w+\("labels\.layers"\)/g;

/** index.js: returns the patched source, or null unless the legend is found exactly once. */
export function patchArrangeLabel(code) {
  const m = [...code.matchAll(LAYERS_LEGEND)];
  if (m.length !== 1) return null;
  return code.replace(LAYERS_LEGEND, (_, head) => `${head}"Arrange"`);
}

/**
 * Vite plugin: patches the chunk Excalidraw's index imports and the index itself (build, dev and the dev
 * pre-bundle).
 */
export function excalidrawPanelPin(chunkPaths, indexPaths = []) {
  // Ids and paths compared with forward slashes (Windows paths may come either way).
  const slash = (p) => p.replaceAll("\\", "/");
  chunkPaths = chunkPaths.map(slash);
  indexPaths = indexPaths.map(slash);
  const clean = (id) => slash(id.split("?")[0]);
  const patched = new Set();
  const isChunk = (id) => chunkPaths.includes(clean(id)) || indexPaths.includes(clean(id));
  const patch = (code, id) => (indexPaths.includes(clean(id)) ? patchIndex(code, id) : patchChunk(code, id));
  const patchIndex = (code, id) => {
    const hit = patchHitTest(code);
    if (hit === null) {
      throw new Error(`mydraw: Excalidraw's getElementsAtPosition hit filter not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Element pipeline").`);
    }
    const nudged = patchPinNudge(hit);
    if (nudged === null) {
      throw new Error(`mydraw: Excalidraw's arrow-key nudge not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Pinned units").`);
    }
    const opaque = patchOpacityDefault(nudged);
    if (opaque === null) {
      throw new Error(`mydraw: Excalidraw's changeOpacity appState not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Opacity default").`);
    }
    const out = patchArrangeLabel(opaque);
    if (out === null) {
      throw new Error(`mydraw: Excalidraw's "labels.layers" legend not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Arrange label").`);
    }
    return out;
  };
  const patchChunk = (code, id) => {
    const pinned = patchPanelPin(code);
    if (pinned === null) {
      throw new Error(`mydraw: showSelectedShapeActions not found in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Pin style panel").`);
    }
    const outlined = patchTextOutline(pinned);
    if (outlined === null) {
      throw new Error(`mydraw: Excalidraw's text renderers not found in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Text outline").`);
    }
    const rendered = patchRenderers(outlined);
    if (rendered === null) {
      throw new Error(`mydraw: Excalidraw's renderElement / renderElementToSvg not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Element pipeline").`);
    }
    const shadowed = patchMarqueeFilter(rendered);
    if (shadowed === null) {
      throw new Error(`mydraw: Excalidraw's getElementsWithinSelection filter not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Element pipeline").`);
    }
    const dashed = patchDash(shadowed);
    if (dashed === null) {
      throw new Error(`mydraw: Excalidraw's strokeLineDash option not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Dash patterns").`);
    }
    const patterned = patchFillPattern(dashed);
    if (patterned === null) {
      throw new Error(`mydraw: Excalidraw's fillWeight / hachureGap options not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Fill pattern").`);
    }
    const headed = patchArrowheadSize(patterned);
    if (headed === null) {
      throw new Error(`mydraw: Excalidraw's arrowhead size (getArrowheadPoints) not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Arrowhead size").`);
    }
    const labelled = patchLabelPosition(headed);
    if (labelled === null) {
      throw new Error(`mydraw: Excalidraw's LinearElementEditor.getBoundTextElementPosition not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Arrow label position").`);
    }
    const captioned = patchSideCaption(labelled);
    if (captioned === null) {
      throw new Error(`mydraw: Excalidraw's computeBoundTextPosition not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Side captions").`);
    }
    const out = patchPinDrag(captioned);
    if (out === null) {
      throw new Error(`mydraw: Excalidraw's dragSelectedElements not found (exactly once) in ${id}. Update scripts/excalidrawPatch.mjs (EXCALIDRAW-UPGRADE.md, "Pinned units").`);
    }
    return out;
  };
  return {
    // Dev pre-bundles Excalidraw once and caches it in node_modules/.vite; the cache key includes plugin
    // names but not plugin code, so the name carries a hash of this file: editing a patch re-bundles.
    name: `mydraw-excalidraw-panel-pin-${PATCH_HASH}`,
    enforce: "pre",
    // Build and dev (unbundled) go through `transform`.
    transform(code, id) {
      if (!isChunk(id)) return null;
      patched.add(clean(id));
      return { code: patch(code, id), map: null };
    },
    // A production build that never saw the chunk or the index (e.g. ids not matching the paths)
    // would ship without the patches: fail instead.
    buildEnd(err) {
      if (err || this.meta.watchMode) return;
      const prod = [...chunkPaths, ...indexPaths].filter((p) => p.includes("/prod/"));
      const missing = prod.filter((p) => !patched.has(p));
      if (missing.length) throw new Error(`mydraw: the Excalidraw patch did not run on ${missing.join(", ")}`);
    },
    // Dev pre-bundles Excalidraw (with rolldown); the same hook runs inside that bundle.
    config() {
      return {
        optimizeDeps: {
          rolldownOptions: {
            plugins: [
              {
                name: "mydraw-excalidraw-panel-pin-deps",
                transform(code, id) {
                  return isChunk(id) ? { code: patch(code, id), map: null } : null;
                },
              },
            ],
          },
        },
      };
    },
  };
}
