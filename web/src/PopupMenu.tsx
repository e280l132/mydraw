// A small right-click menu for mydraw's own UI (tabs, pages, layers): rows at the pointer,
// ↑↓ Enter to choose, Esc or a click elsewhere to close. Looks like the canvas menu (.context-menu
// rows), which is Excalidraw's.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type PopupRow = { label: string; run(): void; disabled?: boolean; hint?: string; danger?: boolean } | "sep";

interface Props {
  x: number;
  y: number;
  rows: PopupRow[];
  /** For tests and styling ("tab", "page", "layer"). */
  kind: string;
  onClose(): void;
}

export function PopupMenu({ x, y, rows, kind, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const live = rows.map((r, i) => (r !== "sep" && !r.disabled ? i : -1)).filter((i) => i >= 0);
  const [cursor, setCursor] = useState(-1);

  // Keep it on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 8), top: Math.min(y, window.innerHeight - r.height - 8) });
  }, [x, y]);

  useEffect(() => {
    ref.current?.focus();
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const blur = () => onClose();
    window.addEventListener("mousedown", away, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("blur", blur);
    };
  }, [onClose]);

  const choose = (i: number) => {
    const r = rows[i];
    if (!r || r === "sep" || r.disabled) return;
    onClose();
    setTimeout(() => r.run(), 0);
  };

  return createPortal(
    <div
      ref={ref}
      tabIndex={-1}
      className="md-popup-menu"
      data-popup={kind}
      role="menu"
      style={pos}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const at = live.indexOf(cursor);
          const next = e.key === "ArrowDown" ? live[(at + 1) % live.length] : live[(at - 1 + live.length) % live.length];
          setCursor(next ?? -1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          choose(cursor);
        }
      }}
    >
      {rows.map((r, i) =>
        r === "sep" ? (
          <div key={i} className="md-popup-sep" role="separator" />
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={`md-popup-item${i === cursor ? " on" : ""}${r.danger ? " danger" : ""}`}
            disabled={r.disabled}
            onMouseEnter={() => setCursor(i)}
            onClick={() => choose(i)}
          >
            <span>{r.label}</span>
            {r.hint && <span className="md-popup-hint">{r.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
