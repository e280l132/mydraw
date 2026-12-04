// Help Center (F1, Help menu, palette, the ? on panels): searchable help for every feature, from
// shared/helpTopics.ts, with a Try it button per command (shared/commands.ts) and the shortcuts.
// Excalidraw's own help (its drawing-tool keys) stays; the two open each other (App.tsx).
import { useEffect, useMemo, useRef, useState } from "react";
import { HELP_GROUPS, helpTopics, type HelpTopic } from "../../shared/helpTopics";
import { COMMANDS, command, hasCommand, needMet, type CommandNeed } from "../../shared/commands";
import { SHORTCUTS, formatShortcut, type ShortcutId } from "../../shared/shortcuts";
import { fuzzyScore } from "../../shared/fuzzy";
import { APP_VERSION, APP_VERSION_LABEL } from "../../shared/appVersion";
import { getUiState } from "./uiStateStore";

interface Props {
  topic?: string;
  onClose(): void;
  /** Run a registry command (the Help Center closes first when it opens something). */
  onRun(id: string): void;
  /** Close this and open Excalidraw's own help (tool and editing keys). */
  onOpenExcalidraw(): void;
}

const NEED_HINT: Record<CommandNeed, string> = {
  selection: "Select something first",
  two: "Select two or more shapes first",
  three: "Select three or more shapes first",
  pair: "Select two nodes first",
  zone: "Select a zone first",
  lane: "Select a swimlane first",
  table: "Select a table first",
  instance: "Select a component copy first",
  picture: "Select a picture first",
  strokes: "Select pen strokes first",
  text: "Select text first",
  draft: "Open a draft first",
  saved: "Save the drawing first",
  drawing: "Open a drawing first",
};

// Shortcuts that aren't a single command: described here.
const KEY_TEXT: Partial<Record<ShortcutId, string>> = {
  switchTab: "Switch to tab 1–9",
  palette: "Command palette (nothing selected)",
  align: "Align left / right / top / bottom",
  quickAdd: "Add a connected copy on that side",
  quickAddCopy: "Add a plain copy on that side",
  quickNext: "Select the next connected shape",
};

function shortcutRows(): { keys: string; text: string }[] {
  return (Object.keys(SHORTCUTS) as ShortcutId[]).map((id) => {
    const c = COMMANDS.find((x) => x.shortcut === id);
    return { keys: formatShortcut(SHORTCUTS[id]), text: KEY_TEXT[id] ?? c?.title.replace(/…$/, "") ?? id };
  });
}

function matches(t: HelpTopic, q: string): number | null {
  // Commands of a topic count too: "fold" finds Zones.
  const cmds = (t.commands ?? []).filter(hasCommand).map((id) => `${command(id).title} ${command(id).keywords ?? ""}`).join(" ");
  const own = COMMANDS.filter((c) => c.help === t.id).map((c) => c.title).join(" ");
  return fuzzyScore(q.replace(/\b(how|do|i|can|to|a|the|what|is|my)\b/gi, " "), `${t.title} ${t.title} ${t.keywords ?? ""} ${t.summary} ${cmds} ${own}`);
}

export function HelpCenter({ topic, onClose, onRun, onOpenExcalidraw }: Props) {
  const topics = useMemo(() => helpTopics(), []);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(() => (topic && topics.some((t) => t.id === topic) ? topic : "getting-started"));
  const box = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    searchRef.current?.focus();
  }, []);
  useEffect(() => {
    box.current?.querySelector(".md-help-body")?.scrollTo(0, 0);
  }, [current]);

  const found = useMemo(() => {
    if (!query.trim()) return null;
    return topics
      .map((t) => ({ t, s: matches(t, query) }))
      .filter((x): x is { t: HelpTopic; s: number } => x.s !== null)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.t);
  }, [query, topics]);
  const list = found ?? topics;
  const shown = (found && found.length && !found.some((t) => t.id === current) ? found[0] : topics.find((t) => t.id === current)) ?? topics[0];
  const sel = getUiState().selection;

  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        tabIndex={-1}
        className="md-modal md-help"
        role="dialog"
        aria-modal="true"
        aria-label="Help Center"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          } else if (e.key === "Enter" && found?.length && e.target === searchRef.current) {
            setCurrent(found[0].id);
          }
        }}
      >
        <h2>
          Help Center <span className="md-help-version" data-md-version={APP_VERSION}>mydraw {APP_VERSION_LABEL}</span>
        </h2>
        <input ref={searchRef} className="md-help-search" type="search" placeholder="Search help: “zones”, “how do I export a PDF”…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="md-help-cols">
          <nav className="md-help-nav" aria-label="Help topics">
            {found && !found.length && <p className="md-help-none">No topic matches. Try the command palette: it searches every command.</p>}
            {HELP_GROUPS.map((g) => {
              const inGroup = list.filter((t) => t.group === g);
              if (!inGroup.length) return null;
              return (
                <div key={g} className="md-help-group">
                  <div className="md-help-group-title">{g}</div>
                  {inGroup.map((t) => (
                    <button key={t.id} type="button" className={`md-help-topic-link${t.id === shown.id ? " on" : ""}`} data-topic={t.id} onClick={() => setCurrent(t.id)}>
                      {t.title}
                    </button>
                  ))}
                </div>
              );
            })}
          </nav>
          <article className="md-help-body md-help-section" data-help={shown.id}>
            <h3>{shown.title}</h3>
            <p className="md-help-summary">{shown.summary}</p>
            {shown.steps.length > 0 && (
              <ul className="md-help-steps">
                {shown.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
            {shown.id === "shortcuts" && (
              <table className="md-help-keys">
                <tbody>
                  {shortcutRows().map((r) => (
                    <tr key={r.keys}>
                      <td>
                        <kbd>{r.keys}</kbd>
                      </td>
                      <td>{r.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {(shown.commands ?? []).filter(hasCommand).length > 0 && (
              <div className="md-help-try">
                <div className="md-help-try-title">Try it</div>
                {(shown.commands ?? []).filter(hasCommand).map((id) => {
                  const c = command(id);
                  const ok = needMet(c.needs, sel);
                  return (
                    <button key={id} type="button" className="md-help-try-btn" data-cmd={id} disabled={!ok} title={ok ? c.description : NEED_HINT[c.needs!]} onClick={() => onRun(id)}>
                      <span>{c.title}</span>
                      {c.shortcut && <kbd>{formatShortcut(SHORTCUTS[c.shortcut])}</kbd>}
                      {!ok && <span className="md-help-try-need">{NEED_HINT[c.needs!]}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </article>
        </div>
        <div className="md-modal-actions">
          <button type="button" className="md-help-link" onClick={onOpenExcalidraw}>
            Drawing tool shortcuts…
          </button>
          <button type="button" onClick={() => onRun("help.tour")}>
            Take the tour
          </button>
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
