import { describe, expect, it } from "vitest";
import { answersMessage, briefPrompt, defaultAnswers, needsBrief, parseBrief } from "../shared/brief";
import { askSystemPrompt, normalizeAskSettings } from "../shared/askClaude";

const reply = (json: string) => `Architecture, top down.\nVPC with two AZs.\n\n\`\`\`mydraw-questions\n${json}\n\`\`\``;

describe("parseBrief", () => {
  it("reads the outline and validated questions", () => {
    const b = parseBrief(
      reply(
        JSON.stringify([
          {
            id: "style",
            header: "Style",
            question: "Which look?",
            kind: "feel",
            options: ["whiteboard", { label: "Blueprint" }, "fancy"],
            pick: "blueprint",
          },
          {
            id: "detail",
            header: "Detail level is long",
            question: "How much?",
            options: [{ label: "Main parts", description: "top 8" }, "Everything", "Everything"],
            pick: "nope",
            multi: true,
          },
          { id: "bad", question: "One option only", options: ["a"] },
        ]),
      ),
    )!;
    expect(b.outline).toBe("Architecture, top down.\nVPC with two AZs.");
    expect(b.questions).toHaveLength(2);
    const [style, detail] = b.questions;
    expect(style.kind).toBe("feel");
    expect(style.options.map((o) => o.label)).toEqual(["whiteboard", "blueprint"]);
    expect(style.pick).toBe("blueprint");
    expect(detail.header.length).toBeLessThanOrEqual(16);
    expect(detail.options.map((o) => o.label)).toEqual(["Main parts", "Everything"]);
    expect(detail.options[0].description).toBe("top 8");
    expect(detail.pick).toBe("Main parts");
    expect(detail.multi).toBe(true);
  });
  it("returns null without a valid block and an empty list for []", () => {
    expect(parseBrief("just an outline")).toBeNull();
    expect(parseBrief(reply("{not json"))).toBeNull();
    expect(parseBrief(reply("[]"))!.questions).toEqual([]);
    expect(
      parseBrief(
        reply(
          JSON.stringify({
            questions: [{ question: "Q?", options: ["a", "b"] }],
          }),
        ),
      )!.questions[0].id,
    ).toBe("q1");
  });
  it("keeps at most 4 questions with unique ids", () => {
    const qs = Array.from({ length: 6 }, () => ({
      id: "x",
      question: "Q?",
      options: ["a", "b"],
    }));
    const b = parseBrief(reply(JSON.stringify(qs)))!;
    expect(b.questions).toHaveLength(4);
    expect(new Set(b.questions.map((q) => q.id)).size).toBe(4);
  });
});

describe("answersMessage", () => {
  const b = parseBrief(
    reply(
      JSON.stringify([
        {
          id: "style",
          header: "Style",
          question: "Look?",
          kind: "feel",
          options: ["whiteboard", "showcase"],
          pick: "showcase",
        },
        {
          id: "detail",
          header: "Detail",
          question: "How much?",
          options: ["Main", "All"],
          pick: "Main",
        },
      ]),
    ),
  )!;
  it("sends Claude's picks by default", () => {
    expect(answersMessage(b, defaultAnswers(b))).toMatch(/^Answers: Style: Showcase \(showcase\); Detail: Main\. Build it/);
  });
  it("sends the chosen answers and extra notes", () => {
    const m = answersMessage(b, { style: ["whiteboard"], detail: ["only the payment path"] }, "dark title");
    expect(m).toContain("Style: Whiteboard (whiteboard)");
    expect(m).toContain("Detail: only the payment path");
    expect(m).toContain("Also: dark title");
  });
  it("just builds when there were no questions", () => {
    expect(answersMessage({ outline: "", questions: [] }, {})).toBe("Build it as outlined.");
  });
});

describe("needsBrief", () => {
  const base = {
    setting: "auto" as const,
    followUp: false,
    image: false,
    howTo: false,
    emptyDrawing: true,
  };
  it("asks on a vague new diagram", () => {
    expect(needsBrief({ ...base, prompt: "draw our app setup" })).toBe(true);
  });
  it("builds straight away when type, style and detail are there", () => {
    expect(
      needsBrief({
        ...base,
        prompt: "a whiteboard diagram of our AWS setup: CloudFront, ALB, ECS web, ECS api, Aurora, Redis, S3",
      }),
    ).toBe(false);
    expect(
      needsBrief({
        ...base,
        prompt: "WAN topology with MPLS links between hq and the branch offices",
      }),
    ).toBe(false);
  });
  it("never asks on follow-ups, pictures, how-to questions or when told not to", () => {
    expect(needsBrief({ ...base, prompt: "draw our app", followUp: true })).toBe(false);
    expect(needsBrief({ ...base, prompt: "draw our app", image: true })).toBe(false);
    expect(needsBrief({ ...base, prompt: "how do I add a zone", howTo: true })).toBe(false);
    expect(needsBrief({ ...base, prompt: "draw our app, just draw it" })).toBe(false);
    expect(needsBrief({ ...base, prompt: "draw our app", setting: "never" })).toBe(false);
  });
  it("on a drawing with content only for requests for a new diagram; always asks when set", () => {
    expect(
      needsBrief({
        ...base,
        emptyDrawing: false,
        prompt: "rename the API node",
      }),
    ).toBe(false);
    expect(
      needsBrief({
        ...base,
        emptyDrawing: false,
        prompt: "rename the API node",
        setting: "always",
      }),
    ).toBe(true);
  });
});

describe("brief in the prompt and settings", () => {
  const req = {
    mode: "ask" as const,
    prompt: "draw our app",
    drawing: { id: "d", title: "Untitled" },
    selection: [],
    keep: false,
    model: "sonnet" as const,
  };
  it("adds ASK FIRST only for a brief run, with a style question unless one is named", () => {
    expect(askSystemPrompt(req)).not.toContain("ASK FIRST");
    const p = askSystemPrompt({ ...req, plan: true });
    expect(p).toContain("ASK FIRST");
    expect(p).toContain('"kind": "feel"');
    expect(briefPrompt(true)).toContain("do not ask about the style");
  });
  it("keeps the brief setting", () => {
    expect(normalizeAskSettings({}).brief).toBe("auto");
    expect(normalizeAskSettings({ brief: "never" }).brief).toBe("never");
    expect(normalizeAskSettings({ brief: "sometimes" }).brief).toBe("auto");
  });
});

describe("needsBrief edits", () => {
  const base = { setting: "auto" as const, followUp: false, image: false, howTo: false, emptyDrawing: true };
  it("does not ask for edits, even on an empty drawing", () => {
    expect(needsBrief({ ...base, prompt: "add a box" })).toBe(false);
    expect(needsBrief({ ...base, emptyDrawing: false, prompt: "draw a box next to the API" })).toBe(false);
    expect(needsBrief({ ...base, emptyDrawing: false, prompt: "draw a new diagram of our app" })).toBe(true);
  });
});
