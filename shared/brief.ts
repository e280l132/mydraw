// Ask before drawing (the "brief"): Claude replies with a short outline and a few multiple-choice
// questions in a fenced ```mydraw-questions block; the Ask panel shows them as chips (the style
// question as picture cards), and Build resumes the session with the answers. Pure; tests/brief.test.ts.

import { classifyFeel, classifyRequest, FEELS, type Feel } from "./diagramTypes";

export const BRIEF_FENCE = "mydraw-questions";
export const MAX_QUESTIONS = 4;
export const MAX_OPTIONS = 6;

export interface BriefOption {
  label: string;
  description?: string;
}

export interface BriefQuestion {
  id: string;
  /** Short chip-like title ("Style", "Detail"), at most 16 characters. */
  header: string;
  question: string;
  options: BriefOption[];
  /** Claude's recommendation (an option label); preselected in the panel. */
  pick: string;
  multi?: boolean;
  /** "feel": the style question, drawn as picture cards (options are FEELS ids). */
  kind?: "feel";
}

export interface Brief {
  /** The outline lines before the block (type, layout, zones, main flow). */
  outline: string;
  questions: BriefQuestion[];
}

/** The style families as the panel shows them: name, when it fits, thumbnail. */
export const FEEL_CARDS: Record<Feel, { name: string; blurb: string }> = {
  showcase: {
    name: "Showcase",
    blurb: "Polished cards, role colours, shadows: slides and customers",
  },
  blueprint: {
    name: "Blueprint",
    blurb: "Formal cloud docs: nested zones, gateways on edges",
  },
  netmap: {
    name: "Network map",
    blurb: "Hub in the middle, sites around, links by type",
  },
  whiteboard: {
    name: "Whiteboard",
    blurb: "Engineer's working view: grid paper, mono, badges",
  },
  handdrawn: {
    name: "Hand-drawn",
    blurb: "Sketchy explainer: workshops, payload flows",
  },
  c4: {
    name: "C4",
    blurb: "Software architecture: people, systems, containers",
  },
  dark: {
    name: "Dark",
    blurb: "Dark panel with neon links: dark docs and slides",
  },
};

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A question from Claude's JSON, or null when it is unusable. */
function questionOf(raw: unknown, i: number): BriefQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const feel = r.kind === "feel";
  const question = clean(r.question, 200);
  const seen = new Set<string>();
  let options: BriefOption[] = (Array.isArray(r.options) ? r.options : [])
    .map((o): BriefOption | null => {
      const label = clean(typeof o === "string" ? o : (o as Record<string, unknown>)?.label, 60);
      if (!label || seen.has(label.toLowerCase())) return null;
      seen.add(label.toLowerCase());
      const description = typeof o === "object" ? clean((o as Record<string, unknown>)?.description, 160) : "";
      return { label, ...(description ? { description } : {}) };
    })
    .filter((o): o is BriefOption => !!o);
  // The style question offers the feels the app can draw; unknown ones are dropped.
  if (feel) options = options.filter((o) => (FEELS as readonly string[]).includes(o.label.toLowerCase())).map((o) => ({ ...o, label: o.label.toLowerCase() }));
  options = options.slice(0, MAX_OPTIONS);
  if (!question || options.length < 2) return null;
  const pickRaw = clean(r.pick, 60);
  const pick = options.find((o) => o.label.toLowerCase() === pickRaw.toLowerCase())?.label ?? options[0].label;
  const header = clean(r.header, 16) || (feel ? "Style" : `Question ${i + 1}`);
  const id = clean(r.id, 40).replace(/[^\w-]/g, "") || `q${i + 1}`;
  return {
    id,
    header,
    question,
    options,
    pick,
    ...(r.multi === true && !feel ? { multi: true } : {}),
    ...(feel ? { kind: "feel" as const } : {}),
  };
}

/** The outline and questions of a brief reply, or null when it has no valid ```mydraw-questions block. */
export function parseBrief(text: string): Brief | null {
  const re = new RegExp("```" + BRIEF_FENCE + "\\s*\\n([\\s\\S]*?)```");
  const m = re.exec(text);
  if (!m) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(m[1]);
  } catch {
    return null;
  }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).questions) ? ((raw as Record<string, unknown>).questions as unknown[]) : null;
  if (!list) return null;
  const ids = new Set<string>();
  const questions: BriefQuestion[] = [];
  for (const [i, q] of list.entries()) {
    const ok = questionOf(q, i);
    if (!ok) continue;
    if (ids.has(ok.id)) ok.id = `${ok.id}-${i + 1}`;
    ids.add(ok.id);
    questions.push(ok);
    if (questions.length >= MAX_QUESTIONS) break;
  }
  const outline = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim();
  return { outline, questions };
}

/** Answers per question id: chosen labels (several for multi), or free text from "Other…". */
export type BriefAnswers = Record<string, string[]>;

/** Claude's picks as answers (what Build sends when the user changes nothing). */
export function defaultAnswers(brief: Brief): BriefAnswers {
  return Object.fromEntries(brief.questions.map((q) => [q.id, [q.pick]]));
}

/** The follow-up message that builds the outlined diagram with the chosen answers. */
export function answersMessage(brief: Brief, answers: BriefAnswers, extra = ""): string {
  const parts = brief.questions.map((q) => {
    const a = (answers[q.id] ?? [q.pick]).map((s) => s.trim()).filter(Boolean);
    const shown = q.kind === "feel" ? a.map((x) => (x in FEEL_CARDS ? `${FEEL_CARDS[x as Feel].name} (${x})` : x)) : a;
    return `${q.header}: ${shown.length ? shown.join(", ") : q.pick}`;
  });
  const note = extra.trim() ? ` Also: ${extra.trim()}` : "";
  return parts.length
    ? `Answers: ${parts.join("; ")}.${note} Build it as outlined, following these answers (the style answer is the design guide's Feel). Keep the answers for later changes in this conversation.`
    : `Build it as outlined.${note}`;
}

/** The system prompt section for a brief turn (ask before drawing). */
export function briefPrompt(feelNamed: boolean): string {
  return [
    "ASK FIRST: do not change the drawing in this turn (reading it is fine). Reply with:",
    "1. A short outline the user can check, in at most 6 plain lines: the diagram type and layout, the zones and how they nest, the main nodes, the main flow(s).",
    `2. Then a fenced block \`\`\`${BRIEF_FENCE} holding a JSON array of at most ${MAX_QUESTIONS} questions whose answers would change the drawing: [{"id": "detail", "header": "Detail", "question": "How much detail?", "options": [{"label": "Main services only", "description": "..."}, ...], "pick": "<your recommended label>", "multi": false}]. 2-4 options each, short labels, your best guess as "pick".`,
    "Good questions: the audience / medium, the level of detail (main parts only vs every component), which flow matters most, how to group (by tier, by availability zone, by site, by team), what to leave out. Never ask what the request already says, and never ask about things the drawing would not show.",
    feelNamed
      ? "The request already names its style: do not ask about the style."
      : `Include one style question with "kind": "feel" whose option labels are style ids from: ${FEELS.join(", ")} (offer the 3-5 that could fit, best first; pick the one you recommend).`,
    "If the request is already clear enough to draw well, reply with the outline and an empty array ([]).",
  ].join("\n");
}

const DETAIL_LIST = /(,[^,]+){3,}|\n\s*[-*•\d]/;
const SKIP = /\b(just (draw|build|do) it|don'?t ask|no questions|without asking|skip (the )?questions)\b/i;
const ANOTHER = /\b(new|another|second|separate|diagram of|architecture|overview)\b/i;
const NEW_DIAGRAM = /\b(draw|make|create|build|design|sketch|diagram|map|chart|show|visuali[sz]e|lay ?out)\b/i;

export type BriefSetting = "auto" | "always" | "never";
export const BRIEF_SETTINGS: readonly BriefSetting[] = ["auto", "always", "never"];
export const BRIEF_LABELS: Record<BriefSetting, string> = {
  auto: "When unclear",
  always: "Always",
  never: "Never",
};

/**
 * Whether an Ask should brief first (ask questions before drawing): a request for a new diagram that
 * leaves at least two of type, style and detail open. Follow-ups, pictures and how-to questions never do.
 */
export function needsBrief(input: { prompt: string; setting: BriefSetting; followUp: boolean; image: boolean; howTo: boolean; emptyDrawing: boolean }): boolean {
  if (input.setting === "never" || input.followUp || input.image || input.howTo) return false;
  if (SKIP.test(input.prompt)) return false;
  if (input.setting === "always") return true;
  // Only a request for a diagram ("draw our setup"), not an edit ("add a box"); on a drawing that has
  // content it must ask for a new or another diagram.
  if (!NEW_DIAGRAM.test(input.prompt)) return false;
  if (!input.emptyDrawing && !ANOTHER.test(input.prompt)) return false;
  const words = input.prompt.trim().split(/\s+/).filter(Boolean).length;
  const open = [!classifyRequest(input.prompt), !classifyFeel(input.prompt), words < 25 && !DETAIL_LIST.test(input.prompt)].filter(Boolean).length;
  return open >= 2;
}
