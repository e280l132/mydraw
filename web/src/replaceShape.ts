// Replace shape, keep connections (item 4): swap shapes or icon nodes for another shape, a drawn
// shape (database, cloud, ...) or a stencil icon. The new unit takes over the old one's element id,
// so every arrow bound to it stays bound; it is centred where the old one was (shared/replaceShape.ts),
// keeps its label, properties, zone, pin and outer groups, sits at its place in the stacking order,
// and the arrows re-route. One undo step for all of them.
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { carriedData, replacementBox } from "../../shared/replaceShape";
import type { LibraryItem } from "../../shared/library";
import type { IconSketch } from "../../shared/iconSketch";
import { isSvgShape, type SvgShape } from "../../shared/shapeSvgs";
import { loadIconImage, makeIconNode, shapeImage } from "./agent/diagram";
import { boundsOf, boundTextOf, buildElements, isIconNode, isLinear, isZone, reroute, type El, type ElMap } from "./agent/sceneOps";
import { captionFontId, type CaptionPrefs } from "./library/captionFont";

/** What to replace with: a plain shape, a drawn shape, or a stencil icon. */
export type ReplaceWith = { shape: "rectangle" | "rounded" | "ellipse" | "diamond" | SvgShape } | { stencil: LibraryItem };

/** The shapes offered (picker row, MCP): id and label. */
export const REPLACE_SHAPES = [
  ["rectangle", "Rectangle"],
  ["rounded", "Rounded"],
  ["ellipse", "Ellipse"],
  ["diamond", "Diamond"],
  ["cylinder", "Database"],
  ["cloud", "Cloud"],
  ["document", "Document"],
  ["queue", "Queue"],
  ["actor", "Person"],
  ["server", "Server"],
  ["hexagon", "Hexagon"],
  ["folder", "Folder"],
] as const;

export interface ReplaceOptions {
  /** Keep the old size (default: yes when a shape replaces a plain shape). Icons always come at their own size. */
  keepSize?: boolean;
  sketch?: IconSketch | null;
  captionPrefs?: CaptionPrefs | null;
}

const PLAIN = new Set(["rectangle", "ellipse", "diamond"]);
const STYLE_KEYS = ["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity"] as const;
type Loose = Record<string, unknown>;

/** The element a replace acts on (labels, icon images and captions count as their shape or node), or null. */
export function replaceTarget(el: El, map: ElMap): El | null {
  const container = (el as El & { containerId?: string | null }).containerId;
  let t = el.type === "text" && container && map.get(container) ? map.get(container)! : el;
  if ((t.type === "image" || t.type === "text") && t.groupIds.length) {
    const node = [...map.values()].find((n) => isIconNode(n) && n.groupIds[0] === t.groupIds[0]);
    if (node) t = node;
  }
  if (isIconNode(t)) return t;
  if (PLAIN.has(t.type) && !isZone(t) && !t.customData?.mydrawLegend && !isLinear(t)) return t;
  return null;
}

/** The old unit's members: an icon node's whole inner group, or a shape and its label. */
function membersOf(t: El, map: ElMap): El[] {
  if (isIconNode(t) && t.groupIds.length) return [...map.values()].filter((e) => e.groupIds[0] === t.groupIds[0]);
  const label = boundTextOf(t, map);
  return label ? [t, label] : [t];
}

async function buildUnit(api: ExcalidrawImperativeAPI, old: El, map: ElMap, w: ReplaceWith, opts: ReplaceOptions): Promise<{ els: El[]; files: BinaryFileData[] }> {
  const st = api.getAppState();
  const label = boundTextOf(old, map) as (El & { originalText?: string; text?: string }) | undefined;
  const text = label?.originalText ?? label?.text ?? "";
  const data = carriedData(old.customData as Loose | undefined);
  const oldBox = boundsOf(membersOf(old, map).filter((e) => !(e.customData?.mydrawSubtitleOf)));
  const fromPlain = PLAIN.has(old.type) && !isIconNode(old);
  const shapeKind = "shape" in w ? w.shape : null;
  const keep = opts.keepSize ?? (fromPlain && shapeKind !== null);
  const style: Loose = fromPlain ? Object.fromEntries(STYLE_KEYS.map((k) => [k, (old as unknown as Loose)[k]])) : {};
  const link = old.link ? { link: old.link } : {};
  const sceneWithout = (api.getSceneElements() as El[]).filter((e) => e.id !== old.id && !(label && e.id === label.id));

  if (shapeKind === "rectangle" || shapeKind === "rounded" || shapeKind === "ellipse" || shapeKind === "diamond") {
    const box = replacementBox(oldBox, { width: 140, height: 70 }, keep);
    const r = buildElements(
      [
        {
          type: shapeKind === "rounded" ? "rectangle" : shapeKind,
          id: old.id,
          ...box,
          ...style,
          ...(shapeKind === "rounded" ? { roundness: { type: 3 } } : shapeKind === "rectangle" ? { roundness: null } : {}),
          ...(text ? { label: text } : {}),
          ...link,
          customData: data,
        },
      ],
      sceneWithout,
      st,
    );
    return { els: r.added, files: [] };
  }
  const font = captionFontId(opts.captionPrefs ?? null, !!opts.sketch, st.currentItemFontFamily as number);
  const ink = (fromPlain && old.strokeColor) || st.currentItemStrokeColor;
  if (shapeKind && isSvgShape(shapeKind)) {
    const box = replacementBox(oldBox, { width: 140, height: 90 }, keep);
    const fill = fromPlain && old.backgroundColor !== "transparent" ? old.backgroundColor : st.currentItemBackgroundColor && st.currentItemBackgroundColor !== "transparent" ? st.currentItemBackgroundColor : "#ffffff";
    const drawn = await shapeImage(shapeKind, { width: box.width, height: box.height, stroke: ink, fill, strokeWidth: fromPlain ? old.strokeWidth : st.currentItemStrokeWidth });
    const [container, image, ...rest] = makeIconNode({ id: old.id, image: drawn.image as never, caption: text, fontFamily: font, strokeColor: ink, x: box.x, y: box.y, labelInside: true, customData: { ...data, mydrawShape: shapeKind } });
    // The shape image goes first: Excalidraw draws a bound label right after its container.
    return { els: [image, { ...container, ...link } as El, ...rest], files: [drawn.file] };
  }
  const item = (w as { stencil: LibraryItem }).stencil;
  const { image, files } = await loadIconImage(item, { fontFamily: font, strokeColor: ink, sketch: opts.sketch ?? null });
  const els = makeIconNode({ id: old.id, image, caption: text || item.name, fontFamily: font, strokeColor: ink, x: 0, y: 0, customData: data, stencil: { id: item.id, name: item.name } });
  if (old.link) els[0] = { ...els[0], link: old.link } as El;
  // An icon always comes at its own size (an icon stretched to a box would look wrong).
  const nat = boundsOf(els);
  const box = replacementBox(oldBox, nat, false);
  const dx = box.x - nat.x;
  const dy = box.y - nat.y;
  return { els: els.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy }) as El), files };
}

/**
 * Replace each unit of `ids` (shapes or icon nodes) with `w`. One undo step. Returns the ids that were
 * replaced (the same ids: the new units take them over) and how many selected things were skipped.
 */
export async function replaceUnits(api: ExcalidrawImperativeAPI, ids: readonly string[], w: ReplaceWith, opts: ReplaceOptions = {}): Promise<{ replaced: string[]; skipped: number }> {
  const live = () => new Map((api.getSceneElements() as El[]).filter((e) => !e.isDeleted).map((e) => [e.id, e])) as ElMap;
  let map = live();
  const targets = new Map<string, El>();
  let skipped = 0;
  for (const id of ids) {
    const el = map.get(id);
    if (!el) throw new Error(`no element with id "${id}"`);
    const t = replaceTarget(el, map);
    if (t) targets.set(t.id, t);
    else if (!isLinear(el)) skipped++;
  }
  // Build everything first (icons load asynchronously), then swap in one scene update.
  const built: { old: El; members: El[]; els: El[]; outer: string[] }[] = [];
  const files: BinaryFileData[] = [];
  for (const t of targets.values()) {
    const members = membersOf(t, map);
    const outer = isIconNode(t) ? t.groupIds.slice(1) : [...t.groupIds];
    const r = await buildUnit(api, t, map, w, opts);
    built.push({ old: t, members, els: r.els, outer });
    files.push(...r.files);
  }
  if (!built.length) return { replaced: [], skipped };
  map = live(); // the scene may have changed while icons loaded
  const now = api.getSceneElementsIncludingDeleted() as El[];
  const gone = new Set(built.flatMap((b) => b.members.map((m) => m.id)));
  const fresh = new Map<string, El[]>();
  for (const b of built) {
    const cur = map.get(b.old.id) ?? b.old;
    // Arrows bound to the old unit stay bound to the id the new one keeps.
    const arrows = (cur.boundElements ?? []).filter((x) => x.type === "arrow" && map.has(x.id));
    fresh.set(
      b.old.id,
      b.els.map((e) => {
        const isMain = e.id === b.old.id;
        return {
          ...e,
          index: null,
          groupIds: [...e.groupIds, ...b.outer],
          ...(isMain ? { version: cur.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), boundElements: [...(e.boundElements ?? []), ...arrows] } : {}),
        } as El;
      }),
    );
  }
  // Old members are deleted in place; each new unit goes where its old main element was.
  const out: El[] = [];
  for (const e of now) {
    const unit = fresh.get(e.id);
    if (unit) out.push(...unit);
    else if (gone.has(e.id)) out.push({ ...e, isDeleted: true, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) } as El);
    else out.push(e);
  }
  // Re-route the arrows of every replaced unit on the new geometry.
  const after: ElMap = new Map(out.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const routed = new Map<string, El>();
  for (const b of built) {
    for (const ref of after.get(b.old.id)?.boundElements ?? []) {
      const arrow = after.get(ref.id);
      if (!arrow || ref.type !== "arrow") continue;
      for (const r of reroute(arrow, after)) {
        after.set(r.id, r);
        routed.set(r.id, r);
      }
    }
  }
  api.updateScene({
    elements: out.map((e) => routed.get(e.id) ?? e) as ExcalidrawElement[],
    appState: { selectedElementIds: Object.fromEntries(built.map((b) => [b.old.id, true])) } as Partial<AppState> as AppState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  // Files after the scene update, so Excalidraw starts loading them (see CLAUDE.md).
  if (files.length) api.addFiles(files);
  return { replaced: built.map((b) => b.old.id), skipped };
}

/** Something in the selection can be replaced (a shape or an icon node). */
export function canReplaceSelection(api: ExcalidrawImperativeAPI): boolean {
  const sel = api.getAppState().selectedElementIds;
  const map: ElMap = new Map((api.getSceneElements() as El[]).filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  return Object.keys(sel).some((id) => map.has(id) && replaceTarget(map.get(id)!, map) !== null);
}
