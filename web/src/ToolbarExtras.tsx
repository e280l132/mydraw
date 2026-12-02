// mydraw's own tools in Excalidraw's shape toolbar (after its shapes, before the extra-tools "⋯"):
// Table (with a rows × columns picker), Icons & stencils (the library panel) and Dimension line.
// Excalidraw has no API for toolbar items: a host element is put before
// `.App-toolbar__extra-tools-trigger` (each tab's toolbar) and kept there by a MutationObserver;
// the buttons are rendered into it with a portal. See EXCALIDRAW-UPGRADE.md.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MenuCommand } from "../../shared/types";

const HOST = "md-toolbar-extras";
const MAX = 10;

interface Props {
  root: HTMLElement | null;
  onCommand(cmd: MenuCommand): void;
}

/** Hosts in every toolbar under `root`, created where missing. */
function ensureHosts(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const trigger of root.querySelectorAll<HTMLElement>(".App-toolbar__extra-tools-trigger")) {
    // Order before the trigger: our host, our divider, then Excalidraw's "⋯".
    const parent = trigger.parentElement!;
    let divider = parent.querySelector<HTMLElement>(":scope > .md-toolbar-extras-divider");
    let host = parent.querySelector<HTMLElement>(`:scope > .${HOST}`);
    if (!host) {
      host = document.createElement("div");
      host.className = HOST;
    }
    if (!divider) {
      divider = document.createElement("div");
      divider.className = "App-toolbar__divider md-toolbar-extras-divider";
    }
    // Only move what is out of place (each move is a mutation the observer sees again).
    if (trigger.previousElementSibling !== divider) parent.insertBefore(divider, trigger);
    if (divider.previousElementSibling !== host) parent.insertBefore(host, divider);
    out.push(host);
  }
  return out;
}

export function ToolbarExtras({ root, onCommand }: Props) {
  const [hosts, setHosts] = useState<HTMLElement[]>([]);
  useEffect(() => {
    if (!root) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = ensureHosts(root);
        setHosts((prev) => (prev.length === next.length && prev.every((h, i) => h === next[i]) ? prev : next));
      });
    };
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, { childList: true, subtree: true });
    return () => {
      obs.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [root]);
  return <>{hosts.map((h, i) => createPortal(<Buttons onCommand={onCommand} />, h, `tb-${i}`))}</>;
}

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

function Buttons({ onCommand }: { onCommand(cmd: MenuCommand): void }) {
  const [picker, setPicker] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`ToolIcon_type_button ToolIcon md-tb-btn md-tb-table${picker ? " md-tb-on" : ""}`}
        data-md-tool="table"
        title="Table: pick rows × columns"
        aria-label="Table"
        aria-expanded={picker}
        onClick={() => setPicker((p) => !p)}
      >
        <div className="ToolIcon__icon">
          <Icon>
            <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
            <path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15M15 4.5v15" />
          </Icon>
        </div>
      </button>
      <button type="button" className="ToolIcon_type_button ToolIcon md-tb-btn" data-md-tool="stencils" title="Icons & stencils (AWS, Azure, GCP, Kubernetes, network…)" aria-label="Icons and stencils" onClick={() => onCommand({ type: "toggleStencils" })}>
        <div className="ToolIcon__icon">
          <Icon>
            <rect x="4" y="4" width="7" height="7" rx="1.5" />
            <circle cx="16.5" cy="7.5" r="3.5" />
            <path d="M7.5 13.5l3.5 6h-7z" />
            <rect x="13" y="13" width="7" height="7" rx="3.5" strokeDasharray="2 1.6" />
          </Icon>
        </div>
      </button>
      <button type="button" className="ToolIcon_type_button ToolIcon md-tb-btn" data-md-tool="dimension" title="Dimension line: draw a line that shows its length" aria-label="Dimension line" onClick={() => onCommand({ type: "dimensionLine" })}>
        <div className="ToolIcon__icon">
          <Icon>
            <path d="M4 7v10M20 7v10M4 12h16M7 9.5L4 12l3 2.5M17 9.5l3 2.5-3 2.5" />
          </Icon>
        </div>
      </button>
      {picker && <TablePicker anchor={btn.current} onClose={() => setPicker(false)} onPick={(rows, cols) => onCommand({ type: "insertTable", rows, cols })} />}
    </>
  );
}

/** Rows × columns grid (hover to size, click to insert), like a word processor's table button. */
function TablePicker({ anchor, onClose, onPick }: { anchor: HTMLElement | null; onClose(): void; onPick(rows: number, cols: number): void }) {
  const [hover, setHover] = useState({ r: 3, c: 3 });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);
  const box = anchor?.getBoundingClientRect();
  const style = box ? { left: Math.max(8, box.left + box.width / 2 - 120), top: box.bottom + 8 } : { left: 100, top: 80 };
  return createPortal(
    <div ref={ref} className="md-table-picker" style={style} role="dialog" aria-label="Insert table">
      <div className="md-table-picker-grid" onMouseLeave={() => setHover({ r: 3, c: 3 })}>
        {Array.from({ length: MAX }, (_, r) =>
          Array.from({ length: MAX }, (_, c) => (
            <button
              type="button"
              key={`${r}-${c}`}
              className={`md-table-picker-cell${r < hover.r && c < hover.c ? " on" : ""}`}
              data-r={r + 1}
              data-c={c + 1}
              aria-label={`${r + 1} × ${c + 1}`}
              onMouseEnter={() => setHover({ r: r + 1, c: c + 1 })}
              onClick={() => {
                onPick(r + 1, c + 1);
                onClose();
              }}
            />
          )),
        )}
      </div>
      <div className="md-table-picker-label">
        {hover.r} × {hover.c} table
      </div>
    </div>,
    document.body,
  );
}
