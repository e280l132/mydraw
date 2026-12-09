// Sequence view from a flow (after Ilograph's sequence perspectives): a flow
// (item 29, shared/flows.ts) read as a UML-style sequence diagram. One lifeline per participant node
// (in order of first appearance), one message per step between its two nodes (direction from the
// step's arrow), the step's caption as the message label, sub-flows as nested boxes around their
// messages. Pure: `flowToSequence` reads the flow against the drawing's graph, `sequenceLayout`
// places everything; web/src/sequenceOps.ts draws it in a frame. Tested in tests/sequence.test.ts.
import { flowSequence, type Flow } from "./flows";
import type { TraceGraph } from "./trace";

export const SEQUENCE_OF_KEY = "mydrawSequenceOf";

export interface Participant {
  id: string;
  label: string;
  isZone: boolean;
}

export interface Message {
  /** Participant ids; equal = a message to itself. Null both = a note across every lifeline. */
  from: string | null;
  to: string | null;
  label: string;
  /** The arrow of the drawing this message stands for, when there is one. */
  arrow?: string;
  /** Which flow (and step) it comes from; depth > 0 = inside a sub-flow. */
  flowId: string;
  step: number;
  depth: number;
  /** Drawn dashed with an open head: the answer to an earlier message (to -> from of the previous one). */
  reply?: boolean;
  /** A note under the message's arrow, held by a curly brace (what a request carries: fields, tokens). */
  note?: string;
}

export interface SequenceGroup {
  flowId: string;
  name: string;
  depth: number;
  /** Message rows covered, first..last inclusive. */
  first: number;
  last: number;
}

export interface Activation {
  participant: string;
  first: number;
  last: number;
}

export interface Sequence {
  name: string;
  participants: Participant[];
  messages: Message[];
  groups: SequenceGroup[];
  activations: Activation[];
  /** Steps that named nothing in the drawing (made notes). */
  warnings: string[];
}

/** The two participants of a step: from its arrow, else two of its nodes (an arrow between them first). */
function endsOf(ids: readonly string[], graph: TraceGraph): { from: string; to: string; arrow?: string; label?: string } | null {
  const arrows = new Map(graph.arrows.map((a) => [a.id, a]));
  const given = ids.map((id) => arrows.get(id)).find((a) => !!a);
  if (given) return { from: given.from, to: given.to, arrow: given.id, label: given.label };
  const nodes = ids.filter((id) => graph.nodes.has(id));
  if (nodes.length < 2) return null;
  const set = new Set(nodes);
  const between = graph.arrows.find((a) => set.has(a.from) && set.has(a.to) && a.from !== a.to);
  if (between) return { from: between.from, to: between.to, arrow: between.id, label: between.label };
  return { from: nodes[0], to: nodes[1] };
}

/**
 * A flow as a sequence: every step (sub-flows inline, right after the step that opens them) becomes
 * one message. A step naming one node is a message to it from the last participant that acted (a
 * message to itself when it is the first); a step naming no node is a note.
 */
export function flowToSequence(flows: readonly Flow[], flowId: string, graph: TraceGraph): Sequence {
  const flow = flows.find((f) => f.id === flowId);
  if (!flow) throw new Error(`no flow "${flowId}"`);
  const participants: Participant[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const n = graph.nodes.get(id);
    participants.push({ id, label: n?.label || id, isZone: !!n?.isZone });
  };
  const messages: Message[] = [];
  const warnings: string[] = [];
  const groups: SequenceGroup[] = [];
  const open: SequenceGroup[] = [];
  let last: string | null = null;
  const items = flowSequence(flows, flowId);
  for (const it of items) {
    // Sub-flow boxes: close the ones deeper than or equal to this item's depth, open a new one on entry.
    while (open.length && open[open.length - 1].depth > it.depth) open.pop();
    if (it.depth > 0 && (!open.length || open[open.length - 1].depth < it.depth || open[open.length - 1].flowId !== it.flowId)) {
      if (open.length && open[open.length - 1].depth === it.depth) open.pop();
      const g: SequenceGroup = { flowId: it.flowId, name: flows.find((f) => f.id === it.flowId)?.name ?? it.flowId, depth: it.depth, first: messages.length, last: messages.length };
      groups.push(g);
      open.push(g);
    }
    const ends = endsOf(it.step.ids, graph);
    let m: Message;
    if (ends) {
      m = { from: ends.from, to: ends.to, label: it.step.caption || ends.label || "", flowId: it.flowId, step: it.index, depth: it.depth, ...(ends.arrow ? { arrow: ends.arrow } : {}) };
    } else {
      const node = it.step.ids.find((id) => graph.nodes.has(id));
      if (node) m = { from: last ?? node, to: node, label: it.step.caption, flowId: it.flowId, step: it.index, depth: it.depth };
      else {
        if (!it.step.caption) warnings.push(`step ${it.index + 1} of "${flows.find((f) => f.id === it.flowId)?.name}" names nothing in the drawing`);
        m = { from: null, to: null, label: it.step.caption, flowId: it.flowId, step: it.index, depth: it.depth };
      }
    }
    // A message straight back along the previous one reads as its reply.
    const prev = messages[messages.length - 1];
    if (prev && m.from && m.to && m.from !== m.to && prev.from === m.to && prev.to === m.from) m.reply = true;
    if (m.from) add(m.from);
    if (m.to) add(m.to);
    if (m.to) last = m.to;
    messages.push(m);
    for (const g of open) g.last = messages.length - 1;
  }
  return { name: flow.name, participants, messages, groups, activations: activationsOf(messages), warnings };
}

/**
 * Activation bars: a participant is busy from a message it receives through the rows right after it
 * in which it keeps taking part (it answers or calls on), until a row without it.
 */
export function activationsOf(messages: readonly Message[]): Activation[] {
  const out: Activation[] = [];
  const openAt = new Map<string, number>();
  messages.forEach((m, i) => {
    const involved = new Set([m.from, m.to].filter((x): x is string => !!x));
    // Close bars of participants not in this row.
    for (const [p, start] of [...openAt]) {
      if (involved.has(p)) continue;
      out.push({ participant: p, first: start, last: i - 1 });
      openAt.delete(p);
    }
    if (m.to && !openAt.has(m.to)) openAt.set(m.to, i);
  });
  for (const [p, start] of openAt) out.push({ participant: p, first: start, last: messages.length - 1 });
  return out.sort((a, b) => a.first - b.first || a.participant.localeCompare(b.participant));
}

// ---------- layout ----------

export interface SequenceMetrics {
  /** Box of a participant's head (label measured, icon included). */
  head: (p: Participant) => { width: number; height: number };
  /** Width of a message / note / group label. */
  label: (text: string) => number;
  /** Height of a message label or note (several lines make a taller row); default one line. */
  labelHeight?: (text: string) => number;
  /** Participants drawn as tall columns (boxes from the head to the bottom) instead of a head and a lifeline: arrows run between the columns' edges. */
  columns?: boolean;
}

export interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SequenceLayout {
  width: number;
  height: number;
  heads: (Placed & { id: string })[];
  /** Lifeline centre x and its top / bottom. */
  lifelines: { id: string; x: number; y1: number; y2: number }[];
  /** Messages in order: x1 = sender's side, x2 = receiver's side; y = the arrow's line. Self = loop to the right. */
  rows: { index: number; x1: number; x2: number; y: number; self: boolean; note: boolean; labelY: number; noteY?: number }[];
  activations: (Placed & { participant: string })[];
  groups: (Placed & { name: string; depth: number })[];
}

export const SEQ = {
  pad: 24,
  gap: 48,
  minColumn: 120,
  row: 56,
  selfRow: 72,
  labelGap: 6,
  groupTop: 28,
  groupInset: 10,
  activationWidth: 12,
  tail: 32,
  selfWidth: 36,
  /** Room for a brace note under a message: gap above it and the brace's width. */
  noteGap: 8,
  brace: 14,
} as const;

/** Positions for a sequence (origin 0, 0; the caller offsets it into its frame). */
export function sequenceLayout(seq: Sequence, m: SequenceMetrics): SequenceLayout {
  const cols = seq.participants.map((p) => m.head(p));
  const index = new Map(seq.participants.map((p, i) => [p.id, i]));
  // Centres: heads side by side with a gap, then widened where a label needs more room.
  const centre: number[] = [];
  let x = SEQ.pad;
  cols.forEach((c, i) => {
    const w = Math.max(SEQ.minColumn, c.width);
    centre.push(i === 0 ? x + w / 2 : centre[i - 1] + Math.max(SEQ.minColumn, cols[i - 1].width) / 2 + SEQ.gap + w / 2);
    x = centre[i] + w / 2;
  });
  const colHalf = (i: number) => (m.columns ? Math.max(SEQ.minColumn, cols[i].width) / 2 : 0);
  for (const msg of seq.messages) {
    if (!msg.from || !msg.to) continue;
    const a = index.get(msg.from)!;
    const b = index.get(msg.to)!;
    // Columns: the label sits between the two columns' edges, not their centres.
    const need = Math.max(m.label(msg.label), msg.note ? m.label(msg.note) + SEQ.brace + 6 : 0) + 2 * SEQ.pad + colHalf(a) + colHalf(b);
    if (a === b) {
      // A self message's label sits right of the loop: room up to the next lifeline.
      if (a + 1 < centre.length) {
        const have = centre[a + 1] - centre[a] - SEQ.selfWidth;
        if (have < need) for (let k = a + 1; k < centre.length; k++) centre[k] += need - have;
      }
      continue;
    }
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const have = centre[hi] - centre[lo];
    if (have < need) for (let k = hi; k < centre.length; k++) centre[k] += need - have;
  }
  const headH = Math.max(0, ...cols.map((c) => c.height));
  const heads = seq.participants.map((p, i) => ({ id: p.id, x: centre[i] - cols[i].width / 2, y: SEQ.pad + headH - cols[i].height, width: cols[i].width, height: cols[i].height }));
  // Rows: each group adds room for its label above its first row.
  let y = SEQ.pad + headH + SEQ.gap / 2;
  const groupStarts = new Map<number, number>();
  for (const g of seq.groups) groupStarts.set(g.first, (groupStarts.get(g.first) ?? 0) + 1);
  const rows: SequenceLayout["rows"] = [];
  const rowTop: number[] = [];
  const rowBottom: number[] = [];
  seq.messages.forEach((msg, i) => {
    y += (groupStarts.get(i) ?? 0) * SEQ.groupTop;
    const self = !!msg.from && msg.from === msg.to;
    const note = !msg.from || !msg.to;
    const lineH = m.labelHeight ? m.labelHeight("X") : 16;
    // A label of several lines needs a taller row (the label sits above the arrow); a brace note adds its height below it.
    const extra = msg.label && m.labelHeight ? Math.max(0, m.labelHeight(msg.label) - lineH) : 0;
    const noteH = msg.note ? (m.labelHeight ? m.labelHeight(msg.note) : lineH) + SEQ.noteGap * 2 : 0;
    const h = (self ? SEQ.selfRow : SEQ.row) + extra + noteH;
    rowTop.push(y);
    const line = y + (self ? (h - noteH) / 2 - 12 + extra / 2 : h - 16 - noteH);
    const x1 = msg.from ? centre[index.get(msg.from)!] : SEQ.pad;
    const x2 = msg.to ? centre[index.get(msg.to)!] : centre.length ? centre[centre.length - 1] : SEQ.pad + SEQ.minColumn;
    rows.push({ index: i, x1, x2, y: line, self, note, labelY: self ? y + 2 : line - SEQ.labelGap, ...(msg.note ? { noteY: line + (self ? 32 : 0) + SEQ.noteGap } : {}) });
    y += h;
    rowBottom.push(y);
  });
  const bottom = y + SEQ.tail;
  const lifelines = seq.participants.map((p, i) => ({ id: p.id, x: centre[i], y1: SEQ.pad + headH, y2: bottom }));
  const activations = seq.activations.map((a) => {
    const cx = centre[index.get(a.participant)!];
    const r1 = rows[a.first];
    const r2 = rows[a.last];
    const y1 = r1.self ? r1.y : r1.y;
    const y2 = r2.self ? r2.y + 28 : r2.y + 12;
    return { participant: a.participant, x: cx - SEQ.activationWidth / 2, y: y1, width: SEQ.activationWidth, height: Math.max(16, y2 - y1) };
  });
  const groups = seq.groups.map((g) => {
    // Across the lifelines its messages touch, inset by depth so nested boxes stay inside.
    const touched = new Set<number>();
    for (let i = g.first; i <= g.last; i++) {
      const msg = seq.messages[i];
      if (msg.from) touched.add(index.get(msg.from)!);
      if (msg.to) touched.add(index.get(msg.to)!);
      if (msg.from && msg.from === msg.to) touched.add(Math.min(centre.length - 1, index.get(msg.from)! + 1));
    }
    const cs = touched.size ? [...touched].map((k) => centre[k]) : centre;
    const inset = (g.depth - 1) * SEQ.groupInset;
    const left = Math.min(...cs) - SEQ.minColumn / 2 + inset;
    const right = Math.max(...cs) + SEQ.minColumn / 2 - inset;
    const top = rowTop[g.first] - SEQ.groupTop * (1 + (groupsAbove(seq, g) ?? 0)) + inset / 2;
    const bot = rowBottom[g.last] + 4 - inset / 2;
    return { name: g.name, depth: g.depth, x: left, y: top, width: Math.max(m.label(g.name) + 2 * SEQ.pad, right - left), height: bot - top };
  });
  const right = Math.max(x, ...centre.map((c) => c + SEQ.minColumn / 2), ...rows.map((r) => (r.self ? r.x1 + SEQ.selfWidth + m.label(seq.messages[r.index].label) + SEQ.pad : 0)), ...groups.map((g) => g.x + g.width));
  return { width: right + SEQ.pad, height: bottom + SEQ.pad, heads, lifelines, rows, activations, groups };
}

/** Groups that start on the same row and are nested inside `g` (their labels sit between). */
function groupsAbove(seq: Sequence, g: SequenceGroup): number {
  return seq.groups.filter((o) => o !== g && o.first === g.first && o.depth > g.depth).length;
}

// ---------- from a build_diagram spec ----------

/** The parts of a diagram spec a sequence is read from (nodes = participants, edges = messages). */
export interface SequenceSpec {
  title?: string;
  nodes: readonly { id: string; label?: string }[];
  edges?: readonly { id?: string; from: string; to: string; label?: string; step?: number; reply?: boolean; style?: string; note?: string }[];
}

/**
 * A sequence from a build_diagram spec of type "sequence": every node a participant (in the
 * spec's order), every edge a message, in the edges' order (or by `step` when edges have steps);
 * `reply: true` (or a dashed edge) is an answer.
 */
export function specToSequence(spec: SequenceSpec): Sequence {
  const ids = new Set(spec.nodes.map((n) => n.id));
  const warnings: string[] = [];
  const edges = (spec.edges ?? [])
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => {
      if (ids.has(e.from) && ids.has(e.to)) return true;
      warnings.push(`message ${e.id ?? `${e.from}->${e.to}`}: both ends must be participants (nodes)`);
      return false;
    })
    .sort((a, b) => (a.e.step ?? Infinity) - (b.e.step ?? Infinity) || a.i - b.i);
  const messages: Message[] = edges.map(({ e }, i) => ({
    from: e.from,
    to: e.to,
    label: e.label ?? "",
    ...(e.id ? { arrow: e.id } : {}),
    flowId: "spec",
    step: i + 1,
    depth: 0,
    ...(e.reply || /dash/.test(e.style ?? "") ? { reply: true } : {}),
    ...(e.note ? { note: e.note } : {}),
  }));
  return {
    name: spec.title ?? "Sequence",
    participants: spec.nodes.map((n) => ({ id: n.id, label: n.label ?? n.id, isZone: false })),
    messages,
    groups: [],
    activations: activationsOf(messages),
    warnings,
  };
}
