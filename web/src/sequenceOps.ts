// Sequence view from a flow (plan-upgrades item 30): draw a flow as a sequence diagram in a frame
// beside the drawing (rules and layout in shared/sequence.ts). Heads reuse the participant's look (an
// icon node's image, a shape's colours), lifelines are dashed lines, messages labelled arrows,
// sub-flows dashed boxes. The frame carries `customData.mydrawSequenceOf = flowId` and is drawn again
// when that flow changes (App's FLOWS_EVENT listener) or when the command runs again.
import { convertToExcalidrawElements, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { Flow } from "../../shared/flows";
import { flowToSequence, SEQ, SEQUENCE_OF_KEY, sequenceLayout, type Participant, type Sequence } from "../../shared/sequence";
import { traceGraphOf } from "../../shared/trace";
import type { SceneEl } from "../../shared/sceneGraph";
import { getFlows } from "./drawingMeta";
import { iconImageOf, isIconNode, isZone, measureText, randomId, type El, type ElMap } from "./agent/sceneOps";

type Loose = Record<string, unknown>;
type Commit = (api: ExcalidrawImperativeAPI, changed: readonly El[], added?: readonly El[], beforeId?: string) => void;

const INK = "#1e1e1e";
const MUTED = "#868e96";
const FONT_SIZE = 16;
const LABEL_SIZE = 14;
const ICON = 40;
/** Signature of what a frame shows, so an unchanged flow is not drawn again. */
const SIG_KEY = "mydrawSequenceSig";

export const sequenceOf = (e: El | undefined): string | null => (e && !e.isDeleted && e.type === "frame" && typeof e.customData?.[SEQUENCE_OF_KEY] === "string" ? (e.customData[SEQUENCE_OF_KEY] as string) : null);

/** The sequence frame of a flow, if there is one. */
export function sequenceFrame(scene: readonly El[], flowId: string): El | undefined {
  return scene.find((e) => sequenceOf(e) === flowId);
}

const sceneEls = (scene: readonly El[]): SceneEl[] => scene.filter((e) => !e.isDeleted && !e.customData?.[SEQUENCE_OF_KEY]) as unknown as SceneEl[];

function skeleton(s: Loose): El {
  return convertToExcalidrawElements([s as never], { regenerateIds: false })[0] as El;
}

/** Head look of a participant from its element in the drawing. */
function headOf(p: Participant, map: ElMap, font: number): { width: number; height: number; image?: El; el?: El } {
  const el = map.get(p.id);
  const m = measureText(p.label, FONT_SIZE, font);
  if (el && isIconNode(el)) {
    const img = iconImageOf(el, map);
    if (img && (img as El & { fileId?: string }).fileId) return { width: Math.max(ICON + 8, m.width + 16), height: ICON + 6 + m.height + 4, image: img, el };
  }
  return { width: Math.max(100, m.width + 32), height: Math.max(44, m.height + 20), el };
}

/** Elements of a sequence frame for `flowId` at (x, y) (frame first). */
export function sequenceElements(scene: readonly El[], flows: readonly Flow[], flowId: string, at: { x: number; y: number }, font: number, frameId = randomId()): { frame: El; children: El[]; seq: Sequence; sig: string } {
  const live = sceneEls(scene);
  const map: ElMap = new Map(scene.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const seq = flowToSequence(flows, flowId, traceGraphOf(live));
  const heads = new Map(seq.participants.map((p) => [p.id, headOf(p, map, font)]));
  const L = sequenceLayout(seq, { head: (p) => heads.get(p.id)!, label: (t) => (t ? measureText(t, LABEL_SIZE, font).width : 0) });
  const ox = at.x;
  const oy = at.y;
  const data = (extra: Loose = {}) => ({ [SEQUENCE_OF_KEY]: flowId, ...extra });
  const kids: El[] = [];
  const push = (e: El) => kids.push({ ...e, frameId, customData: { ...(e.customData ?? {}), ...data() } } as El);
  const text = (s: string, x: number, y: number, o: Loose = {}) =>
    skeleton({ type: "text", id: randomId(), x, y, text: s, fontSize: LABEL_SIZE, fontFamily: font, strokeColor: INK, ...o });

  // Sub-flow boxes (behind everything).
  for (const g of L.groups) {
    push(skeleton({ type: "rectangle", id: randomId(), x: ox + g.x, y: oy + g.y, width: g.width, height: g.height, strokeColor: MUTED, backgroundColor: "transparent", strokeStyle: "dashed", strokeWidth: 1, roughness: 0, roundness: { type: 3 } }));
    push(text(`↳ ${g.name}`, ox + g.x + 8, oy + g.y + 6, { strokeColor: MUTED }));
  }
  // Lifelines.
  for (const l of L.lifelines) {
    push(skeleton({ type: "line", id: randomId(), x: ox + l.x, y: oy + l.y1, points: [[0, 0], [0, l.y2 - l.y1]], strokeColor: MUTED, strokeStyle: "dashed", strokeWidth: 1, roughness: 0 }));
  }
  // Heads.
  for (const h of L.heads) {
    const head = heads.get(h.id)!;
    const p = seq.participants.find((x) => x.id === h.id)!;
    const x = ox + h.x;
    const y = oy + h.y;
    const g = randomId();
    if (head.image) {
      const img = head.image as El & { fileId: string; width: number; height: number };
      const k = ICON / Math.max(img.width, img.height);
      const w = img.width * k;
      const ih = img.height * k;
      push({ ...skeleton({ type: "image", id: randomId(), x: x + (h.width - w) / 2, y, width: w, height: ih, fileId: img.fileId }), groupIds: [g] } as El);
      const t = text(p.label, x, y + ICON + 6, { fontSize: FONT_SIZE, textAlign: "center" });
      push({ ...t, x: x + (h.width - t.width) / 2, groupIds: [g] } as El);
    } else {
      const src = head.el;
      const zone = src && isZone(src);
      const [box, label] = convertToExcalidrawElements(
        [
          {
            type: "rectangle",
            id: randomId(),
            x,
            y,
            width: h.width,
            height: h.height,
            strokeColor: src && !zone ? src.strokeColor : INK,
            backgroundColor: src && !zone && src.backgroundColor !== "transparent" ? src.backgroundColor : "#ffffff",
            fillStyle: "solid",
            strokeWidth: 1.5,
            strokeStyle: zone ? "dashed" : "solid",
            roughness: 0,
            roundness: { type: 3 },
            label: { text: p.label, fontSize: FONT_SIZE, fontFamily: font as never },
          } as never,
        ],
        { regenerateIds: false },
      ) as El[];
      push(box);
      if (label) push(label);
    }
  }
  // Activation bars (above the lifelines).
  for (const a of L.activations) {
    push(skeleton({ type: "rectangle", id: randomId(), x: ox + a.x, y: oy + a.y, width: a.width, height: a.height, strokeColor: MUTED, backgroundColor: "#ffffff", fillStyle: "solid", strokeWidth: 1, roughness: 0 }));
  }
  // Messages.
  const half = SEQ.activationWidth / 2;
  for (const r of L.rows) {
    const msg = seq.messages[r.index];
    if (r.note) {
      const t = text(msg.label || "…", 0, 0, { textAlign: "center" });
      const w = Math.max(t.width + 24, Math.abs(r.x2 - r.x1) + 40);
      const cx = ox + (r.x1 + r.x2) / 2;
      push(skeleton({ type: "rectangle", id: randomId(), x: cx - w / 2, y: oy + r.y - t.height - 8, width: w, height: t.height + 12, strokeColor: "#e8b500", backgroundColor: "#fff9db", fillStyle: "solid", strokeWidth: 1, roughness: 0 }));
      push({ ...t, x: cx - t.width / 2, y: oy + r.y - t.height - 2 } as El);
      continue;
    }
    const style = { strokeColor: INK, strokeWidth: 1.5, roughness: 0, endArrowhead: msg.reply ? "arrow" : "triangle", startArrowhead: null, strokeStyle: msg.reply ? "dashed" : "solid" };
    if (r.self) {
      const x = ox + r.x1 + half;
      const y = oy + r.y;
      push(skeleton({ type: "arrow", id: randomId(), x, y, points: [[0, 0], [SEQ.selfWidth, 0], [SEQ.selfWidth, 24], [0, 24]], ...style, customData: data({ mydrawSequenceStep: msg.step }) }));
      if (msg.label) push(text(msg.label, x + SEQ.selfWidth + 8, y + 4));
      continue;
    }
    const dir = r.x2 >= r.x1 ? 1 : -1;
    const x1 = ox + r.x1 + dir * half;
    const x2 = ox + r.x2 - dir * half;
    push(skeleton({ type: "arrow", id: randomId(), x: x1, y: oy + r.y, points: [[0, 0], [x2 - x1, 0]], ...style, customData: data({ mydrawSequenceStep: msg.step }) }));
    if (msg.label) {
      const t = text(msg.label, 0, 0, { textAlign: "center" });
      push({ ...t, x: (x1 + x2) / 2 - t.width / 2, y: oy + r.labelY - t.height } as El);
    }
  }
  const sig = JSON.stringify([seq.participants, seq.messages, seq.groups]);
  const frame = {
    ...skeleton({ type: "frame", id: frameId, x: ox, y: oy, width: L.width, height: L.height, name: `Sequence: ${seq.name}`, children: [] }),
    customData: data({ [SIG_KEY]: sig }),
  } as El;
  return { frame, children: kids, seq, sig };
}

/**
 * Draw (or draw again) the sequence frame of a flow. A new frame goes right of the drawing, top
 * aligned; an existing one keeps its place. One undo step. Returns null when nothing changed.
 */
export function showSequence(api: ExcalidrawImperativeAPI, flowId: string, commit: Commit, opts: { x?: number; y?: number; force?: boolean } = {}) {
  const scene = api.getSceneElements();
  const flows = getFlows(api);
  const flow = flows.find((f) => f.id === flowId || f.name === flowId);
  if (!flow) throw new Error(`no flow "${flowId}" (list_flows shows them)`);
  const old = sequenceFrame(scene, flow.id);
  let at: { x: number; y: number };
  if (typeof opts.x === "number" && typeof opts.y === "number") at = { x: opts.x, y: opts.y };
  else if (old) at = { x: old.x, y: old.y };
  else {
    const rest = scene.filter((e) => !e.isDeleted);
    const right = rest.length ? Math.max(...rest.map((e) => e.x + e.width)) : 0;
    const top = rest.length ? Math.min(...rest.map((e) => e.y)) : 0;
    at = { x: Math.round(right + 160), y: Math.round(top) };
  }
  const font = api.getAppState().currentItemFontFamily as number;
  const made = sequenceElements(scene, flows, flow.id, at, font, old?.id);
  if (old && !opts.force && old.customData?.[SIG_KEY] === made.sig && Math.abs(old.x - at.x) < 0.5 && Math.abs(old.y - at.y) < 0.5) return null;
  const gone = old ? scene.filter((e) => e.frameId === old.id && e.customData?.[SEQUENCE_OF_KEY] === flow.id) : [];
  const changed: El[] = gone.map((e) => newElementWith(e, { isDeleted: true } as never) as El);
  if (old) changed.push(newElementWith(old, { x: made.frame.x, y: made.frame.y, width: made.frame.width, height: made.frame.height, name: (made.frame as El & { name: string }).name, customData: made.frame.customData } as never) as El);
  // Excalidraw draws a frame's children after the frame: children first in the array, then the frame.
  commit(api, changed, old ? made.children : [...made.children, made.frame], old?.id);
  return {
    frame: made.frame.id,
    flow: flow.id,
    participants: made.seq.participants.map((p) => ({ id: p.id, label: p.label })),
    messages: made.seq.messages.map((m) => ({ from: m.from, to: m.to, label: m.label, ...(m.reply ? { reply: true } : {}), ...(m.depth ? { subflow: m.flowId } : {}) })),
    ...(made.seq.warnings.length ? { warnings: made.seq.warnings } : {}),
    bounds: { x: made.frame.x, y: made.frame.y, width: made.frame.width, height: made.frame.height },
  };
}

/** After flows changed: draw again every sequence frame whose flow changed (deleted flows leave theirs). */
export function refreshSequences(api: ExcalidrawImperativeAPI, commit: Commit): number {
  const ids = [...new Set(api.getSceneElements().map(sequenceOf).filter((x): x is string => !!x))];
  const flows = new Set(getFlows(api).map((f) => f.id));
  let n = 0;
  for (const id of ids) {
    if (!flows.has(id)) continue;
    try {
      if (showSequence(api, id, commit)) n++;
    } catch {
      // A flow that can't be drawn (no steps) keeps its old frame.
    }
  }
  return n;
}
