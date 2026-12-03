// Master page (plan-upgrades item 21): a title block / logo / legend drawn once and shown on every
// page (frame). Pure (no DOM, no Excalidraw).
//
// A master is a component (shared/components.ts) whose definition carries `master`:
//   {anchor: {corner tl|tr|bl|br, dx, dy}, enabled, fields?: {title?, author?}}
// Only one component is the master at a time. Each frame gets one locked instance (every member has
// customData.mydrawMasterOf = the frame id), placed at the anchor corner of the frame, `dx` / `dy`
// inwards. A frame with customData.mydrawNoMaster gets none. Texts of the master show fields:
// {title} {page} {pages} {date} {file} {version} {author} (renderFields in shared/placeholders.ts);
// the instance's texts always show the definition's text with the fields filled in.
import { byPosition } from "./pageOrder";
import { elementBounds, instanceRef, type CompEl, type ComponentDef } from "./components";
import { renderFields } from "./placeholders";

export const MASTER_OF_KEY = "mydrawMasterOf";
export const NO_MASTER_KEY = "mydrawNoMaster";
export const CORNERS = ["tl", "tr", "bl", "br"] as const;
export type Corner = (typeof CORNERS)[number];
export const MASTER_FIELDS = ["title", "page", "pages", "date", "file", "version", "author"] as const;
export type MasterField = (typeof MASTER_FIELDS)[number];

export interface MasterAnchor {
  corner: Corner;
  /** Inwards from the corner's vertical edge (px). */
  dx: number;
  /** Inwards from the corner's horizontal edge (px). */
  dy: number;
}

export interface MasterFields {
  title?: string;
  author?: string;
}

export interface MasterSpec {
  anchor: MasterAnchor;
  enabled: boolean;
  fields?: MasterFields;
}

export const DEFAULT_ANCHOR: MasterAnchor = { corner: "br", dx: 20, dy: 20 };

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clampOffset = (v: unknown) => Math.max(-5000, Math.min(5000, Math.round(num(v) * 10) / 10));

export function normalizeAnchor(raw: unknown): MasterAnchor {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const corner = CORNERS.find((c) => c === r.corner) ?? DEFAULT_ANCHOR.corner;
  return { corner, dx: r.dx === undefined ? DEFAULT_ANCHOR.dx : clampOffset(r.dx), dy: r.dy === undefined ? DEFAULT_ANCHOR.dy : clampOffset(r.dy) };
}

function normalizeFields(raw: unknown): MasterFields | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: MasterFields = {};
  for (const k of ["title", "author"] as const) if (typeof r[k] === "string" && (r[k] as string).trim()) out[k] = (r[k] as string).trim().slice(0, 200);
  return Object.keys(out).length ? out : undefined;
}

/** Untrusted `master` value of a component definition -> spec (null = not a master). */
export function normalizeMaster(raw: unknown): MasterSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const fields = normalizeFields(r.fields);
  return { anchor: normalizeAnchor(r.anchor), enabled: r.enabled !== false, ...(fields ? { fields } : {}) };
}

/** The component flagged master (enabled or not). */
export const masterDef = (defs: readonly ComponentDef[]): ComponentDef | null => defs.find((d) => d.master) ?? null;

/** The master in use: flagged and enabled. */
export const activeMaster = (defs: readonly ComponentDef[]): ComponentDef | null => defs.find((d) => d.master?.enabled) ?? null;

/** `id` becomes the master with `spec` (null = no master at all); every other component loses the flag. */
export function withMaster(defs: readonly ComponentDef[], id: string | null, spec: MasterSpec | null): ComponentDef[] {
  return defs.map((d) => {
    if (d.id === id && spec) return { ...d, master: spec };
    if (!d.master) return d;
    const { master: _drop, ...rest } = d;
    return rest;
  });
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Top-left for a box of `size` at `anchor` inside `frame`. */
export function anchorPosition(frame: Box, size: { width: number; height: number }, anchor: MasterAnchor): { x: number; y: number } {
  const left = anchor.corner === "tl" || anchor.corner === "bl";
  const top = anchor.corner === "tl" || anchor.corner === "tr";
  return {
    x: left ? frame.x + anchor.dx : frame.x + frame.width - size.width - anchor.dx,
    y: top ? frame.y + anchor.dy : frame.y + frame.height - size.height - anchor.dy,
  };
}

/** The anchor that puts `box` where it is inside `frame` (nearest corner). */
export function anchorFrom(frame: Box, box: Box): MasterAnchor {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const left = cx < frame.x + frame.width / 2;
  const top = cy < frame.y + frame.height / 2;
  const corner: Corner = top ? (left ? "tl" : "tr") : left ? "bl" : "br";
  const dx = left ? box.x - frame.x : frame.x + frame.width - (box.x + box.width);
  const dy = top ? box.y - frame.y : frame.y + frame.height - (box.y + box.height);
  return { corner, dx: clampOffset(dx), dy: clampOffset(dy) };
}

/** YYYY-MM-DD in local time. */
export function formatDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A file name without folders and extension ("net.excalidraw" -> "net"). */
export function fileStem(file: string | null | undefined): string {
  if (!file) return "";
  const base = file.split(/[\\/]/).pop() ?? file;
  return base.replace(/\.(excalidraw(\.json)?|json|drawio)$/i, "");
}

export interface DrawingInfo {
  /** The drawing's file name ("net.excalidraw"), or its tab title when it has no file yet. */
  file: string;
  /** Name of the latest named version ("" when none). */
  version: string;
  date: string;
}

export type FieldValues = Record<MasterField, string>;

/** Field values for page `page` of `pages`. */
export function fieldValues(spec: MasterSpec | null | undefined, info: DrawingInfo, page: number, pages: number): FieldValues {
  const base = info.file.split(/[\\/]/).pop() ?? info.file;
  return {
    title: spec?.fields?.title || fileStem(info.file) || "Untitled",
    page: String(page),
    pages: String(pages),
    date: info.date,
    file: base,
    version: info.version,
    author: spec?.fields?.author ?? "",
  };
}

interface FrameLike {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  customData?: Record<string, unknown> | null;
  name?: string | null;
}

const isFrame = (e: { type: string }) => e.type === "frame" || e.type === "magicframe";

/** Every live frame in page order (all count for {pages}, also the opted-out ones). */
export function pageFrames<F extends FrameLike>(elements: readonly F[]): F[] {
  return elements.filter((e) => !e.isDeleted && isFrame(e)).sort(byPosition);
}

export const optedOut = (frame: FrameLike) => !!frame.customData?.[NO_MASTER_KEY];
export const masterOf = (el: { customData?: Record<string, unknown> | null } | null | undefined): string | null =>
  typeof el?.customData?.[MASTER_OF_KEY] === "string" ? (el.customData[MASTER_OF_KEY] as string) : null;

/** What a definition text member shows on a page. */
export function masterText(defText: string, values: FieldValues): string {
  return renderFields(defText, values);
}

/** The text of a definition element (as typed). */
export function defTextOf(d: CompEl): string {
  return typeof d.originalText === "string" ? d.originalText : typeof d.text === "string" ? d.text : "";
}

/**
 * The block's box: its shapes (texts left out: a field's text changes width per page), else
 * everything. Anchors place this box.
 */
export function blockBounds(def: ComponentDef): { x: number; y: number; width: number; height: number } {
  const shapes = def.elements.filter((e) => e.type !== "text");
  return elementBounds(shapes.length ? shapes : def.elements);
}

export interface MasterPlanEl extends CompEl {
  frameId?: string | null;
  locked?: boolean;
}

export interface MasterPlan {
  /** Frames that need a new instance (top-left + field values). */
  add: Array<{ frameId: string; at: { x: number; y: number }; values: FieldValues }>;
  /** Member ids to delete (frame gone or opted out, no master, an old copy, a duplicate). */
  remove: string[];
  /** Instances to move: members, offset. */
  move: Array<{ ids: string[]; dx: number; dy: number }>;
  /** Text members whose text should change. */
  texts: Array<{ id: string; text: string }>;
  /** Members to fix: lock, frame membership. */
  fix: Array<{ id: string; locked?: boolean; frameId?: string }>;
}

/**
 * What it takes to bring the scene in step with the master: one instance per frame at its anchor,
 * fields filled in. `editing`: a frame whose instance is being edited (left alone). Pure.
 */
export function planMaster(elements: readonly MasterPlanEl[], def: ComponentDef | null, info: DrawingInfo, editing?: string | null): MasterPlan {
  const plan: MasterPlan = { add: [], remove: [], move: [], texts: [], fix: [] };
  const live = elements.filter((e) => !e.isDeleted);
  const members = live.filter((e) => masterOf(e));
  const spec = def?.master?.enabled ? def.master : null;
  if (!def || !spec) {
    plan.remove.push(...members.map((m) => m.id));
    return plan;
  }
  const frames = pageFrames(live as unknown as FrameLike[]);
  const pages = frames.length;
  const size = blockBounds(def);
  const byKey = new Map(def.elements.map((d) => [d.id, d]));
  const byFrame = new Map<string, MasterPlanEl[]>();
  for (const m of members) {
    const f = masterOf(m)!;
    const ref = instanceRef(m);
    // A copy of another component, an older copy, or a member the definition no longer has.
    if (!ref || ref.component !== def.id || !byKey.has(ref.key)) {
      if (f !== editing) plan.remove.push(m.id);
      continue;
    }
    byFrame.set(f, [...(byFrame.get(f) ?? []), m]);
  }
  frames.forEach((frame, i) => {
    const mine = byFrame.get(frame.id) ?? [];
    byFrame.delete(frame.id);
    if (frame.id === editing) return;
    if (optedOut(frame)) {
      plan.remove.push(...mine.map((m) => m.id));
      return;
    }
    const values = fieldValues(spec, info, i + 1, pages);
    const at = anchorPosition(frame, size, spec.anchor);
    // One instance: the instance group of the first member; members of another group are duplicates.
    const group = (m: MasterPlanEl) => {
      const d = byKey.get(instanceRef(m)!.key)!;
      return m.groupIds[d.groupIds.length] ?? "";
    };
    const g = mine.length ? group(mine[0]) : null;
    const inst = mine.filter((m) => group(m) === g);
    plan.remove.push(...mine.filter((m) => group(m) !== g).map((m) => m.id));
    const keys = new Set(inst.map((m) => instanceRef(m)!.key));
    if (!inst.length || keys.size !== def.elements.length || inst.some((m) => instanceRef(m)!.version !== def.version)) {
      // Missing, incomplete or made from an older definition: replace it.
      plan.remove.push(...inst.map((m) => m.id));
      plan.add.push({ frameId: frame.id, at, values });
      return;
    }
    // Where the definition's (0, 0) is now, read from a non-text member (texts change width).
    const ref = inst.find((m) => m.type !== "text") ?? inst[0];
    const d = byKey.get(instanceRef(ref)!.key)!;
    const ox = ref.x - (d.x - size.x);
    const oy = ref.y - (d.y - size.y);
    const dx = at.x - ox;
    const dy = at.y - oy;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) plan.move.push({ ids: inst.map((m) => m.id), dx, dy });
    for (const m of inst) {
      if (m.locked !== true || m.frameId !== frame.id) plan.fix.push({ id: m.id, ...(m.locked !== true ? { locked: true } : {}), ...(m.frameId !== frame.id ? { frameId: frame.id } : {}) });
      if (m.type !== "text") continue;
      const want = masterText(defTextOf(byKey.get(instanceRef(m)!.key)!), values);
      const has = typeof m.originalText === "string" ? m.originalText : typeof m.text === "string" ? m.text : "";
      if (has !== want) plan.texts.push({ id: m.id, text: want });
    }
  });
  // Instances whose frame is gone.
  for (const [f, rest] of byFrame) if (f !== editing) plan.remove.push(...rest.map((m) => m.id));
  return plan;
}

export const planIsEmpty = (p: MasterPlan) => !p.add.length && !p.remove.length && !p.move.length && !p.texts.length && !p.fix.length;

// ---------- starter title blocks ----------

export const MASTER_TEMPLATES = ["simple", "engineering", "network"] as const;
export type MasterTemplate = (typeof MASTER_TEMPLATES)[number];
export const TEMPLATE_NAMES: Record<MasterTemplate, string> = { simple: "Title block", engineering: "Engineering title block", network: "Network title block" };

/** Excalidraw element skeletons (for convertToExcalidrawElements), top-left at (0, 0). */
export function templateSkeletons(t: MasterTemplate): Record<string, unknown>[] {
  const font = 6; // Nunito, like Clean drawings
  const ink = "#1e1e1e";
  const muted = "#495057";
  const rect = (x: number, y: number, width: number, height: number, extra: Record<string, unknown> = {}) => ({
    type: "rectangle",
    x,
    y,
    width,
    height,
    strokeColor: ink,
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    roughness: 0,
    roundness: null,
    ...extra,
  });
  const text = (x: number, y: number, s: string, fontSize: number, extra: Record<string, unknown> = {}) => ({ type: "text", x, y, text: s, fontSize, fontFamily: font, strokeColor: ink, roughness: 0, ...extra });
  const small = (x: number, y: number, s: string) => text(x, y, s, 10, { strokeColor: muted });
  if (t === "simple") {
    return [rect(0, 0, 340, 64, { backgroundColor: "#ffffff" }), text(12, 8, "{title}", 20), text(12, 40, "{date}  ·  Page {page} of {pages}", 13, { strokeColor: muted })];
  }
  if (t === "engineering") {
    const w = 480;
    return [
      rect(0, 0, w, 132, { backgroundColor: "#ffffff", strokeWidth: 2 }),
      rect(0, 0, w, 52),
      small(8, 4, "TITLE"),
      text(8, 20, "{title}", 20),
      rect(0, 52, 120, 44),
      small(8, 56, "DRAWN BY"),
      text(8, 72, "{author}", 14),
      rect(120, 52, 120, 44),
      small(128, 56, "DATE"),
      text(128, 72, "{date}", 14),
      rect(240, 52, 120, 44),
      small(248, 56, "REVISION"),
      text(248, 72, "{version}", 14),
      rect(360, 52, 120, 44),
      small(368, 56, "SHEET"),
      text(368, 72, "{page} of {pages}", 14),
      rect(0, 96, w, 36),
      small(8, 100, "FILE"),
      text(8, 112, "{file}", 13),
    ];
  }
  // network
  return [
    rect(0, 0, 400, 96, { backgroundColor: "#ffffff", strokeColor: "#1971c2", strokeWidth: 2, roundness: { type: 3 } }),
    rect(0, 0, 400, 34, { backgroundColor: "#1971c2", strokeColor: "#1971c2", strokeWidth: 2 }),
    text(12, 6, "{title}", 18, { strokeColor: "#ffffff" }),
    text(12, 44, "Owner: {author}", 13, { strokeColor: muted }),
    text(12, 68, "Updated: {date}", 13, { strokeColor: muted }),
    text(230, 44, "Version: {version}", 13, { strokeColor: muted }),
    text(230, 68, "Page {page} / {pages}", 13, { strokeColor: muted }),
  ];
}
