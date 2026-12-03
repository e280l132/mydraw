// Excalidraw scene -> draw.io (.drawio, mxGraph XML). Pure, works on loose element JSON.
// Mapping (approximate; Excalidraw styles don't map 1:1):
// - rectangle/ellipse/diamond -> vertex (rounded / ellipse / rhombus); bound text -> the cell's label
// - text -> text vertex; image -> shape=image with the file embedded as a data URI
// - icon node (container + image + caption) -> one image vertex labelled below the icon
// - zone (customData.mydrawZone + title) -> container vertex; members become its children
// - frame -> container vertex labelled above; children inside it
// - table (customData.mydrawTable) -> shape=table > tableRow > partialRectangle cells
// - arrow/line -> edge (source/target when bound, waypoints, arrowheads, dashed, elbow/curved)
// - user customData (keys not starting with "mydraw") and links -> <object> attributes
// - freedraw, embeds and iframes are skipped (reported in `warnings`)
import { DEFAULT_LAYER_ID, defaultLayer, findLayer, isPlainLayers, layerMap, layersOf, type Layer } from "./layers";
import { ACTION_KEY, actionOf, drawioLinkOf } from "./actions";
import { endLabelRef, endLabelsOf } from "./endLabels";
import { jumpOf } from "./lineJumps";
import { flowOf } from "./flow";
import { userData, type SceneEl } from "./sceneGraph";
import { escapeXml } from "./xml";
import { shadowKind, shadowOf } from "./shadow";
import { dashArrayFor, drawioDashPattern, NATIVE_DASH } from "./dash";
import { drawioDirection, gradientOf } from "./gradient";
import { modelFromScene, TABLE_KEY, tableParts, type TableEl } from "./table";

export interface DrawioEl extends SceneEl {
  angle?: number;
  opacity?: number;
  roughness?: number;
  fillStyle?: string;
  strokeWidth?: number;
  roundness?: { type: number; value?: number } | null;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  points?: readonly (readonly [number, number])[];
  fileId?: string | null;
  frameId?: string | null;
  name?: string | null;
  groupIds?: readonly string[];
  elbowed?: boolean;
}

export interface DrawioFile {
  dataURL: string;
  mimeType?: string;
}

export interface DrawioPage {
  name: string;
  elements: readonly DrawioEl[];
}

export interface DrawioOptions {
  /** Canvas background color (written as the page background, also used behind edge labels). */
  background?: string;
  /** Names of fonts outside Excalidraw's own set (mydraw's extra fonts), by font id. */
  fontNames?: Record<number, string>;
  /** mydraw layers (item 22), bottom first: written as draw.io layers (hidden ones with visible="0", locked ones locked=1). */
  layers?: readonly Layer[];
}

export interface DrawioResult {
  xml: string;
  warnings: string[];
}

const FONTS: Record<number, string> = {
  1: "Virgil",
  2: "Helvetica",
  3: "Courier New",
  5: "Excalifont",
  6: "Nunito",
  7: "Lilita One",
  8: "Comic Shanns",
  9: "Liberation Sans",
};

const r2 = (n: number | undefined) => Math.round((n ?? 0) * 100) / 100;

/** draw.io color: #rrggbb, or "none" for transparent. */
export function drawioColor(c: string | undefined | null): string | undefined {
  if (!c) return undefined;
  if (c === "transparent") return "none";
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  if (m) {
    if (m[2] === "00") return "none";
    const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
    return `#${h.toLowerCase()}`;
  }
  return /^[a-z]+$/i.test(c) ? c : undefined;
}

export function styleString(s: Record<string, string | number | null | undefined>): string {
  return Object.entries(s)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => (v === null ? k : `${k}=${v}`))
    .join(";") + ";";
}

/** Escape text for an html=1 label: entities for markup characters, <br> for line breaks. */
export function htmlLabel(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
}

/**
 * draw.io style data URI for an image: `data:<mime>,<base64>` (draw.io drops ";base64" because ";"
 * separates style entries).
 */
export function drawioImageUri(dataURL: string): string | null {
  const comma = dataURL.indexOf(",");
  if (comma < 0 || !dataURL.startsWith("data:")) return null;
  const meta = dataURL.slice(5, comma);
  const mime = meta.split(";")[0] || "application/octet-stream";
  let body = dataURL.slice(comma + 1);
  if (!/;base64/i.test(meta)) {
    const bytes = new TextEncoder().encode(decodeURIComponent(body));
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    body = btoa(bin);
  }
  return `data:${mime},${body.replace(/\s/g, "")}`;
}

function arrowhead(h: string | null | undefined): { arrow: string; fill?: number } {
  switch (h) {
    case null:
    case undefined:
      return { arrow: "none" };
    case "arrow":
      return { arrow: "open" };
    case "triangle":
      return { arrow: "block", fill: 1 };
    case "triangle_outline":
      return { arrow: "block", fill: 0 };
    case "dot":
    case "circle":
      return { arrow: "oval", fill: 1 };
    case "circle_outline":
      return { arrow: "oval", fill: 0 };
    case "diamond":
      return { arrow: "diamond", fill: 1 };
    case "diamond_outline":
      return { arrow: "diamond", fill: 0 };
    case "bar":
      return { arrow: "dash" };
    case "crowfoot_one":
      return { arrow: "ERone" };
    case "crowfoot_many":
      return { arrow: "ERmany" };
    case "crowfoot_one_or_many":
      return { arrow: "ERoneToMany" };
    default:
      return { arrow: "classic", fill: 1 };
  }
}

function strokeStyle(el: DrawioEl): Record<string, string | number | undefined> {
  const w = el.strokeWidth ?? 2;
  // Extra dash styles (shared/dash.ts) as a draw.io dashPattern, in units of the stroke width.
  const extra = dashArrayFor(el);
  if (extra) return { dashed: 1, dashPattern: drawioDashPattern(extra, w) };
  if (el.strokeStyle === "dashed") return { dashed: 1 };
  if (el.strokeStyle === "dotted") return { dashed: 1, dashPattern: drawioDashPattern(NATIVE_DASH.dotted(w), w) };
  return {};
}

/** Gradient fill (shared/gradient.ts): draw.io's gradientColor, with four directions or radial. */
function gradientStyle(el: DrawioEl): Record<string, string | number | undefined> {
  const g = gradientOf(el as never);
  return g ? { gradientColor: g.to, gradientDirection: drawioDirection(g) } : {};
}

function sketch(el: DrawioEl): Record<string, string | number | undefined> {
  if (!el.roughness) return {};
  const fill = el.fillStyle && el.fillStyle !== "solid" ? el.fillStyle : "solid";
  return { sketch: 1, curveFitting: 1, jiggle: 2, fillStyle: fill };
}

function common(el: DrawioEl): Record<string, string | number | undefined> {
  return {
    rotation: el.angle ? r2((el.angle * 180) / Math.PI) : undefined,
    opacity: el.opacity !== undefined && el.opacity < 100 ? el.opacity : undefined,
    // draw.io has one built-in drop shadow (on/off); the shadow's own settings don't carry over.
    // draw.io has one kind of shadow (a drop shadow): inner / 3D / ground shadows are left out.
    shadow: shadowOf(el) && ["drop", "layered"].includes(shadowKind(shadowOf(el))) ? 1 : undefined,
  };
}

function font(t: DrawioEl | undefined, names: Record<number, string> = {}): Record<string, string | number | undefined> {
  if (!t) return {};
  return {
    fontSize: t.fontSize ? r2(t.fontSize) : undefined,
    fontFamily: t.fontFamily ? (FONTS[t.fontFamily] ?? names[t.fontFamily]) : undefined,
    fontColor: drawioColor(t.strokeColor),
  };
}

const NAME_OK = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const RESERVED = new Set(["id", "label", "placeholders", "parent", "style", "vertex", "edge", "source", "target"]);

interface Cell {
  id: string;
  parent: string;
  value: string;
  style: string;
  kind: "vertex" | "edge";
  geometry: string;
  /** Extra <object> attributes (user properties, link). */
  props: Record<string, string>;
  /** The label is a template with `%key%` placeholders (draw.io `placeholders="1"`). */
  placeholders?: boolean;
  source?: string;
  target?: string;
  /** Extra mxCell attributes, written as is (e.g. connectable="0" on edge labels). */
  attrs?: string;
}

// Cells keep their element ids, except that the two root cells own "0" and "1": internally the
// default layer is LAYER, and `cellId` moves element ids "0"/"1" (and, to stay one-to-one, ids that
// already start with the prefix) out of the way when writing.
const LAYER = "\u0000layer";
const ID_PREFIX = "mydraw-";
const cellId = (id: string): string => (id === LAYER ? "1" : id === "0" || id === "1" || id.startsWith(ID_PREFIX) ? `${ID_PREFIX}${id}` : id);
const withCellIds = (c: Cell): Cell => ({
  ...c,
  id: cellId(c.id),
  parent: cellId(c.parent),
  source: c.source === undefined ? undefined : cellId(c.source),
  target: c.target === undefined ? undefined : cellId(c.target),
});

/** draw.io layer cell id for a mydraw layer: the default layer is "1". */
const layerCellId = (id: string) => (id === DEFAULT_LAYER_ID ? "1" : `${ID_PREFIX}layer-${id}`);

/** The root's layer cells: "1" alone, or one per mydraw layer (bottom first). */
function layerCellsXml(layers: readonly Layer[] | undefined): string {
  if (!layers || isPlainLayers(layers)) return `<mxCell id="1" parent="0"/>`;
  const list = layersOf(layers);
  const withDefault = list.some((l) => l.id === DEFAULT_LAYER_ID) ? list : [defaultLayer(), ...list];
  return withDefault
    .map((l) => `<mxCell id="${escapeXml(layerCellId(l.id))}" value="${escapeXml(l.name)}"${l.locked ? ' style="locked=1;"' : ""} parent="0"${l.visible ? "" : ' visible="0"'}/>`)
    .join("");
}

/** A top-level cell (parent = the default layer) goes in its element's layer. */
function inLayer(c: Cell, raw: Cell, layerOfEl: Map<string, string> | null): Cell {
  if (!layerOfEl || raw.parent !== LAYER) return c;
  const l = layerOfEl.get(raw.id);
  return l && l !== DEFAULT_LAYER_ID ? { ...c, parent: layerCellId(l) } : c;
}

function cellXml(c: Cell): string {
  const kindAttr = (c.kind === "vertex" ? 'vertex="1"' : 'edge="1"') + (c.attrs ? ` ${c.attrs}` : "");
  const ends = `${c.source ? ` source="${escapeXml(c.source)}"` : ""}${c.target ? ` target="${escapeXml(c.target)}"` : ""}`;
  const propNames = Object.keys(c.props);
  if (!propNames.length && !c.placeholders) {
    return `<mxCell id="${escapeXml(c.id)}" value="${escapeXml(c.value)}" style="${escapeXml(c.style)}" ${kindAttr} parent="${escapeXml(c.parent)}"${ends}>${c.geometry}</mxCell>`;
  }
  const attrs = propNames.map((k) => ` ${k}="${escapeXml(c.props[k])}"`).join("");
  const ph = c.placeholders ? ' placeholders="1"' : "";
  return `<object label="${escapeXml(c.value)}"${ph}${attrs} id="${escapeXml(c.id)}"><mxCell style="${escapeXml(c.style)}" ${kindAttr} parent="${escapeXml(c.parent)}"${ends}>${c.geometry}</mxCell></object>`;
}

/** A cell's label: the template (with placeholders=1) when the label has one, else its text. */
function labelCell(t: DrawioEl | undefined): { value: string; placeholders?: boolean } {
  const tpl = t?.customData?.mydrawTemplate;
  if (typeof tpl === "string" && /%[A-Za-z_][\w.-]*%/.test(tpl)) return { value: htmlLabel(tpl), placeholders: true };
  return { value: htmlLabel(t?.text ?? "") };
}

/** Click actions (item 32) while a file is written: frame id -> its draw.io page id, mydraw layers. */
let actionCtx: { pageOfFrame: Map<string, string>; layers: readonly Layer[] } | null = null;

function props(el: DrawioEl): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(userData(el))) if (NAME_OK.test(k) && !RESERVED.has(k)) out[k] = v;
  if (el.link) out.link = el.link;
  // Click actions (item 32): kept as an attribute (read back by drawioReader); where draw.io has the
  // same thing (a page link, a layer show / hide / toggle action, a web link) also as the cell's link.
  const action = actionOf(el.customData);
  if (action) {
    out[ACTION_KEY] = JSON.stringify(action);
    const layers = actionCtx?.layers ?? [];
    const link = drawioLinkOf(
      action,
      (t) => actionCtx?.pageOfFrame.get(t) ?? null,
      (t) => {
        const l = findLayer(layersOf(layers), t);
        return l ? layerCellId(l.id) : null;
      },
    );
    if (link && !el.link) out.link = link;
  }
  return out;
}

function pageXml(page: DrawioPage, files: Record<string, DrawioFile>, opts: DrawioOptions, warnings: Set<string>, index: number): string {
  const fontOf = (t: DrawioEl | undefined) => font(t, opts.fontNames);
  const live = page.elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const consumed = new Set<string>();
  const skipped: Record<string, number> = {};
  const labelOf = (el: DrawioEl): DrawioEl | undefined => {
    const ref = el.boundElements?.find((b) => b.type === "text");
    const t = ref ? byId.get(ref.id) : undefined;
    return t && t.type === "text" ? t : undefined;
  };

  // Icon nodes: container + image (same innermost group) + caption.
  const iconImage = new Map<string, DrawioEl>();
  for (const el of live) {
    if (el.customData?.mydrawNode !== "icon") continue;
    const g = el.groupIds?.[0];
    const img = g ? live.find((m) => m.type === "image" && m.groupIds?.[0] === g) : undefined;
    if (img) {
      iconImage.set(el.id, img);
      consumed.add(img.id);
    }
  }
  // Which cell an element id maps to (an icon's image or caption -> the icon node).
  const cellIdOf = new Map<string, string>();
  for (const [node, img] of iconImage) cellIdOf.set(img.id, node);

  for (const el of live) {
    if (el.type === "text" && el.containerId && byId.has(el.containerId)) consumed.add(el.id);
    if (el.type === "text" && typeof el.customData?.mydrawZoneTitle === "string" && byId.has(el.customData.mydrawZoneTitle)) consumed.add(el.id);
    // Arrow end labels (item 25) are written as edge label children at x = -1 / 1 (below).
    const endOf = endLabelRef(el);
    if (el.type === "text" && endOf && byId.has(endOf.arrow)) consumed.add(el.id);
  }

  const isZone = (el: DrawioEl) => !!el.customData?.mydrawZone;
  const isFrame = (el: DrawioEl) => el.type === "frame" || el.type === "magicframe";
  const containers = new Set(live.filter((e) => isZone(e) || isFrame(e)).map((e) => e.id));

  // Parent cell: zone membership first, then frame.
  const parentOf = (el: DrawioEl): string => {
    const z = el.customData?.mydrawZoneId;
    if (typeof z === "string" && containers.has(z) && z !== el.id) return z;
    if (el.frameId && containers.has(el.frameId) && el.frameId !== el.id && !isFrame(el)) return el.frameId;
    return LAYER;
  };
  // Guard against membership cycles: walk up, drop the link that closes a loop.
  const parent = new Map<string, string>();
  for (const id of containers) {
    let p = parentOf(byId.get(id)!);
    const seen = new Set([id]);
    for (let q = p; q !== LAYER; q = parentOf(byId.get(q)!)) {
      if (seen.has(q)) {
        p = LAYER;
        break;
      }
      seen.add(q);
    }
    parent.set(id, p);
  }
  const parentId = (el: DrawioEl) => (containers.has(el.id) ? parent.get(el.id)! : parentOf(el));
  const depth = (id: string): number => {
    let d = 0;
    for (let p = parent.get(id) ?? LAYER; p !== LAYER; p = parent.get(p) ?? LAYER) d++;
    return d;
  };
  const origin = (pid: string): { x: number; y: number } => {
    const p = byId.get(pid);
    return p ? { x: p.x ?? 0, y: p.y ?? 0 } : { x: 0, y: 0 };
  };
  const geom = (el: DrawioEl, pid: string, box?: DrawioEl) => {
    const b = box ?? el;
    const o = origin(pid);
    return `<mxGeometry x="${r2((b.x ?? 0) - o.x)}" y="${r2((b.y ?? 0) - o.y)}" width="${r2(b.width)}" height="${r2(b.height)}" as="geometry"/>`;
  };

  const cells: Cell[] = [];

  // Containers first (frames, then zones by depth) so parents precede their children.
  const containerEls = live
    .filter((e) => containers.has(e.id))
    .sort((a, b) => Number(isZone(a)) - Number(isZone(b)) || depth(a.id) - depth(b.id));
  for (const el of containerEls) {
    const pid = parentId(el);
    if (isFrame(el)) {
      cells.push({
        id: el.id,
        parent: pid,
        value: htmlLabel(el.name ?? ""),
        kind: "vertex",
        geometry: geom(el, pid),
        props: props(el),
        style: styleString({
          rounded: 0,
          whiteSpace: "wrap",
          html: 1,
          container: 1,
          collapsible: 0,
          fillColor: "none",
          strokeColor: "#bbbbbb",
          verticalLabelPosition: "top",
          verticalAlign: "bottom",
          align: "left",
          fontColor: "#666666",
          mydrawFrame: 1,
        }),
      });
      continue;
    }
    const title = live.find((t) => t.type === "text" && t.customData?.mydrawZoneTitle === el.id);
    // Swimlanes (item 24): a pool is a draw.io swimlane stacking its lanes; each lane a swimlane.
    const pool = el.customData?.mydrawPool as { orientation?: string } | undefined;
    const laneOf = typeof el.customData?.mydrawLaneOf === "string" && containers.has(el.customData.mydrawLaneOf as string);
    const lanesOfPool = pool ? live.filter((l) => l.customData?.mydrawLaneOf === el.id && containers.has(l.id)) : [];
    const firstLane = lanesOfPool.length ? lanesOfPool.reduce((a, b) => (pool?.orientation === "vertical" ? ((a.x ?? 0) <= (b.x ?? 0) ? a : b) : (a.y ?? 0) <= (b.y ?? 0) ? a : b)) : null;
    const startSize = (z: DrawioEl, t: DrawioEl | undefined, next?: DrawioEl | null) =>
      next ? Math.max(4, Math.round((next.y ?? 0) - (z.y ?? 0))) : t ? Math.max(4, Math.round((t.y ?? 0) - (z.y ?? 0) + (t.height ?? 0) + 6)) : 4;
    const swim = pool
      ? { swimlane: null, childLayout: "stackLayout", horizontalStack: pool.orientation === "vertical" ? 1 : 0, resizeParent: 1, resizeParentMax: 0, horizontal: 1, startSize: startSize(el, title, firstLane), swimlaneFillColor: drawioColor(el.backgroundColor), mydrawPool: pool.orientation === "vertical" ? "vertical" : "horizontal" }
      : laneOf
        ? { swimlane: null, horizontal: 1, startSize: startSize(el, title), swimlaneFillColor: drawioColor(el.backgroundColor), mydrawLane: 1 }
        : {};
    cells.push({
      id: el.id,
      parent: pid,
      value: htmlLabel(title?.text ?? ""),
      kind: "vertex",
      geometry: geom(el, pid),
      props: props(el),
      style: styleString({
        rounded: el.roundness ? 1 : 0,
        arcSize: el.roundness ? 4 : undefined,
        whiteSpace: "wrap",
        html: 1,
        container: 1,
        collapsible: 0,
        recursiveResize: 0,
        fillColor: drawioColor(el.backgroundColor),
        strokeColor: drawioColor(el.strokeColor),
        strokeWidth: el.strokeWidth,
        ...strokeStyle(el),
        verticalAlign: "top",
        align: "left",
        spacingLeft: 10,
        spacingTop: 2,
        fontStyle: 1,
        ...fontOf(title),
        ...common(el),
        mydrawZone: 1,
        ...swim,
      }),
    });
  }

  // Tables (item 20): shape=table > tableRow > partialRectangle cells, the way draw.io's own
  // table is built; the reader turns them back into tables. Arrows to a cell attach to the table.
  for (const el of live) {
    if (consumed.has(el.id) || containers.has(el.id) || !el.customData?.[TABLE_KEY]) continue;
    const p = tableParts(el as unknown as TableEl, live as unknown as TableEl[]);
    if (!p) continue;
    const m = modelFromScene(p) ?? p.model;
    for (const mem of p.members) if (mem.id !== el.id) {
      consumed.add(mem.id);
      cellIdOf.set(mem.id, el.id);
    }
    const pid = parentId(el);
    const first = p.texts.flat().find(Boolean) as DrawioEl | undefined;
    const size = (first?.fontSize as number | undefined) ?? m.style.fontSize;
    cells.push({
      id: el.id,
      parent: pid,
      value: "",
      kind: "vertex",
      geometry: geom(el, pid),
      props: props(el),
      style: styleString({
        shape: "table",
        startSize: 0,
        container: 1,
        collapsible: 0,
        childLayout: "tableLayout",
        fixedRows: 1,
        rowLines: 1,
        columnLines: 1,
        fontSize: size,
        strokeColor: drawioColor(el.strokeColor),
        fillColor: "none",
        html: 1,
        mydrawTable: 1,
        mydrawHeader: m.header ? 1 : 0,
      }),
    });
    let y = 0;
    for (let r = 0; r < m.rows; r++) {
      const rowCells = p.cells[r];
      const h = (rowCells[0]?.height as number | undefined) ?? 36;
      const rowId = `${el.id}-row${r}`;
      cells.push({
        id: rowId,
        parent: el.id,
        value: "",
        kind: "vertex",
        geometry: `<mxGeometry y="${r2(y)}" width="${r2(el.width)}" height="${r2(h)}" as="geometry"/>`,
        props: {},
        style: styleString({
          shape: "tableRow",
          horizontal: 0,
          startSize: 0,
          swimlaneHead: 0,
          swimlaneBody: 0,
          strokeColor: "inherit",
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
          collapsible: 0,
          dropTarget: 0,
          fillColor: "none",
          points: "[[0,0.5],[1,0.5]]",
          portConstraint: "eastwest",
          fontSize: size,
          html: 1,
        }),
      });
      let x = 0;
      for (let c = 0; c < m.cols; c++) {
        const cell = rowCells[c] as DrawioEl | undefined;
        const text = p.texts[r][c] as DrawioEl | undefined;
        const w = m.colWidths[c];
        cells.push({
          id: cell?.id ?? `${el.id}-r${r}c${c}`,
          parent: rowId,
          value: htmlLabel(m.cells[r][c]),
          kind: "vertex",
          geometry: `<mxGeometry x="${r2(x)}" width="${r2(w)}" height="${r2(h)}" as="geometry"><mxRectangle width="${r2(w)}" height="${r2(h)}" as="alternateBounds"/></mxGeometry>`,
          props: {},
          attrs: 'connectable="0"',
          style: styleString({
            shape: "partialRectangle",
            html: 1,
            whiteSpace: "wrap",
            connectable: 0,
            strokeColor: "inherit",
            overflow: "hidden",
            fillColor: drawioColor(cell?.backgroundColor) ?? "none",
            top: 0,
            left: 0,
            bottom: 0,
            right: 0,
            pointerEvents: 1,
            align: text?.textAlign ?? m.align?.[c] ?? "left",
            verticalAlign: "middle",
            spacingLeft: 4,
            spacingRight: 4,
            ...fontOf(text),
          }),
        });
        x += w;
      }
      y += h;
    }
    consumed.add(el.id);
  }

  const edges: DrawioEl[] = [];
  for (const el of live) {
    if (consumed.has(el.id) || containers.has(el.id)) continue;
    if (el.type === "arrow" || el.type === "line") {
      edges.push(el);
      continue;
    }
    const pid = parentId(el);
    const base = { id: el.id, parent: pid, kind: "vertex" as const, props: props(el) };
    if (el.customData?.mydrawNode === "icon") {
      const img = iconImage.get(el.id);
      const caption = labelOf(el);
      const uri = img?.fileId ? files[img.fileId]?.dataURL : undefined;
      const imageUri = uri ? drawioImageUri(uri) : null;
      if (!img || !imageUri) {
        warnings.add("icon nodes without an image file were written as plain boxes");
      }
      cells.push({
        ...base,
        ...labelCell(caption),
        geometry: geom(el, pid, img ?? el),
        style: imageUri
          ? styleString({
              shape: "image",
              html: 1,
              verticalLabelPosition: "bottom",
              verticalAlign: "top",
              labelBackgroundColor: "none",
              imageAspect: 0,
              aspect: "fixed",
              image: imageUri,
              ...fontOf(caption),
              ...common(img!),
              mydrawIcon: 1,
            })
          : styleString({ rounded: 0, whiteSpace: "wrap", html: 1, ...fontOf(caption) }),
      });
      continue;
    }
    if (el.type === "image") {
      const uri = el.fileId ? files[el.fileId]?.dataURL : undefined;
      const imageUri = uri ? drawioImageUri(uri) : null;
      if (!imageUri) {
        skipped["images without file data"] = (skipped["images without file data"] ?? 0) + 1;
        continue;
      }
      cells.push({
        ...base,
        value: "",
        geometry: geom(el, pid),
        style: styleString({ shape: "image", html: 1, imageAspect: 0, aspect: "fixed", image: imageUri, ...common(el) }),
      });
      continue;
    }
    if (el.type === "text") {
      cells.push({
        ...base,
        value: htmlLabel(el.text ?? ""),
        geometry: geom(el, pid),
        style: styleString({
          text: null,
          html: 1,
          align: el.textAlign ?? "left",
          verticalAlign: "top",
          strokeColor: "none",
          fillColor: "none",
          spacing: 0,
          ...fontOf(el),
          ...common(el),
        }),
      });
      continue;
    }
    if (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") {
      const label = labelOf(el);
      const shape = el.type === "ellipse" ? { ellipse: null } : el.type === "diamond" ? { rhombus: null } : {};
      cells.push({
        ...base,
        ...labelCell(label),
        geometry: geom(el, pid),
        style: styleString({
          ...shape,
          rounded: el.type === "rectangle" ? (el.roundness ? 1 : 0) : undefined,
          // Custom corner radius (fine-tune slider): draw.io's absolute arcSize is the corner diameter.
          ...(el.type === "rectangle" && el.roundness?.type === 3 && el.roundness.value !== undefined
            ? { absoluteArcSize: 1, arcSize: Math.round(2 * Math.min(el.roundness.value, Math.min(Math.abs(el.width ?? 0), Math.abs(el.height ?? 0)) / 4)) }
            : {}),
          whiteSpace: "wrap",
          html: 1,
          fillColor: drawioColor(el.backgroundColor),
          ...gradientStyle(el),
          strokeColor: drawioColor(el.strokeColor),
          strokeWidth: el.strokeWidth,
          ...strokeStyle(el),
          ...sketch(el),
          align: label?.textAlign,
          verticalAlign: label?.verticalAlign,
          ...fontOf(label),
          ...common(el),
        }),
      });
      continue;
    }
    const kind = el.type === "freedraw" ? "freehand drawings" : `${el.type} elements`;
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  }

  const exported = new Set(cells.map((c) => c.id));
  const endCell = (b: { elementId: string } | null | undefined): string | undefined => {
    if (!b) return undefined;
    const id = cellIdOf.get(b.elementId) ?? b.elementId;
    return exported.has(id) ? id : undefined;
  };
  for (const el of edges) {
    const pts = (el.points ?? [[0, 0]]).map(([px, py]) => ({ x: r2((el.x ?? 0) + px), y: r2((el.y ?? 0) + py) }));
    const first = pts[0];
    const last = pts[pts.length - 1];
    const source = endCell(el.startBinding);
    const target = endCell(el.endBinding);
    const routing = el.elbowed || el.customData?.mydrawRouting === "elbow" ? "elbow" : el.customData?.mydrawRouting === "curved" || (el.roundness && !el.elbowed) ? "curved" : "straight";
    const isLine = el.type === "line";
    const start = arrowhead(isLine ? null : el.startArrowhead);
    const end = arrowhead(isLine ? null : el.endArrowhead);
    const label = labelOf(el);
    const waypoints = pts.slice(1, -1);
    cells.push({
      id: el.id,
      parent: LAYER,
      value: htmlLabel(label?.text ?? ""),
      kind: "edge",
      source,
      target,
      props: props(el),
      geometry:
        `<mxGeometry relative="1" as="geometry">` +
        `<mxPoint x="${first.x}" y="${first.y}" as="sourcePoint"/><mxPoint x="${last.x}" y="${last.y}" as="targetPoint"/>` +
        (waypoints.length ? `<Array as="points">${waypoints.map((p) => `<mxPoint x="${p.x}" y="${p.y}"/>`).join("")}</Array>` : "") +
        `</mxGeometry>`,
      style: styleString({
        edgeStyle: routing === "elbow" ? "orthogonalEdgeStyle" : "none",
        curved: routing === "curved" ? 1 : undefined,
        rounded: 0,
        html: 1,
        strokeColor: drawioColor(el.strokeColor),
        strokeWidth: el.strokeWidth,
        ...strokeStyle(el),
        ...sketch(el),
        endArrow: end.arrow,
        endFill: end.fill,
        startArrow: start.arrow,
        startFill: start.fill,
        // Line jumps (item 26): draw.io's own jumpStyle / jumpSize.
        ...(jumpOf(el) ? { jumpStyle: jumpOf(el)!.style, jumpSize: jumpOf(el)!.size } : {}),
        // Flow animation (item 27): draw.io's own flowAnimation (its speed is one setting for all).
        ...(flowOf(el) ? { flowAnimation: 1 } : {}),
        labelBackgroundColor: drawioColor(opts.background) ?? "#ffffff",
        ...fontOf(label),
        ...common(el),
      }),
    });
    // Labels at the ends (item 25): draw.io edge labels at x = -1 (source) / 1 (target), offset from that end.
    const ends = endLabelsOf(el.id, live);
    for (const [end, at, x] of [["start", first, -1], ["end", last, 1]] as const) {
      const ref = ends[end];
      const t = ref ? byId.get(ref.id) : undefined;
      if (!t) continue;
      const ox = r2((t.x ?? 0) + (t.width ?? 0) / 2 - at.x);
      const oy = r2((t.y ?? 0) + (t.height ?? 0) / 2 - at.y);
      cells.push({
        id: t.id,
        parent: el.id,
        value: htmlLabel(t.text ?? ""),
        kind: "vertex",
        attrs: 'connectable="0"',
        props: {},
        geometry: `<mxGeometry x="${x}" relative="1" as="geometry"><mxPoint x="${ox}" y="${oy}" as="offset"/></mxGeometry>`,
        style: styleString({ edgeLabel: null, html: 1, align: "center", verticalAlign: "middle", resizable: 0, points: "[]", labelBackgroundColor: "none", ...fontOf(t), mydrawEndLabel: end }),
      });
    }
  }

  for (const [what, n] of Object.entries(skipped)) warnings.add(`skipped ${n} ${what}`);

  const layerOfEl = opts.layers && !isPlainLayers(opts.layers) ? layerMap(live as never, opts.layers) : null;
  const bg = drawioColor(opts.background);
  const model =
    `<mxGraphModel dx="0" dy="0" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0"${bg && bg !== "none" ? ` background="${bg}"` : ""}>` +
    `<root><mxCell id="0"/>` +
    layerCellsXml(opts.layers) +
    cells.map((c) => cellXml(inLayer(withCellIds(c), c, layerOfEl))).join("") +
    `</root></mxGraphModel>`;
  return `<diagram id="page-${index + 1}" name="${escapeXml(page.name || `Page-${index + 1}`)}">${model}</diagram>`;
}

/** Write a .drawio file (uncompressed XML, one diagram page per entry in `pages`). */
export function toDrawio(pages: readonly DrawioPage[], files: Record<string, DrawioFile>, opts: DrawioOptions = {}): DrawioResult {
  if (!pages.length) throw new Error("nothing to export");
  const warnings = new Set<string>();
  const pageOfFrame = new Map<string, string>();
  pages.forEach((p, i) => p.elements.forEach((e) => (e.type === "frame" || e.type === "magicframe") && !e.isDeleted && pageOfFrame.set(e.id, `page-${i + 1}`)));
  actionCtx = { pageOfFrame, layers: opts.layers ?? [] };
  let body: string;
  try {
    body = pages.map((p, i) => pageXml(p, files, opts, warnings, i)).join("");
  } finally {
    actionCtx = null;
  }
  return {
    xml: `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="mydraw" agent="mydraw" version="1" type="device">${body}</mxfile>\n`,
    warnings: [...warnings],
  };
}
