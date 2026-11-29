// Edit style… (right-click on one element, palette): its style fields as JSON, applied through the
// same validation the agent's update_elements uses (applyUpdates), as one undo step. Only fields the
// user changed are sent, so a field the element can't take (a gradient on an arrow) only errors when
// it is edited.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { strokeStyleName } from "../../shared/dash";
import { gradientOf, gradientPresetOf } from "../../shared/gradient";
import { storedPattern } from "../../shared/fillPattern";
import { outlineOf } from "../../shared/textOutline";
import { describeShadow, shadowOf } from "../../shared/shadow";
import { fontNameById } from "./fontRegistry";
import { applyUpdates, bindTarget, isIconNode, isLinear, type El, type ElMap } from "./agent/sceneOps";
import { commitElements, selectedIds } from "./uiActions";

type Loose = Record<string, unknown>;

/** Fields the editor shows and accepts. */
export const STYLE_FIELDS = [
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeWidth",
  "strokeStyle",
  "roughness",
  "opacity",
  "roundness",
  "fontFamily",
  "fontSize",
  "textAlign",
  "shadow",
  "gradient",
  "fillPattern",
  "textOutline",
] as const;

const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);

/** The one element Edit style works on: a single selected element (a label counts as its shape); not icon nodes. */
export function editStyleTarget(api: ExcalidrawImperativeAPI): El | string {
  const live = (api.getSceneElements() as El[]).filter((e) => !e.isDeleted);
  const map: ElMap = new Map(live.map((e) => [e.id, e]));
  const owners = new Set<string>();
  for (const id of selectedIds(api)) {
    const e = map.get(id)!;
    const container = (e as El & { containerId?: string | null }).containerId;
    owners.add(e.type === "text" && container && map.has(container) ? container : bindTarget(e, map).id);
  }
  if (owners.size !== 1) return "Select one shape, text or arrow to edit its style";
  const el = map.get([...owners][0])!;
  if (isIconNode(el)) return "Icons have their own style window (Icon style in the panel)";
  return el;
}

/** The element's style as editable JSON values (names for fonts, dashes, presets). */
export function styleSnapshot(el: El): Loose {
  const e = el as El & Loose;
  const out: Loose = { strokeColor: el.strokeColor };
  if (!isLinear(el) && el.type !== "text" && el.type !== "image") {
    out.backgroundColor = el.backgroundColor;
    out.fillStyle = el.fillStyle;
  }
  if (el.type !== "text" && el.type !== "image") {
    out.strokeWidth = el.strokeWidth;
    out.strokeStyle = strokeStyleName(el as never);
    out.roughness = el.roughness;
  }
  out.opacity = el.opacity;
  if (SHAPES.has(el.type) || el.type === "image") out.roundness = el.roundness;
  if (el.type === "text") {
    out.fontFamily = fontNameById(e.fontFamily as number) ?? e.fontFamily;
    out.fontSize = e.fontSize;
    out.textAlign = e.textAlign;
    out.textOutline = outlineOf(e as never);
  }
  out.shadow = describeShadow(shadowOf(el as never)) ?? null;
  if (SHAPES.has(el.type)) {
    const g = gradientOf(el as never);
    out.gradient = g ? (gradientPresetOf(g) ?? g) : null;
  }
  if (SHAPES.has(el.type) && el.fillStyle !== "solid") out.fillPattern = storedPattern(el as never);
  return out;
}

/**
 * Parse the edited JSON and turn the changed fields into one update_elements-style update.
 * Throws a readable message for bad JSON or unknown fields.
 */
export function styleUpdate(id: string, before: Loose, text: string): Loose | null {
  let after: unknown;
  try {
    after = JSON.parse(text);
  } catch (e) {
    throw new Error(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!after || typeof after !== "object" || Array.isArray(after)) throw new Error("The style must be a JSON object like {\"strokeColor\": \"#1e1e1e\"}");
  const unknown = Object.keys(after).filter((k) => !(STYLE_FIELDS as readonly string[]).includes(k));
  if (unknown.length) throw new Error(`Not a style field: ${unknown.join(", ")}. Fields: ${STYLE_FIELDS.join(", ")}`);
  const update: Loose = { id };
  for (const [k, v] of Object.entries(after as Loose)) {
    if (JSON.stringify(v) === JSON.stringify(before[k])) continue;
    // null clears effects; the agent's inputs take null for "none" too.
    update[k] = v;
  }
  return Object.keys(update).length > 1 ? update : null;
}

/** Apply the edited style; returns null on success or an error message. */
export function applyEditedStyle(api: ExcalidrawImperativeAPI, el: El, before: Loose, text: string): string | null {
  try {
    const u = styleUpdate(el.id, before, text);
    if (!u) return null;
    const r = applyUpdates([u], api.getSceneElements() as El[], api.getAppState());
    commitElements(api, r.changed, r.added);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
