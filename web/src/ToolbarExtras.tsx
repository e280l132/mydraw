// mydraw's own tools in Excalidraw's shape toolbar (after its shapes, before the extra-tools "⋯"):
// Table (with a rows × columns picker) and Zone (pick a kind, then drag a box).
// Excalidraw has no API for toolbar items: a host element is put before
// `.App-toolbar__extra-tools-trigger` (each tab's toolbar) and kept there by a MutationObserver;
// the buttons are rendered into it with a portal. See EXCALIDRAW-UPGRADE.md.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MenuCommand } from "../../shared/types";
import { HAND_ZONE_KINDS } from "../../shared/zoneMembership";
import { ZONE_KIND_STYLES, type ZoneKind } from "../../shared/zoneKinds";
import { ZONE_TOOL_EVENT, zoneToolKind } from "./zoneDraw";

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
  const [zonePicker, setZonePicker] = useState(false);
  const [armed, setArmed] = useState<string | null>(zoneToolKind);
  const btn = useRef<HTMLButtonElement>(null);
  const zoneBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const on = (e: Event) => setArmed((e as CustomEvent<string | null>).detail);
    window.addEventListener(ZONE_TOOL_EVENT, on);
    return () => window.removeEventListener(ZONE_TOOL_EVENT, on);
  }, []);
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
      <button
        ref={zoneBtn}
        type="button"
        className={`ToolIcon_type_button ToolIcon md-tb-btn md-tb-zone${zonePicker || armed ? " md-tb-on" : ""}`}
        data-md-tool="zone"
        title="Zone: VPC, subnet, network, cluster… (drag a box; shapes inside join it)"
        aria-label="Zone"
        aria-expanded={zonePicker}
        onClick={() => setZonePicker((p) => !p)}
      >
        <div className="ToolIcon__icon">
          <Icon>
            <rect x="3.5" y="5.5" width="17" height="14" rx="2" strokeDasharray="3 2" />
            <path d="M3.5 9.5h7" />
            <rect x="8" y="12" width="4" height="4" rx="0.8" />
            <rect x="14" y="12" width="4" height="4" rx="0.8" />
          </Icon>
        </div>
      </button>
      {zonePicker && <ZonePicker anchor={zoneBtn.current} onClose={() => setZonePicker(false)} onPick={(kind) => onCommand({ type: "drawZone", kind })} />}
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

/** Zone kinds to draw (each with its colour), most used first. */
function ZonePicker({ anchor, onClose, onPick }: { anchor: HTMLElement | null; onClose(): void; onPick(kind: string): void }) {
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
  const style = box ? { left: Math.max(8, box.left + box.width / 2 - 110), top: box.bottom + 8 } : { left: 100, top: 80 };
  return createPortal(
    <div ref={ref} className="md-zone-picker" style={style} role="menu" aria-label="Draw a zone">
      <div className="md-zone-picker-head">Draw a zone</div>
      {HAND_ZONE_KINDS.map((k) => {
        const look = ZONE_KIND_STYLES[k.kind as ZoneKind];
        return (
          <button
            type="button"
            role="menuitem"
            key={k.kind}
            className="md-zone-picker-item"
            data-zone-kind={k.kind}
            title={look.about}
            onClick={() => {
              onPick(k.kind);
              onClose();
            }}
          >
            <span className="md-zone-swatch" style={{ borderColor: look.stroke, background: look.fill === "transparent" ? "transparent" : look.fill, borderStyle: look.style }} />
            {k.label}
          </button>
        );
      })}
      <div className="md-zone-picker-foot">Drag a box on the canvas; shapes inside it join the zone. Click a zone's title to select it.</div>
    </div>,
    document.body,
  );
}
