// Ask Claude box (⌥⌘J or the tab bar's Ask Claude button, Phase 10): type what should change and
// Claude Code does it with the mydraw MCP tools (`claude -p`, app/src/askClaude.ts); "Tidy with
// Claude" runs the tidy recipe and "Polish" the design recipe (shared/recipes.ts) on the drawing or
// the selection; "Document" has Claude explain the drawing read-only, and the app saves the answer as
// <drawing>.md + .svg (web/src/docSave.ts). Drops down under the tab-bar button. Shows each step live; Cancel stops the run. Every tool call is one undo
// step, so the user can step back through Claude's changes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ASK_MODEL_LABELS, ASK_MODELS, suggestModel, type AskModel, type AskRequest } from "../../shared/askClaude";
import { askBusy, cancelAsk, clearAsk, followUpSession, startAsk, useAskState, type AskStep } from "./askRun";
import { selectedIds } from "./uiActions";
import { needsBrief, parseBrief, type BriefSetting } from "../../shared/brief";
import { isHowToQuestion } from "../../shared/helpTopics";
import { AskBrief } from "./AskBrief";
import { revealElements } from "./AgentActivity";
import { saveDocument, savedMessage } from "./docSave";
import type { AskImage } from "../../shared/imageInput";
import { fileDataUrl, pictureFile, pictureForClaude } from "./imageToDiagram";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  drawing: { id: string; title: string; isDraft?: boolean } | null;
  /** The active drawing's file (a document is saved beside it), or null when unsaved. */
  filePath: string | null;
  model: AskModel;
  /** Ask before drawing (Preferences): auto = when the request leaves style, type or detail open. */
  brief?: BriefSetting;
  onModel(model: AskModel): void;
  onSetup(): void;
  onClose(): void;
  onToast(text: string, error?: boolean): void;
  /** Propose as draft (item 31): open a new draft of the drawing for the run; its tab id and title, or null. */
  onDraft?(name: string): { id: string; title: string } | null;
}

const DRAFT_STORE = "mydraw.askDraft";

/**
 * Builds a request for the active drawing and its current selection. An Ask right after a finished
 * run on the same drawing continues that conversation (resume), so "now make the AZs columns" works.
 */
export function askRequest(
  api: ExcalidrawImperativeAPI,
  drawing: { id: string; title: string },
  mode: AskRequest["mode"],
  prompt: string,
  model: AskModel,
  keep = true,
  opts: { plan?: boolean; fresh?: boolean; image?: AskImage } = {},
): AskRequest {
  const resume = mode === "ask" && !opts.fresh ? followUpSession(drawing.id) : undefined;
  return {
    mode,
    prompt: prompt.trim(),
    drawing,
    selection: mode === "image" ? [] : selectedIds(api),
    keep,
    model,
    ...(resume ? { resume } : {}),
    ...(opts.plan && mode === "ask" ? { plan: true } : {}),
    ...(opts.image && (mode === "ask" || mode === "image") ? { image: opts.image } : {}),
  };
}

/** One step of a run. With ids (and the run's drawing active) a click selects what it changed. */
function StepItem({ step, reveal }: { step: AskStep; reveal: ((ids: string[]) => void) | null }) {
  const linked = !!step.ids?.length && !!reveal;
  const what = [step.ids?.length ? `${step.ids.length} changed or added` : "", step.removed ? `${step.removed} removed` : ""].filter(Boolean).join(", ");
  return (
    <li
      className={[step.failed ? "failed" : "", linked ? "has-ids" : ""].filter(Boolean).join(" ")}
      title={step.failed ?? (what ? `${what}${linked ? ": click to select" : ""}` : undefined)}
      data-step-ids={step.ids?.join(" ")}
      onClick={linked ? () => reveal(step.ids!) : undefined}
    >
      {step.label}
      {step.failed ? " (failed)" : ""}
      {!!step.ids?.length && <span className="md-ask-step-count">{step.ids.length}</span>}
      {!!step.removed && <span className="md-ask-step-count removed">−{step.removed}</span>}
    </li>
  );
}

/** A document run's answer: the Markdown preview and Save document… (the app writes the files, never Claude). */
function DocResult({ answer, canSave, save }: { answer: string; canSave: boolean; save(): Promise<{ md: string; svg: string } | null> }) {
  const [saved, setSaved] = useState<{ md: string; svg: string } | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <>
      <pre className="md-ask-doc-preview" aria-label="Document preview">
        {answer}
      </pre>
      <div className="md-find-row md-ask-doc-row">
        <button
          className="md-find-btn primary md-ask-doc-save"
          disabled={!canSave || saving}
          title={canSave ? "Writes <drawing>.md and the .svg it links beside the saved drawing (else asks where), with the inventory table and connections added" : "Switch to the drawing this document is about to save it"}
          onClick={async () => {
            setSaving(true);
            try {
              const r = await save();
              if (r) setSaved(r);
            } finally {
              setSaving(false);
            }
          }}
        >
          Save document…
        </button>
        {saved && (
          <>
            <span className="md-ask-doc-saved" title={saved.md}>
              {saved.md.replace(/^.*[\\/]/, "")}
            </span>
            <button className="md-find-btn md-ask-doc-reveal" onClick={() => void window.mydraw.revealFile(saved.md)}>
              Show in Finder
            </button>
          </>
        )}
      </div>
    </>
  );
}

export function AskClaude({ api, drawing, filePath, model: chosenModel, brief: briefSetting = "auto", onModel, onSetup, onClose, onToast, onDraft }: Props) {
  // "Use Opus for this request" (the model hint): one run on Opus, Preferences unchanged.
  const [oneOff, setOneOff] = useState<AskModel | null>(null);
  const model = oneOff ?? chosenModel;
  const s = useAskState();
  // Claude Code missing: say so when the box opens, not after the first Ask (null = still checking).
  const [hasClaude, setHasClaude] = useState<boolean | null>(null);
  const checkClaude = () => void window.mydraw.askAvailable().then(setHasClaude, () => setHasClaude(true));
  useEffect(checkClaude, []);
  // Step links select in the drawing the run worked on, only while it is the active one.
  const onDrawing = !!drawing && s.drawingId === drawing.id;
  const [text, setText] = useState("");
  const [tidyMenu, setTidyMenu] = useState(false);
  const [asDraft, setAsDraft] = useState(() => localStorage.getItem(DRAFT_STORE) === "1");
  const [selCount, setSelCount] = useState(() => (api ? selectedIds(api).length : 0));
  const [nodeCount, setNodeCount] = useState(() => (api ? countNodes(api) : 0));
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const busy = s.status === "starting" || s.status === "running";
  const [pos, setPos] = useState<CSSProperties | undefined>();
  // A picture pasted or dropped into the box (item 17): Rebuild as diagram, or sent with an Ask.
  const [pic, setPic] = useState<{ image: AskImage; url: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const attach = async (file: File | null) => {
    if (!file) return false;
    try {
      const url = await fileDataUrl(file);
      setPic({ image: { ...(await pictureForClaude(url)), ...(file.name ? { name: file.name } : {}) }, url });
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), true);
    }
    return true;
  };

  // Hang under the tab bar's Ask Claude button (bottom centre, from the CSS, when it isn't there).
  useLayoutEffect(() => {
    const place = () => {
      const r = document.querySelector(".md-ask-btn")?.getBoundingClientRect();
      setPos(r ? { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right), bottom: "auto", left: "auto", transform: "none" } : undefined);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);

  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    if (!api) return;
    setSelCount(selectedIds(api).length);
    setNodeCount(countNodes(api));
    return api.onChange(() => {
      setSelCount(selectedIds(api).length);
      setNodeCount(countNodes(api));
    });
  }, [api]);
  useEffect(() => localStorage.setItem(DRAFT_STORE, asDraft ? "1" : "0"), [asDraft]);
  useEffect(() => {
    log.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [s.steps.length]);

  /**
   * One run. `plan`: ask before drawing (Claude replies with an outline + questions, changes nothing;
   * Ask does it by itself when the request is vague, see needsBrief); `keep`: Tidy keeps the arrangement.
   */
  const run = (mode: AskRequest["mode"], { plan: askFirst = false, keep = true }: { plan?: boolean; keep?: boolean } = {}) => {
    setTidyMenu(false);
    if (!api || !drawing || askBusy() || hasClaude === false) return;
    if (mode === "ask" && !text.trim()) return input.current?.focus();
    // Questions are only asked at the start of a conversation; follow-ups act.
    const following = !!followUpSession(drawing.id);
    const plan =
      mode === "ask" &&
      (askFirst ? !following : needsBrief({ prompt: text, setting: briefSetting, followUp: following, image: !!pic, howTo: isHowToQuestion(text), emptyDrawing: nodeCount === 0 }));
    // Propose as draft: a new draft tab of the drawing takes the changes (not for a read-only document,
    // an outline or a follow-up in a draft that is already the target).
    if (asDraft && onDraft && mode !== "document" && !(plan && !following) && !drawing.isDraft) {
      const name = text.trim().replace(/\s+/g, " ").slice(0, 48) || (mode === "tidy" ? "Tidy" : mode === "polish" ? "Polish" : mode === "image" ? "From picture" : "Claude's proposal");
      const target = onDraft(name);
      if (!target) return;
      const draftImage = pic && (mode === "ask" || mode === "image") ? pic.image : undefined;
      void startAsk({ ...askRequest(api, target, mode, text, model, keep, { fresh: true, ...(draftImage ? { image: draftImage } : {}) }), draftOf: { id: drawing.id, title: drawing.title } });
      setOneOff(null);
      if (mode === "ask" || mode === "image") setText("");
      if (draftImage) setPic(null);
      return;
    }
    const image = pic && (mode === "ask" || mode === "image") ? pic.image : undefined;
    void startAsk(askRequest(api, drawing, mode, text, model, keep, { plan: plan && !following && mode === "ask", ...(image ? { image, fresh: true } : {}) }));
    setOneOff(null);
    if (mode === "ask" || mode === "image") setText("");
    if (image) setPic(null);
  };
  /** After the questions: build it with the answers, in the same conversation. */
  const build = (message = "Build it as outlined.") => {
    if (!api || !drawing || askBusy() || hasClaude === false) return;
    void startAsk(askRequest(api, drawing, "ask", message, model));
    setText("");
  };
  // The brief of the last run (outline + questions), when it asked before drawing.
  const brief = useMemo(() => (s.plan && s.status === "done" ? parseBrief(s.result) : null), [s.plan, s.status, s.result]);
  // Nothing to ask: Claude found the request clear, so build straight on.
  const autoBuilt = useRef<number | null>(null);
  useEffect(() => {
    if (brief && !brief.questions.length && s.runId !== null && autoBuilt.current !== s.runId) {
      autoBuilt.current = s.runId;
      build();
    }
  });
  const following = !!drawing && !busy && !!followUpSession(drawing.id);

  const scope = selCount ? `${selCount} selected` : "whole drawing";
  return (
    <div
      className={`md-ask${pos ? " md-ask-drop" : ""}${dragging ? " md-ask-dragging" : ""}`}
      style={pos}
      data-ask-state={s.status}
      role="dialog"
      aria-label="Ask Claude"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        const f = pictureFile(e.dataTransfer);
        if (!f) return;
        e.preventDefault();
        e.stopPropagation();
        void attach(f);
      }}
    >
      <div className="md-ask-head">
        <span className="md-ask-title">Ask Claude</span>
        <span className="md-ask-scope" title="What Claude works on: the selection, or the whole drawing when nothing is selected">
          {scope}
        </span>
        <span className="md-find-spacer" />
        <select
          className="md-ask-model"
          value={model}
          disabled={busy}
          onChange={(e) => {
            setOneOff(null);
            onModel(e.target.value as AskModel);
          }}
          title="Model (also in Preferences)"
        >
          {ASK_MODELS.map((m) => (
            <option key={m} value={m}>
              {ASK_MODEL_LABELS[m]}
            </option>
          ))}
        </select>
        <button className="md-find-close" onClick={onClose} aria-label="Close" title="Close (a running request carries on)">
          ×
        </button>
      </div>
      {hasClaude === false && (
        <div className="md-ask-noclaude" role="status">
          <p>Ask Claude needs Claude Code, Anthropic's command-line tool, on this Mac. Install it and sign in, then check again.</p>
          <div className="md-find-row">
            <button className="md-find-btn primary" onClick={() => window.open("https://claude.com/claude-code")}>
              Get Claude Code
            </button>
            <button className="md-find-btn md-ask-recheck" onClick={checkClaude}>
              Check again
            </button>
            <button className="md-find-btn" onClick={onSetup}>
              Set up…
            </button>
          </div>
        </div>
      )}
      <textarea
        ref={input}
        className="md-find-input md-ask-input"
        rows={3}
        value={text}
        placeholder={
          following
            ? "Follow up: Claude remembers this conversation (e.g. \"make the AZs columns\", \"number the request flow\"). New conversation starts afresh."
            : 'e.g. "3-tier web app on AWS across two AZs" or "add a Redis cache between app and db". For Tidy / Polish: what matters most (optional). Paste or drop a picture to rebuild it as a diagram.'
        }
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const f = pictureFile(e.clipboardData);
          if (!f) return;
          e.preventDefault();
          void attach(f);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            run("ask");
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        disabled={!drawing}
      />
      {pic && (
        <div className="md-ask-pic" title={pic.image.name ?? "Pasted picture"}>
          <img src={pic.url} alt="" />
          <span className="md-ask-pic-name">
            {pic.image.name ?? "Pasted picture"}
            {pic.image.width ? ` · ${pic.image.width}×${pic.image.height}` : ""}
          </span>
          <button className="md-find-btn primary md-ask-rebuild" disabled={busy || !drawing} onClick={() => run("image")} title="Claude rebuilds the picture as an editable diagram beside the drawing: nodes, labels, icons, zones and arrows in about the same arrangement. The box text (optional) says what matters">
            Rebuild as diagram
          </button>
          <button className="md-find-close md-ask-pic-remove" onClick={() => setPic(null)} aria-label="Remove picture" title="Remove picture">
            ×
          </button>
        </div>
      )}
      {(() => {
        // Model hint: big or open-ended diagram work goes better on Opus (Sonnet stays the default).
        if (busy || model === "opus" || !drawing) return null;
        const forAsk = text.trim() ? suggestModel({ mode: "ask", prompt: text, nodeCount, hasImage: !!pic }) : null;
        const forPic = pic ? suggestModel({ mode: "image", prompt: text, nodeCount }) : null;
        const forPolish = !text.trim() && !pic ? suggestModel({ mode: "polish", prompt: "", nodeCount }) : null;
        if (!forAsk && !forPic && !forPolish) return null;
        const why = forAsk ? "A big diagram request" : forPic ? "Rebuilding a picture" : "Tidy or Polish on a drawing this size";
        return (
          <div className="md-ask-hint md-ask-opus" role="note">
            <span>{why}: Opus usually draws it better (about twice the cost of Sonnet).</span>
            <button className="md-find-btn md-ask-use-opus" onClick={() => setOneOff("opus")} title="Run the next request on Opus; the model in Preferences stays as it is">
              Use Opus for this request
            </button>
          </div>
        );
      })()}
      <div className="md-find-row md-find-opts">
        <button className="md-find-btn primary md-ask-send" disabled={busy || !drawing || !text.trim()} onClick={() => run("ask")} title="⌘↵">
          Ask
        </button>
        <button className="md-find-btn md-ask-outline" disabled={busy || !drawing || !text.trim() || following} onClick={() => run("ask", { plan: true })} title="Claude first asks a few questions (style, detail, grouping) with its own picks preselected and changes nothing; then Build">
          Ask me first
        </button>
        <span className="md-ask-split">
          <button className="md-find-btn md-ask-tidy" disabled={busy || !drawing} onClick={() => run("tidy")} title="Claude tidies the diagram by meaning, keeping its arrangement: lines up peers, evens gaps, cleans arrows; checks with lint and a screenshot">
            Tidy
          </button>
          <button className="md-find-btn md-ask-tidy-more" disabled={busy || !drawing || selCount > 0} onClick={() => setTidyMenu((v) => !v)} aria-label="More tidy options" aria-expanded={tidyMenu} title="More tidy options">
            ▾
          </button>
          {tidyMenu && (
            <div className="md-ask-menu" role="menu">
              <button role="menuitem" className="md-ask-relayout" onClick={() => run("tidy", { keep: false })} title="A fresh layout by meaning (entry points first, data stores last, peers in rows), then tidied">
                Re-layout
              </button>
            </div>
          )}
        </span>
        <button className="md-find-btn md-ask-polish" disabled={busy || !drawing} onClick={() => run("polish")} title="Claude restyles the diagram: colour by role, fills, stroke weights, shadows, arrow kinds, legend. Doesn't move anything">
          Polish
        </button>
        <button className="md-find-btn md-ask-document" disabled={busy || !drawing} onClick={() => run("document")} title="Claude reads the diagram (changes nothing) and explains it: overview, zones, roles, data flows, dependencies, single points of failure, open questions. Then Save document… writes it as Markdown with the picture">
          Document
        </button>
        <span className="md-find-spacer" />
        {busy && (
          <button className="md-find-btn md-ask-cancel" onClick={cancelAsk}>
            Cancel
          </button>
        )}
      </div>
      <div className="md-find-row md-find-opts">
        <label className="md-ask-draft" title="Claude makes its changes in a new draft of the drawing (its own tab); you look at the Diff and Apply or Discard it">
          <input type="checkbox" checked={asDraft} disabled={busy || !onDraft || !!drawing?.isDraft} onChange={(e) => setAsDraft(e.target.checked)} /> Propose as draft
        </label>
      </div>
      {s.status !== "idle" && (
        <div className="md-ask-run">
          {!!s.thread.length && (
            <ol className="md-ask-thread" aria-label="Earlier in this conversation">
              {s.thread.map((t, i) => (
                <li key={i}>
                  <div className="md-ask-asked">{t.asked}</div>
                  <div className="md-ask-said">{t.result}</div>
                  {!!t.steps.length && (
                    <ol className="md-ask-steps md-ask-thread-steps">
                      {t.steps.map((step, j) => (
                        <StepItem key={`${step.id}-${j}`} step={step} reveal={onDrawing && api ? (ids) => revealElements(api, ids) : null} />
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ol>
          )}
          {s.asked && <div className="md-ask-asked">{s.asked}</div>}
          {!!s.steps.length && (
            <ol className="md-ask-steps" ref={log}>
              {s.steps.map((step, i) => (
                <StepItem key={`${step.id}-${i}`} step={step} reveal={onDrawing && api ? (ids) => revealElements(api, ids) : null} />
              ))}
            </ol>
          )}
          {busy && (
            <div className="md-ask-working">
              <span className="md-ask-spinner" aria-hidden /> {s.note ? s.note.slice(0, 240) : s.status === "starting" ? "Starting Claude Code…" : "Working…"}
            </div>
          )}
          {s.mcpFailed && busy && <div className="md-ask-warn">Claude couldn't connect to mydraw's tools; it may stop without changes.</div>}
          {!busy && (
            <div className={`md-ask-result ${s.status === "failed" ? "error" : ""}`}>
              {s.mode === "document" && s.status === "done" ? (
                <DocResult
                  key={s.runId ?? 0}
                  answer={s.result}
                  canSave={onDrawing && !!api}
                  save={async () => {
                    if (!api || !drawing) return null;
                    try {
                      const r = await saveDocument({ api, title: drawing.title, filePath }, s.result, s.selection);
                      if (r) onToast(savedMessage(r));
                      return r;
                    } catch (e) {
                      onToast(e instanceof Error ? e.message : String(e), true);
                      return null;
                    }
                  }}
                />
              ) : brief && brief.questions.length ? (
                <AskBrief key={s.runId ?? 0} brief={brief} extra={text} disabled={busy} onBuild={build} />
              ) : (
                <p>{s.result}</p>
              )}
              <div className="md-find-row md-ask-foot">
                {s.status === "done" && <span className="md-ask-meta">{[`${s.tools} step${s.tools === 1 ? "" : "s"}`, s.seconds !== undefined ? `${s.seconds} s` : "", "⌘Z undoes one step"].filter(Boolean).join(" · ")}</span>}
                {s.noClaude && (
                  <button className="md-find-btn" onClick={onSetup}>
                    Set up…
                  </button>
                )}
                <span className="md-find-spacer" />
                {s.plan && s.status === "done" && !brief?.questions.length && (
                  <button className="md-find-btn primary md-ask-build" onClick={() => build()} title="Claude builds the outline (or type what to change and press Ask)">
                    Build it
                  </button>
                )}
                <button className="md-find-btn md-ask-clear md-ask-new" onClick={clearAsk} title="Forget this conversation: the next Ask starts afresh">
                  New conversation
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {s.status === "idle" && <div className="md-ask-hint">Runs Claude Code on this computer with your Claude account; each request uses your Claude usage.</div>}
    </div>
  );
}

/** Nodes in the drawing (shapes and icon nodes, not text, arrows or zones), for the model hint. */
function countNodes(api: ExcalidrawImperativeAPI): number {
  let n = 0;
  for (const e of api.getSceneElements()) {
    if (e.isDeleted || e.customData?.mydrawZone || e.customData?.mydrawLegend) continue;
    if (e.customData?.mydrawNode === "icon" || ((e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond") && e.boundElements?.some((b) => b.type === "text"))) n++;
  }
  return n;
}
