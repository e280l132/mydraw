// Drafts / future state (plan-upgrades item 31): the bar of a draft tab (Draft / Diff view, Apply,
// Discard, back to the drawing), the Diff overlay (added green, removed red ghost, changed amber;
// a DOM overlay like AgentActivity, never part of the scene or exports) and the Drafts dialog of a
// drawing (list, new, open, apply, discard). App does the tab work (openDraft / applyDraftNow /
// discardDraftNow); web/src/drafts.ts keeps the delta in the drawing's meta.
import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { boundsOf, type ActivityEl } from "../../shared/agentActivity";
import { diffSummary, type SceneDiff } from "../../shared/sceneDiff";
import type { DraftConflict, Resolution } from "../../shared/drafts";
import { draftSession, elementLabel, findDraft, previewDraft, sessionDiff } from "./drafts";
import { getDrafts } from "./drawingMeta";
import { Modal } from "./library/dialogs";

interface BarProps {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  getParentApi(): ExcalidrawImperativeAPI | undefined;
  parentTitle: string;
  onApply(resolve: Record<string, Resolution>): void;
  onDiscard(): void;
  onShowDrawing(): void;
}

type Kind = "added" | "removed" | "changed";
interface Box {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

/** The Diff view: outlines over the draft tab's canvas, following scroll and zoom. */
function DiffOverlay({ api, parent }: { api: ExcalidrawImperativeAPI; parent: ExcalidrawImperativeAPI }) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  const last = useRef("");
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = 0;
      const st = api.getAppState();
      const d = sessionDiff(parent, api);
      const mine = api.getSceneElements() as unknown as ActivityEl[];
      const theirs = parent.getSceneElements() as unknown as ActivityEl[];
      const z = st.zoom.value;
      const out: Box[] = [];
      const add = (id: string, kind: Kind, els: readonly ActivityEl[]) => {
        const e = els.find((x) => x.id === id);
        if (!e) return;
        const b = boundsOf([e]);
        out.push({ id, kind, x: (b.x + st.scrollX) * z + st.offsetLeft, y: (b.y + st.scrollY) * z + st.offsetTop, w: b.width * z, h: b.height * z, ...(kind === "removed" ? { label: elementLabel(parent, id) } : {}) });
      };
      for (const id of d.added) add(id, "added", mine);
      for (const c of d.changed) add(c.id, "changed", mine);
      for (const id of d.removed) add(id, "removed", theirs);
      const k = out.map((b) => `${b.id}:${b.kind}:${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}`).join("|");
      if (k !== last.current) {
        last.current = k;
        setBoxes(out);
      }
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    kick();
    const off1 = api.onChange(kick);
    const off2 = api.onScrollChange(kick);
    window.addEventListener("resize", kick);
    return () => {
      off1();
      off2();
      window.removeEventListener("resize", kick);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [api, parent]);
  return (
    <div className="md-draft-diff" aria-hidden="true">
      {boxes.map((b) => (
        <div key={`${b.kind}-${b.id}`} className="md-draft-box" data-kind={b.kind} data-id={b.id} style={{ left: b.x - 5, top: b.y - 5, width: b.w + 10, height: b.h + 10 }}>
          {b.label && <span className="md-draft-ghost-label">{b.label}</span>}
        </div>
      ))}
    </div>
  );
}

/** Conflict list: per element, keep the drawing's version or take the draft's. */
function Conflicts({ conflicts, parent, choice, onChoice }: { conflicts: DraftConflict[]; parent: ExcalidrawImperativeAPI; choice: Record<string, Resolution>; onChoice(id: string, r: Resolution): void }) {
  return (
    <ul className="md-draft-conflicts">
      {conflicts.map((c) => (
        <li key={c.id} data-id={c.id}>
          <span className="md-draft-conflict-name" title={c.id}>
            {elementLabel(parent, c.id)}
          </span>
          <span className="md-draft-conflict-why">{c.kind === "deleted" ? "deleted in the drawing" : c.draft === "removed" ? "edited in the drawing, removed in the draft" : "edited in both"}</span>
          {(["draft", "current"] as const).map((r) => (
            <label key={r}>
              <input type="radio" name={`conflict-${c.id}`} checked={(choice[c.id] ?? "draft") === r} onChange={() => onChoice(c.id, r)} /> {r === "draft" ? "Draft" : "Drawing"}
            </label>
          ))}
        </li>
      ))}
    </ul>
  );
}

export function DraftBar({ tabId, getApi, getParentApi, parentTitle, onApply, onDiscard, onShowDrawing }: BarProps) {
  const [diff, setDiff] = useState(false);
  const [, setTick] = useState(0);
  const [conflicts, setConflicts] = useState<DraftConflict[] | null>(null);
  const [choice, setChoice] = useState<Record<string, Resolution>>({});
  const api = getApi();
  const parent = getParentApi();
  const s = draftSession(tabId);
  useEffect(() => {
    if (!api) return;
    let t = 0;
    // The summary follows edits (cheap enough at this pace).
    const off = api.onChange(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setTick((n) => n + 1), 250);
    });
    return () => {
      off();
      window.clearTimeout(t);
    };
  }, [api]);
  if (!s || !api || !parent) return null;
  const draft = findDraft(parent, s.draftId);
  const d: SceneDiff = sessionDiff(parent, api);
  const apply = () => {
    const found = draft ? previewDraft(parent, { ...draft }).conflicts : [];
    if (found.length && !conflicts) {
      setConflicts(found);
      return;
    }
    onApply(choice);
  };
  return (
    <>
      {diff && <DiffOverlay api={api} parent={parent} />}
      <div className="md-trace-hud md-draft-bar" data-draft={s.draftId} onPointerDown={(e) => e.stopPropagation()}>
        <span className="md-trace-title" title={`A draft of ${parentTitle}: changes stay out of the drawing until you apply them`}>
          Draft: {draft?.name ?? "(gone)"}
        </span>
        <span className="md-trace-count md-draft-summary">{diffSummary(d)}</span>
        <div className="md-draft-view" role="radiogroup" aria-label="View">
          <button type="button" role="radio" aria-checked={false} className="md-brush-chip md-draft-current" title={`Show the drawing as it is now (${parentTitle})`} onClick={onShowDrawing}>
            Current
          </button>
          <button type="button" role="radio" aria-checked={!diff} className={`md-brush-chip md-draft-plain${!diff ? " on" : ""}`} onClick={() => setDiff(false)}>
            Draft
          </button>
          <button type="button" role="radio" aria-checked={diff} className={`md-brush-chip md-draft-diff-btn${diff ? " on" : ""}`} title="Outline what the draft adds (green), changes (amber) and removes (red)" onClick={() => setDiff((v) => !v)}>
            Diff
          </button>
        </div>
        <button type="button" className="md-brush-chip md-draft-discard" title="Throw the draft away; the drawing stays as it is" onClick={onDiscard}>
          Discard
        </button>
        <button type="button" className="md-brush-done md-draft-apply" disabled={!draft} title="Put the draft's changes into the drawing (one undo step) and save a named version" onClick={apply}>
          {conflicts ? "Apply with these choices" : "Apply"}
        </button>
      </div>
      {conflicts && (
        <div className="md-draft-conflict-box" onPointerDown={(e) => e.stopPropagation()}>
          <div className="md-draft-conflict-head">
            {conflicts.length} element{conflicts.length === 1 ? "" : "s"} changed in the drawing since the draft took {conflicts.length === 1 ? "it" : "them"}. Keep which?
            <button type="button" className="md-find-close" aria-label="Close" onClick={() => setConflicts(null)}>
              ×
            </button>
          </div>
          <Conflicts conflicts={conflicts} parent={parent} choice={choice} onChoice={(id, r) => setChoice((c) => ({ ...c, [id]: r }))} />
        </div>
      )}
    </>
  );
}

interface DialogProps {
  api: ExcalidrawImperativeAPI;
  /** Draft tab ids by draft id (open drafts). */
  openTabs: Record<string, string>;
  onClose(): void;
  onNew(name: string): void;
  onOpen(draftId: string): void;
  onApply(draftId: string, resolve: Record<string, Resolution>): void;
  onDiscard(draftId: string): void;
}

/** The drawing's drafts (Diagram → Drafts…, palette). */
export function DraftsDialog({ api, openTabs, onClose, onNew, onOpen, onApply, onDiscard }: DialogProps) {
  const [name, setName] = useState("");
  const [resolving, setResolving] = useState<{ id: string; conflicts: DraftConflict[] } | null>(null);
  const [choice, setChoice] = useState<Record<string, Resolution>>({});
  const drafts = getDrafts(api);
  return (
    <Modal title="Drafts" onClose={onClose} width={560}>
      <div className="md-drafts">
        <p className="md-form-hint">A draft keeps changes apart from the drawing (a future state, a proposal) until you apply them. Drafts are saved in the drawing's file.</p>
        <form
          className="md-find-row md-drafts-new"
          onSubmit={(e) => {
            e.preventDefault();
            onNew(name.trim() || "Draft");
          }}
        >
          <input className="md-find-input md-drafts-name" autoFocus placeholder='New draft, e.g. "Add NAS backup"' value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="md-find-btn primary md-drafts-create">
            Start draft
          </button>
        </form>
        {!drafts.length && <p className="md-drafts-empty">No drafts yet.</p>}
        <ul className="md-drafts-list">
          {drafts.map((d) => {
            const p = previewDraft(api, d);
            return (
              <li key={d.id} className="md-drafts-item" data-draft={d.id}>
                <div className="md-drafts-line">
                  <span className="md-drafts-title">{d.name}</span>
                  <span className="md-drafts-sum">{diffSummary(p.diff)}</span>
                  {!!p.conflicts.length && <span className="md-drafts-conflicts">{p.conflicts.length} conflict{p.conflicts.length === 1 ? "" : "s"}</span>}
                  <span className="md-find-spacer" />
                  <button type="button" className="md-find-btn md-drafts-open" onClick={() => onOpen(d.id)}>
                    {openTabs[d.id] ? "Show" : "Open"}
                  </button>
                  <button
                    type="button"
                    className="md-find-btn primary md-drafts-apply"
                    onClick={() => {
                      if (p.conflicts.length && resolving?.id !== d.id) {
                        setChoice({});
                        return setResolving({ id: d.id, conflicts: p.conflicts });
                      }
                      onApply(d.id, resolving?.id === d.id ? choice : {});
                    }}
                  >
                    Apply
                  </button>
                  <button type="button" className="md-find-btn md-drafts-discard" onClick={() => onDiscard(d.id)}>
                    Discard
                  </button>
                </div>
                {resolving?.id === d.id && <Conflicts conflicts={resolving.conflicts} parent={api} choice={choice} onChoice={(id, r) => setChoice((c) => ({ ...c, [id]: r }))} />}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
