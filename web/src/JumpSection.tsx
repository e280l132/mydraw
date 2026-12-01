// Line jumps section of the style panel (plan-upgrades item 26): None / Arc / Gap + the sliders button,
// whose popover sets the jump size. Shown when arrows or lines are selected; with nothing selected it
// sets the jump new arrows and lines get (localStorage mydraw.newJump). One undo step per change; the
// size slider previews quietly and commits once on release (JumpSession).
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { JUMP_SIZE_DEFAULT, JUMP_SIZE_MAX, JUMP_SIZE_MIN, jumpable, type Jump, type JumpStyle } from "../../shared/lineJumps";
import { MorePopover } from "./MorePopover";
import { SlidersIcon } from "./FineTune";
import { applyJump, commonJump, jumpTargets, JumpSession, newArrowJump, NEW_JUMP_EVENT, type JumpChange } from "./jumpOps";
import { getJumps, JUMPS_EVENT } from "./drawingMeta";
import { setJumpsEverywhere } from "./autoJumps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** App's tick: bumped when the selection or a selected element changes. */
  tick: number;
  onToast(msg: string, isError?: boolean): void;
}

const Svg = ({ children }: { children: ReactElement | ReactElement[] }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const JUMP_ICONS: Record<"none" | JumpStyle, ReactElement> = {
  none: (
    <Svg>
      <path d="M12 3v18" opacity="0.45" />
      <path d="M3 12h18" />
    </Svg>
  ),
  arc: (
    <Svg>
      <path d="M12 3v18" opacity="0.45" />
      <path d="M3 12h5.5a3.5 3.5 0 0 1 7 0H21" />
    </Svg>
  ),
  gap: (
    <Svg>
      <path d="M12 3v18" opacity="0.45" />
      <path d="M3 12h5.5M15.5 12H21" />
    </Svg>
  ),
};

const LABELS: Record<"none" | JumpStyle, string> = { none: "No jumps", arc: "Arc: hop over lines below", gap: "Gap: break over lines below" };

export function JumpSection({ api, tick, onToast }: Props) {
  const [open, setOpen] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [newJump, setNewJump] = useState(newArrowJump);
  const [drag, setDrag] = useState<number | null>(null);
  const session = useRef<{ s: JumpSession | null; change: JumpChange } | null>(null);
  const [, force] = useState(0);

  useEffect(() => {
    const on = () => setNewJump(newArrowJump());
    const all = () => force((n) => n + 1);
    window.addEventListener(NEW_JUMP_EVENT, on);
    window.addEventListener(JUMPS_EVENT, all);
    return () => {
      window.removeEventListener(NEW_JUMP_EVENT, on);
      window.removeEventListener(JUMPS_EVENT, all);
    };
  }, []);

  if (!api) return null;
  void tick;
  const st = api.getAppState();
  const anySelected = Object.values(st.selectedElementIds).some(Boolean);
  const targets = jumpTargets(api);
  if (anySelected && !targets.length) return null;
  const forNew = !targets.length;
  const current: Jump | null | "mixed" = forNew ? newJump : commonJump(targets);
  const one = current === "mixed" ? null : current;
  const curved = targets.filter((e) => !jumpable(e as never)).length;

  const fail = (e: unknown) => onToast(e instanceof Error ? e.message : String(e), true);
  const run = (change: JumpChange) => {
    try {
      applyJump(api, change);
    } catch (e) {
      fail(e);
    }
    force((n) => n + 1);
  };
  const styleChange = (style: JumpStyle | null): JumpChange => (cur) => (style ? { style, size: cur?.size ?? JUMP_SIZE_DEFAULT } : null);
  const sizeChange = (size: number): JumpChange => (cur) => ({ style: cur?.style ?? (one?.style ?? "arc"), size });

  const slide = (size: number) => {
    setDrag(size);
    const change = sizeChange(size);
    if (forNew) {
      session.current = { s: null, change };
      return;
    }
    try {
      session.current ??= { s: new JumpSession(api, targets), change };
      session.current.change = change;
      session.current.s!.preview(change);
    } catch (e) {
      fail(e);
    }
  };
  const finish = () => {
    const cur = session.current;
    session.current = null;
    setDrag(null);
    if (!cur) return;
    try {
      if (cur.s) cur.s.commit(cur.change);
      else run(cur.change);
    } catch (e) {
      fail(e);
    }
    force((n) => n + 1);
  };

  // Line jumps at every crossing: a drawing setting (web/src/autoJumps.ts).
  const everywhere = getJumps(api);
  const setEverywhere = (j: Jump | null) => {
    try {
      setJumpsEverywhere(api, j);
    } catch (e) {
      fail(e);
    }
    force((n) => n + 1);
  };

  const pick = current === "mixed" ? "mixed" : (current?.style ?? "none");
  const size = drag ?? (one?.size ?? JUMP_SIZE_DEFAULT);
  const custom = one !== null && one.size !== JUMP_SIZE_DEFAULT;

  return (
    <fieldset className="md-style md-jump" data-md-section="jump" data-mode={forNew ? "new" : "selection"} data-jump={pick} onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Line jumps</span>
        {forNew && <span className="md-head-badge" title="Nothing selected: arrows and lines you draw next get this">New arrows</span>}
      </legend>
      <div className="buttonList md-jump-row" role="group" aria-label="Line jumps">
        {(["none", "arc", "gap"] as const).map((id) => (
          <button
            type="button"
            key={id}
            className={`md-jump-btn${pick === id ? " on" : ""}`}
            data-jump-style={id}
            title={LABELS[id]}
            aria-label={LABELS[id]}
            aria-pressed={pick === id}
            onClick={() => run(styleChange(id === "none" ? null : id))}
          >
            {JUMP_ICONS[id]}
          </button>
        ))}
        <button
          type="button"
          ref={moreBtn}
          className={`md-ft-btn md-more-btn md-jump-open${custom ? " active" : ""}${open ? " open" : ""}`}
          data-more-kind="jump"
          title={`Jump size${one ? `: ${one.size} px` : ""}…`}
          aria-label="Jump size"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <SlidersIcon />
        </button>
      </div>
      {open && (
        <MorePopover
          title="Line jumps"
          kind="jump"
          anchor={moreBtn.current}
          onClose={() => setOpen(false)}
          newShapes={
            forNew
              ? {
                  titleSuffix: "new arrows",
                  text: current ? "Nothing selected: arrows and lines you draw next jump over the ones below them." : "Nothing selected: a pick here becomes the jump of arrows you draw next.",
                  clearLabel: "No default",
                  onClear: current ? () => run(() => null) : undefined,
                }
              : null
          }
        >
          <div className="md-jump-size">
            <div className="md-shadow-slider-row">
              <span className="md-shadow-slider-label">Size</span>
              <input
                key={`size-${size}`}
                className="md-ft-num md-jump-num"
                type="number"
                min={JUMP_SIZE_MIN}
                max={JUMP_SIZE_MAX}
                step={1}
                defaultValue={size}
                aria-label="Jump size (px)"
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (!e.target.value.trim() || !Number.isFinite(v) || v === size) return;
                  run(sizeChange(Math.min(JUMP_SIZE_MAX, Math.max(JUMP_SIZE_MIN, v))));
                }}
              />
              <span className="md-shadow-unit">px</span>
            </div>
            <input
              type="range"
              className="md-ft-range md-jump-range"
              min={JUMP_SIZE_MIN}
              max={JUMP_SIZE_MAX}
              step={1}
              value={size}
              aria-label="Jump size"
              onChange={(e) => slide(Number(e.target.value))}
              onPointerUp={finish}
              onKeyUp={finish}
              onBlur={() => session.current && finish()}
            />
          </div>
          <div className="md-jump-all-box" data-everywhere={everywhere ? everywhere.style : "off"}>
            <label className="md-jump-all-label" title="Every arrow and line in this drawing jumps where it crosses one below it, also arrows added later. Saved in the drawing.">
              <input
                type="checkbox"
                className="md-jump-all"
                checked={!!everywhere}
                onChange={(e) => setEverywhere(e.target.checked ? { style: one?.style ?? "arc", size: one?.size ?? JUMP_SIZE_DEFAULT } : null)}
              />
              Every crossing in this drawing
            </label>
            {everywhere && (
              <div className="md-seg md-jump-all-styles" role="group" aria-label="Line jumps in this drawing">
                {(["arc", "gap"] as const).map((st) => (
                  <button type="button" key={st} className={`md-jump-all-style${everywhere.style === st ? " on" : ""}`} data-style={st} onClick={() => setEverywhere({ ...everywhere, style: st })}>
                    {st === "arc" ? "Arc" : "Gap"}
                  </button>
                ))}
                <input
                  key={`all-${everywhere.size}`}
                  className="md-ft-num md-jump-all-num"
                  type="number"
                  min={JUMP_SIZE_MIN}
                  max={JUMP_SIZE_MAX}
                  defaultValue={everywhere.size}
                  aria-label="Jump size in this drawing (px)"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  onBlur={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v === everywhere.size) return;
                    setEverywhere({ ...everywhere, size: Math.min(JUMP_SIZE_MAX, Math.max(JUMP_SIZE_MIN, v)) });
                  }}
                />
                <span className="md-shadow-unit">px</span>
              </div>
            )}
            {everywhere && <p className="md-jump-note">Arrows with their own pick keep it; None on an arrow keeps it from jumping.</p>}
          </div>
          <p className="md-jump-note">
            Only the arrow higher in the stacking order jumps; crossings near ends and bends are left alone.
            {curved > 0 && ` ${curved === targets.length ? "Curved arrows" : `${curved} curved`} don't jump.`}
          </p>
        </MorePopover>
      )}
    </fieldset>
  );
}
