// build_diagram with `type: "sequence"`: the spec's nodes are the participants (lifelines in their
// order) and its edges the messages, top to bottom (shared/sequence.ts specToSequence + sequenceLayout).
// Unlike sequence_from_flow (web/src/sequenceOps.ts) it needs no flow: Claude writes the messages
// directly. Heads take the node's colours (the type's palette), messages are solid with a filled head,
// replies dashed with an open one, activation bars show who is busy. Kept as a diagram (its spec on
// the first element), so get_diagram_spec / build_diagram {replace} work as for any other diagram.
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { AppState, BinaryFileData } from "@excalidraw/excalidraw/types";
import type { DiagramSpec } from "../../../shared/diagram";
import { lookOf, withTypography, type TextStyle } from "../../../shared/diagramLook";
import { readable } from "../../../shared/designCheck";
import { resolveColor } from "../../../shared/palettes";
import { SEQ, sequenceLayout, specToSequence } from "../../../shared/sequence";
import { fontIdByName } from "../fontRegistry";
import { boundsOf, measureText, randomId, type El } from "./sceneOps";

type Loose = Record<string, unknown>;

const PLACE_GAP = 120;

export async function buildSequenceDiagram(
  scene: readonly El[],
  st: AppState,
  spec: DiagramSpec,
  store: (spec: DiagramSpec) => DiagramSpec,
  opts: { diagramId?: string } = {},
): Promise<{ added: El[]; files: BinaryFileData[]; result: Loose }> {
  const look = withTypography(lookOf(spec.look), spec.typography);
  const fontFor = (t: TextStyle): number => fontIdByName(t.font) ?? fontIdByName(t.fallback) ?? (st.currentItemFontFamily as number);
  const fonts = { title: fontFor(look.title), subtitle: fontFor(look.diagramSubtitle), head: fontFor(look.nodeLabelBold), msg: fontFor(look.edgeLabel) };
  const ink = st.currentItemStrokeColor;
  const roughness = look.roughness;
  const headSize = look.nodeLabelBold.size;
  const msgSize = look.edgeLabel.size;
  const seq = specToSequence(spec);
  if (seq.participants.length < 2) throw new Error("a sequence diagram needs at least two participants (nodes)");
  const nodeById = new Map(spec.nodes.map((n) => [n.id, n]));
  const L = sequenceLayout(seq, {
    head: (p) => {
      const m = measureText(p.label, headSize, fonts.head);
      return { width: Math.max(110, m.width + 36), height: Math.max(48, m.height + 24) };
    },
    label: (t) => (t ? measureText(t, msgSize, fonts.msg).width : 0),
  });

  const taken = new Set(scene.map((e) => e.id));
  // Automatic edge ids (e1, e2, ...) that are taken just get fresh ones (below); names the caller chose must be free.
  const clash = [...spec.nodes.map((n) => n.id), ...(spec.edges ?? []).map((e) => e.id!).filter((id) => !/^e\d+$/.test(id))].filter((id) => taken.has(id));
  if (clash.length) throw new Error(`ids already used in this drawing: ${clash.join(", ")} (pick other ids)`);

  // Where: given, else right of the existing content, top-aligned.
  const live = scene.filter((e) => !e.isDeleted);
  let origin = { x: 0, y: 0 };
  if (spec.x !== undefined || spec.y !== undefined) origin = { x: spec.x ?? 0, y: spec.y ?? 0 };
  else if (live.length) {
    const b = boundsOf(live);
    origin = { x: b.x + b.width + PLACE_GAP, y: b.y };
  }

  const added: El[] = [];
  const skel = (s: Loose): El => convertToExcalidrawElements([s as never], { regenerateIds: false })[0] as El;
  let titleId: string | null = null;
  if (spec.title) {
    const t = skel({ type: "text", id: randomId(), x: origin.x, y: origin.y, text: spec.title, fontSize: look.title.size, fontFamily: fonts.title, strokeColor: spec.titleColor ?? ((look.titleColor && resolveColor(look.titleColor)) || ink) });
    added.push(t);
    titleId = t.id;
    origin = { x: origin.x, y: origin.y + t.height + (spec.subtitle ? 6 : 24) };
  }
  if (spec.subtitle) {
    const t = skel({ type: "text", id: randomId(), x: origin.x, y: origin.y, text: spec.subtitle, fontSize: look.diagramSubtitle.size, fontFamily: fonts.subtitle, strokeColor: readable(look.muted, st.viewBackgroundColor) });
    added.push(t);
    origin = { x: origin.x, y: origin.y + t.height + 24 };
  }
  const ox = origin.x - SEQ.pad;
  const oy = origin.y;
  const lifeColor = resolveColor("slate-300") ?? "#ced4da";

  // Lifelines first (behind), then heads, activation bars, messages.
  for (const l of L.lifelines) {
    added.push(skel({ type: "line", id: randomId(), x: ox + l.x, y: oy + l.y1, points: [[0, 0], [0, l.y2 - l.y1]], strokeColor: lifeColor, strokeStyle: "dashed", strokeWidth: 1.5, roughness }));
  }
  const heads: El[] = [];
  for (const h of L.heads) {
    const n = nodeById.get(h.id)!;
    const stroke = n.color ?? ink;
    const fill = n.fill ?? "#ffffff";
    const made = convertToExcalidrawElements(
      [
        {
          type: n.shape === "ellipse" ? "ellipse" : "rectangle",
          id: n.id,
          x: ox + h.x,
          y: oy + h.y,
          width: h.width,
          height: h.height,
          strokeColor: stroke,
          backgroundColor: fill,
          fillStyle: "solid",
          strokeWidth: n.emphasis === "primary" ? 2.5 : 1.5,
          roughness,
          roundness: { type: 3 },
          label: { text: n.label ?? n.id, fontSize: n.fontSize ?? headSize, fontFamily: fonts.head as never, strokeColor: readable(stroke, fill) },
          customData: { mydrawSequenceParticipant: true, ...(n.data ?? {}) },
        } as never,
      ],
      { regenerateIds: false },
    ) as El[];
    heads.push(...made);
  }
  added.push(...heads);
  const barFill = resolveColor("slate-100") ?? "#f1f3f5";
  for (const a of L.activations) {
    added.push(skel({ type: "rectangle", id: randomId(), x: ox + a.x, y: oy + a.y, width: a.width, height: a.height, strokeColor: lifeColor, backgroundColor: barFill, fillStyle: "solid", strokeWidth: 1, roughness }));
  }
  const half = SEQ.activationWidth / 2;
  const edges = spec.edges ?? [];
  const arrowIds: string[] = [];
  for (const r of L.rows) {
    const msg = seq.messages[r.index];
    const edge = edges.find((e) => e.id === msg.arrow);
    const color = edge?.color ?? (msg.reply ? (resolveColor("slate-600") ?? ink) : ink);
    const style = {
      strokeColor: color,
      strokeWidth: edge?.weight === "primary" ? 2.5 : 1.5,
      roughness,
      endArrowhead: msg.reply ? "arrow" : "triangle",
      startArrowhead: null,
      strokeStyle: msg.reply ? "dashed" : "solid",
    };
    const id = msg.arrow && !taken.has(msg.arrow) ? msg.arrow : randomId();
    arrowIds.push(id);
    const text = (s: string, x: number, y: number) => skel({ type: "text", id: randomId(), x, y, text: s, fontSize: msgSize, fontFamily: fonts.msg, strokeColor: readable(color, st.viewBackgroundColor), textAlign: "center" });
    if (r.self) {
      const x = ox + r.x1 + half;
      const y = oy + r.y;
      added.push(skel({ type: "arrow", id, x, y, points: [[0, 0], [SEQ.selfWidth, 0], [SEQ.selfWidth, 24], [0, 24]], ...style, customData: { mydrawSequenceStep: msg.step } }));
      if (msg.label) {
        const t = text(msg.label, 0, 0);
        added.push({ ...t, x: x + SEQ.selfWidth + 8, y: y + 4 } as El);
      }
      continue;
    }
    const dir = r.x2 >= r.x1 ? 1 : -1;
    const x1 = ox + r.x1 + dir * half;
    const x2 = ox + r.x2 - dir * half;
    added.push(skel({ type: "arrow", id, x: x1, y: oy + r.y, points: [[0, 0], [x2 - x1, 0]], ...style, customData: { mydrawSequenceStep: msg.step } }));
    if (msg.label) {
      const t = text(msg.label, 0, 0);
      added.push({ ...t, x: (x1 + x2) / 2 - t.width / 2, y: oy + r.labelY - t.height } as El);
    }
  }

  const diagramId = opts.diagramId ?? `dgm-${randomId()}`;
  const stored = store(spec);
  for (let i = 0; i < added.length; i++) {
    added[i] = { ...added[i], customData: { ...(added[i].customData ?? {}), mydrawDiagram: diagramId, ...(i === 0 ? { mydrawDiagramSpec: stored } : {}) } } as El;
  }
  return {
    added,
    files: [],
    result: {
      type: "sequence",
      nodes: spec.nodes.map((n) => n.id),
      edges: arrowIds,
      title: titleId,
      diagram: diagramId,
      bounds: boundsOf(added),
      messages: seq.messages.length,
      ...(seq.warnings.length ? { warnings: seq.warnings } : {}),
    },
  };
}
