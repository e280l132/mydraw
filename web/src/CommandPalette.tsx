// Command palette (⌘K / ⇧⌘P): fuzzy search over every action, stencil, theme, style preset,
// template, export format, tab, frame and help topic. Excalidraw 0.18.1 doesn't export its
// CommandPalette (and never renders it in our app), so custom items aren't possible there; this one
// is ours. With nothing typed it shows what you ran lately and what fits the selection.
import { useEffect, useMemo, useRef, useState } from "react";
import { fuzzyRank } from "../../shared/fuzzy";
import { needMet, type CommandNeed } from "../../shared/commands";
import { getUiState } from "./uiStateStore";

export interface PaletteItem {
  id: string;
  title: string;
  /** Group label, shown on the right. */
  category: string;
  /** Extra words to match (not shown). */
  keywords?: string;
  /** Shown dimmed after the title (shortcut, path, …). */
  hint?: string;
  /** What it does: shown under the list for the highlighted row. */
  description?: string;
  /** The registry command (shared/commands.ts) it runs. */
  cmdId?: string;
  /** What it needs selected: rows that fit the selection are suggested. */
  needs?: CommandNeed;
  run(): void | Promise<void>;
}

interface Props {
  items: PaletteItem[];
  /** Typed in when it opens ("Template: "). */
  initialQuery?: string;
  onClose(): void;
}

const MAX_SHOWN = 40;
const RECENT_KEY = "mydraw.paletteRecent";
const MAX_RECENT = 6;
const MAX_SUGGESTED = 8;
/** Needs that say something about what is selected (the more specific, the earlier). */
const SPECIFIC: CommandNeed[] = ["table", "lane", "zone", "instance", "picture", "strokes", "pair", "three", "two", "text", "selection"];

const readRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** The rows shown with nothing typed: Recent, then For this selection, then the rest, with a heading before each group. */
function startRows(items: readonly PaletteItem[]): { item: PaletteItem; group?: string }[] {
  const byId = new Map(items.map((i) => [i.cmdId ?? i.title, i]));
  const recent = readRecent().map((id) => byId.get(id)).filter((i): i is PaletteItem => !!i).slice(0, MAX_RECENT);
  const used = new Set(recent);
  const sel = getUiState().selection;
  const suggested = sel.count
    ? SPECIFIC.flatMap((need) => items.filter((i) => i.needs === need && !used.has(i) && needMet(need, sel))).slice(0, MAX_SUGGESTED)
    : [];
  for (const i of suggested) used.add(i);
  const rest = items.filter((i) => !used.has(i) && i.cmdId && !i.needs).slice(0, Math.max(0, MAX_SHOWN - recent.length - suggested.length));
  const out: { item: PaletteItem; group?: string }[] = [];
  recent.forEach((item, i) => out.push({ item, group: i === 0 ? "Recent" : undefined }));
  suggested.forEach((item, i) => out.push({ item, group: i === 0 ? "For this selection" : undefined }));
  rest.forEach((item, i) => out.push({ item, group: i === 0 ? "All commands" : undefined }));
  return out;
}

export function CommandPalette({ items, initialQuery = "", onClose }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const shown = useMemo(
    () => (query.trim() ? fuzzyRank(items, query, (i) => `${i.title} ${i.category} ${i.keywords ?? ""}`, MAX_SHOWN).map((item) => ({ item, group: undefined as string | undefined })) : startRows(items)),
    [items, query],
  );
  useEffect(() => setCursor(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(".md-pal-item.on")?.scrollIntoView({ block: "nearest" });
  }, [cursor, shown]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    const id = item.cmdId ?? item.title;
    if (!/^(Go to|Switch to)/.test(item.title)) localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((r) => r !== id)].slice(0, MAX_RECENT * 2)));
    onClose();
    // After the palette is gone, so dialogs and focus changes the action causes aren't undone by it.
    setTimeout(() => void item.run(), 0);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, Math.max(shown.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(shown[cursor]?.item);
    }
  };

  const current = shown[cursor]?.item;
  return (
    <div className="md-modal-backdrop md-pal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="md-pal" role="dialog" aria-label="Command palette" onKeyDown={onKeyDown}>
        <input
          className="md-pal-input"
          autoFocus
          spellCheck={false}
          placeholder="Type a command, stencil, theme, template, or a question (“how do I…”)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        />
        <div className="md-pal-list" ref={listRef} role="listbox">
          {shown.map(({ item, group }, i) => (
            <div key={item.id}>
              {group && <div className="md-pal-group">{group}</div>}
              <div
                role="option"
                aria-selected={i === cursor}
                data-cmd={item.cmdId}
                className={`md-pal-item${i === cursor ? " on" : ""}`}
                onMouseMove={() => setCursor(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(item);
                }}
              >
                <span className="md-pal-title">
                  {item.title}
                  {item.hint && <span className="md-pal-hint">{item.hint}</span>}
                </span>
                <span className="md-pal-cat">{item.category}</span>
              </div>
            </div>
          ))}
          {!shown.length && <div className="md-pal-empty">Nothing matches “{query}”. Try fewer words, or F1 for help.</div>}
        </div>
        <div className="md-pal-foot">
          {current?.description ? <span className="md-pal-desc">{current.description}</span> : <span>↑↓ choose · Enter run · Esc close</span>}
        </div>
      </div>
    </div>
  );
}
