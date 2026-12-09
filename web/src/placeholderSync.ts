// Label placeholders (rules in shared/placeholders.ts), kept in step from App's
// onChange: a text whose text holds `%key%` (typed, or set by the agent) keeps it as its template and
// shows the owner's values; a property change re-renders; plain text typed over it drops the template.
// The owner: a bound label's container (icon node captions too), else the main element of the text's
// group, else the text itself. Changes are written with AFTER_COMMIT (web/src/afterCommit.ts), so they ride along with the step that caused them.
// While a templated text is being edited, the editor shows the template (`showTemplateWhileEditing`).
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { placeholderAction, RENDERED_KEY, TEMPLATE_KEY, valueOf } from "../../shared/placeholders";
import { commitElements } from "./uiActions";
import { relabel, remeasureText, type El, type ElMap } from "./agent/sceneOps";
import { AFTER_COMMIT } from "./afterCommit";

type TextEl = El & { text: string; originalText?: string; containerId?: string | null };
type Loose = Record<string, unknown>;

/** The element whose properties a text shows. */
export function ownerOf(t: TextEl, map: ElMap): El {
  if (t.containerId && map.get(t.containerId)) return map.get(t.containerId)!;
  const g = t.groupIds[0];
  if (g) {
    const members = [...map.values()].filter((e) => e.groupIds[0] === g && e.id !== t.id && !e.isDeleted);
    const node = members.find((e) => e.customData?.mydrawNode === "icon") ?? members.find((e) => Object.keys(e.customData ?? {}).some((k) => !k.startsWith("mydraw")));
    if (node) return node;
  }
  return t;
}

const templateOf = (e: El) => (typeof e.customData?.[TEMPLATE_KEY] === "string" ? (e.customData[TEMPLATE_KEY] as string) : undefined);
const renderedOf = (e: El) => (typeof e.customData?.[RENDERED_KEY] === "string" ? (e.customData[RENDERED_KEY] as string) : undefined);

function withTemplate(e: El, template: string | null, rendered?: string): El {
  const data: Loose = { ...(e.customData ?? {}) };
  if (template === null) {
    delete data[TEMPLATE_KEY];
    delete data[RENDERED_KEY];
  } else {
    data[TEMPLATE_KEY] = template;
    data[RENDERED_KEY] = rendered;
  }
  // newElementWith ignores customData: undefined, so always pass an object.
  return newElementWith(e as ExcalidrawElement, { customData: data } as never) as El;
}

/** Changed elements (by id) that bring every templated text up to date. Pure apart from measuring. */
export function placeholderChanges(elements: readonly El[], st: AppState): El[] {
  const map: ElMap = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const out = new Map<string, El>();
  const editing = st.editingTextElement?.id;
  for (const e of map.values()) {
    if (e.type !== "text" || e.id === editing) continue;
    if (e.customData?.mydrawMasterOf) continue; // master page texts: masterSync fills their fields
    const t = e as TextEl;
    const text = t.originalText ?? t.text;
    const template = templateOf(t);
    if (!template && !text.includes("%")) continue;
    const owner = ownerOf(t, map);
    const a = placeholderAction({ text, template, rendered: renderedOf(t) }, owner.customData as Loose | undefined);
    if (!a) continue;
    if (a.kind === "drop") {
      out.set(t.id, withTemplate(out.get(t.id) ?? t, null));
      continue;
    }
    const container = t.containerId ? map.get(t.containerId) : undefined;
    if (container) {
      const r = relabel(out.get(container.id) ?? container, a.text, map, st);
      for (const c of r.changed) out.set(c.id, c.id === t.id ? withTemplate(c, a.template, a.text) : c);
    } else {
      const shown = a.text === text ? t : remeasureText(t, { text: a.text, originalText: a.text });
      out.set(t.id, withTemplate(shown, a.template, a.text));
    }
  }
  return [...out.values()];
}

/** Called from App's onChange. Returns true when it changed something. */
export function syncPlaceholders(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], st: AppState): boolean {
  if (st.cursorButton === "down" || st.newElement) return false;
  let any = false;
  for (const e of elements) {
    if (e.type === "text" && !e.isDeleted && ((e as TextEl).originalText ?? (e as TextEl).text).includes("%")) any = true;
    else if (e.customData?.[TEMPLATE_KEY] !== undefined) any = true;
    if (any) break;
  }
  if (!any) return false;
  const changes = placeholderChanges(elements as readonly El[], st);
  if (!changes.length) return false;
  queueMicrotask(() => {
    const byId = new Map(changes.map((c) => [c.id, c]));
    api.updateScene({
      elements: (api.getSceneElementsIncludingDeleted() as El[]).map((e) => byId.get(e.id) ?? e) as ExcalidrawElement[],
      captureUpdate: AFTER_COMMIT,
    });
  });
  return true;
}

/** Per tab: the templated text whose editor was swapped last (so it happens once per edit). */
const swapped = new Map<string, string>();

/**
 * While a templated text is edited, put its template into Excalidraw's editor (it opens with the
 * rendered text). Called from App's onChange with the tab id.
 */
export function showTemplateWhileEditing(tabId: string, elements: readonly ExcalidrawElement[], st: AppState) {
  const id = st.editingTextElement?.id;
  if (!id) {
    swapped.delete(tabId);
    return;
  }
  if (swapped.get(tabId) === id) return;
  const el = elements.find((e) => e.id === id) as El | undefined;
  const template = el && templateOf(el);
  if (!template) return;
  swapped.set(tabId, id);
  let tries = 0;
  const attempt = () => {
    const ta = document.querySelector<HTMLTextAreaElement>(`[data-md-tab="${CSS.escape(tabId)}"] textarea.excalidraw-wysiwyg`);
    if (!ta) {
      if (tries++ < 30) requestAnimationFrame(attempt);
      return;
    }
    if (ta.value === template) return;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(ta, template);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.select();
  };
  requestAnimationFrame(attempt);
}

/**
 * Palette "Show IP under label": add `%key%` on a new line of each label (the selected shapes and icon
 * nodes, else every one that has the property). One undo step; the sync renders it.
 */
export function addPlaceholderToLabels(api: ExcalidrawImperativeAPI, key: string): { changed: number } {
  const els = api.getSceneElements() as El[];
  const map: ElMap = new Map(els.map((e) => [e.id, e]));
  const st = api.getAppState();
  const sel = st.selectedElementIds;
  const isOwner = (e: El) => (e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond") && !e.customData?.mydrawZone && !e.customData?.mydrawLegend;
  const selected = els.filter((e) => sel[e.id] && isOwner(e));
  const targets = selected.length ? selected : els.filter((e) => isOwner(e) && valueOf(e.customData as Loose | undefined, key) !== null);
  const token = `%${key}%`;
  const changed: El[] = [];
  const added: El[] = [];
  for (const c of targets) {
    const label = [...map.values()].find((e) => e.type === "text" && (e as TextEl).containerId === c.id) as TextEl | undefined;
    const now = label ? (templateOf(label) ?? label.originalText ?? label.text) : "";
    if (now.includes(token)) continue;
    const r = relabel(c, now ? `${now}\n${token}` : token, map, st);
    changed.push(...r.changed);
    added.push(...r.added);
  }
  if (changed.length || added.length) commitElements(api, changed as never, added as never);
  return { changed: targets.length };
}
