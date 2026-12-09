// The Ask panel's "ask before drawing" form (shared/brief.ts): Claude's outline, then one row of
// choice chips per question (Claude's pick preselected, "Other…" for free text) and picture cards
// for the style question. Build sends the answers as the next message of the same conversation.
import { useState } from "react";
import { answersMessage, defaultAnswers, FEEL_CARDS, type Brief, type BriefAnswers, type BriefQuestion } from "../../shared/brief";
import type { Feel } from "../../shared/diagramTypes";

interface Props {
  brief: Brief;
  /** Text typed in the box goes with the answers. */
  extra: string;
  disabled: boolean;
  onBuild(message: string): void;
}

function Chips({ q, value, onChange }: { q: BriefQuestion; value: string[]; onChange(v: string[]): void }) {
  const [other, setOther] = useState(() => (value.some((v) => !q.options.some((o) => o.label === v)) ? value.join(", ") : ""));
  const [otherOpen, setOtherOpen] = useState(!!other);
  const toggle = (label: string) => {
    setOtherOpen(false);
    if (!q.multi) return onChange([label]);
    const has = value.includes(label);
    const next = has ? value.filter((v) => v !== label) : [...value.filter((v) => q.options.some((o) => o.label === v)), label];
    onChange(next.length ? next : [label]);
  };
  const feel = q.kind === "feel";
  return (
    <div className={`md-ask-brief-opts${feel ? " md-ask-brief-feels" : ""}`} role={q.multi ? "group" : "radiogroup"} aria-label={q.question}>
      {q.options.map((o) => {
        const on = !otherOpen && value.includes(o.label);
        const card = feel ? FEEL_CARDS[o.label as Feel] : null;
        return (
          <button
            key={o.label}
            type="button"
            role={q.multi ? "checkbox" : "radio"}
            aria-checked={on}
            className={`md-ask-brief-opt${on ? " on" : ""}${o.label === q.pick ? " pick" : ""}${card ? " card" : ""}`}
            data-brief-option={o.label}
            title={o.description ?? card?.blurb ?? (o.label === q.pick ? "Claude's pick" : undefined)}
            onClick={() => toggle(o.label)}
          >
            {card ? (
              <>
                <img src={`feels/${o.label}.png`} alt="" loading="lazy" draggable={false} />
                <span className="md-ask-brief-card-name">{card.name}</span>
                <span className="md-ask-brief-card-blurb">{o.description ?? card.blurb}</span>
              </>
            ) : (
              o.label
            )}
          </button>
        );
      })}
      {!feel && (
        <button type="button" className={`md-ask-brief-opt${otherOpen ? " on" : ""}`} data-brief-option="other" onClick={() => setOtherOpen(true)}>
          Other…
        </button>
      )}
      {otherOpen && (
        <input
          className="md-ask-brief-other"
          autoFocus
          placeholder="Your answer"
          value={other}
          onChange={(e) => {
            setOther(e.target.value);
            onChange(e.target.value.trim() ? [e.target.value.trim()] : [q.pick]);
          }}
        />
      )}
    </div>
  );
}

export function AskBrief({ brief, extra, disabled, onBuild }: Props) {
  const [answers, setAnswers] = useState<BriefAnswers>(() => defaultAnswers(brief));
  return (
    <div className="md-ask-brief">
      {brief.outline && <p className="md-ask-brief-outline">{brief.outline}</p>}
      {brief.questions.map((q) => (
        <div key={q.id} className="md-ask-brief-q" data-brief-question={q.id}>
          <div className="md-ask-brief-label">
            <span className="md-ask-brief-header">{q.header}</span> {q.question}
          </div>
          <Chips q={q} value={answers[q.id] ?? [q.pick]} onChange={(v) => setAnswers({ ...answers, [q.id]: v })} />
        </div>
      ))}
      <div className="md-find-row">
        <span className="md-ask-meta">{brief.questions.length ? "Claude's picks are preselected." : ""}</span>
        <span className="md-find-spacer" />
        <button className="md-find-btn primary md-ask-build" disabled={disabled} onClick={() => onBuild(answersMessage(brief, answers, extra))} title="Claude builds the outline with these answers (text in the box goes along)">
          Build
        </button>
      </div>
    </div>
  );
}
