// Layers panel: a floating window (⇧⌥⌘L, View menu, palette) listing the
// drawing's layers top first: eye (show / hide), lock, name (click = active layer, where new shapes
// land; double-click = rename), element count, delete. Drag a row to reorder (the drawing is stacked
// again in layer order). + New layer, Move selection here, and tag chips that filter the canvas.
// Layer changes are saved in the drawing and are not part of undo. Model: shared/layers.ts;
// scene side: web/src/layerOps.ts.
import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { allTags, DEFAULT_LAYER_ID, layerCounts } from "../../shared/layers";
import { LAYERS_EVENT } from "./drawingMeta";
import { addLayer, deleteLayer, layerView, moveToLayer, onLayersChange, patchLayer, reorderLayer, setActiveLayer, setTagFilter } from "./layerOps";
import { selectInApp } from "./selectOps";
import { PopupMenu, type PopupRow } from "./PopupMenu";
import { openHelp } from "./helpEvent";

interface Props {
  getApi(): ExcalidrawImperativeAPI | undefined;
  onClose(): void;
  onToast(msg: string, warn?: boolean): void;
}

const POS_KEY = "mydraw.layersPanelPos";

function savedPos(): { left: number; top: number } | null {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as { left: number; top: number } | null;
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) return { left: Math.min(Math.max(0, p.left), window.innerWidth - 120), top: Math.min(Math.max(0, p.top), window.innerHeight - 60) };
  } catch {
    // ignore
  }
  return null;
}

const EyeIcon = ({ on }: { on: boolean }) => (
  <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
    <path d="M1.5 10s3-5.5 8.5-5.5S18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" fill="none" stroke="currentColor" strokeWidth="1.6" />
    {on ? <circle cx="10" cy="10" r="2.6" fill="currentColor" /> : <path d="M3 17L17 3" stroke="currentColor" strokeWidth="1.8" />}
  </svg>
);
const LockIcon = ({ on }: { on: boolean }) => (
  <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true">
    <rect x="4" y="9" width="12" height="8.5" rx="1.5" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" />
    <path d={on ? "M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" : "M6.5 9V6.5a3.5 3.5 0 0 1 6.8-1.2"} fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export function LayersPanel({ getApi, onClose, onToast }: Props) {
  const [, setTick] = useState(0);
  const [pos, setPos] = useState(savedPos);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const api = getApi();

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    const offLayers = onLayersChange(bump);
    window.addEventListener(LAYERS_EVENT, bump);
    let raf = 0;
    const offScene = api?.onChange(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(bump);
    });
    return () => {
      offLayers();
      window.removeEventListener(LAYERS_EVENT, bump);
      offScene?.();
      cancelAnimationFrame(raf);
    };
  }, [api]);

  if (!api) return null;
  const view = layerView(api);
  const scene = api.getSceneElements();
  const counts = layerCounts(scene as never, view.layers);
  const tags = allTags(scene as never);
  const selected = Object.keys(api.getAppState().selectedElementIds).filter((id) => api.getAppState().selectedElementIds[id]);
  const top = [...view.layers].reverse();

  const run = (fn: () => string | void) => {
    try {
      const msg = fn();
      if (msg) onToast(msg);
      setTick((t) => t + 1);
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), true);
    }
  };

  const onHeadDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    const mv = (ev: PointerEvent) => setPos({ left: ev.clientX - dx, top: ev.clientY - dy });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(POS_KEY, JSON.stringify({ left: ev.clientX - dx, top: ev.clientY - dy }));
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  /** Drop at row `i` of the top-first list. */
  const drop = (i: number) => {
    const id = dragging;
    setDragging(null);
    setOver(null);
    if (!id) return;
    const bottomIndex = view.layers.length - 1 - i;
    run(() => {
      reorderLayer(api, id, bottomIndex);
    });
  };

  const selectLayer = (id: string) => selectInApp(api, scene.filter((e) => ((e.customData?.mydrawLayer as string | undefined) ?? DEFAULT_LAYER_ID) === id || (id === DEFAULT_LAYER_ID && !view.layers.some((x) => x.id === e.customData?.mydrawLayer))).map((e) => e.id));
  const removeLayer = (id: string) => run(() => `Layer “${view.layers.find((x) => x.id === id)?.name}” deleted: ${deleteLayer(api, id)} element(s) moved to ${view.layers.find((x) => x.id === DEFAULT_LAYER_ID)?.name ?? "the default layer"}`);
  const menuRows = (l: (typeof top)[number]): PopupRow[] => [
    { label: "Make active", hint: "new shapes go here", disabled: l.id === view.active, run: () => run(() => void setActiveLayer(api, l.id)) },
    { label: "Rename…", run: () => setRenaming(l.id) },
    "sep",
    { label: l.visible ? "Hide" : "Show", run: () => run(() => void patchLayer(api, l.id, { visible: !l.visible })) },
    { label: l.locked ? "Unlock" : "Lock", run: () => run(() => void patchLayer(api, l.id, { locked: !l.locked })) },
    "sep",
    { label: "Select contents", disabled: !counts[l.id] || !l.visible || l.locked, run: () => run(() => selectLayer(l.id)) },
    { label: "Move selection here", disabled: !selected.length, run: () => run(() => `${moveToLayer(api, l.id, selected)} element(s) moved to “${l.name}”`) },
    "sep",
    { label: "Delete layer", hint: "its shapes stay", danger: true, disabled: l.id === DEFAULT_LAYER_ID, run: () => removeLayer(l.id) },
  ];

  return (
    <div className="md-flows md-layers" role="dialog" aria-label="Layers" style={pos ? { left: pos.left, top: pos.top } : { right: 16, top: 160 }} onKeyDown={(e) => e.stopPropagation()}>
      <div className="md-flows-head md-layers-head" onPointerDown={onHeadDown}>
        <span>Layers</span>
        <span className="md-flows-headbtns">
          <button type="button" className="md-minimap-close md-panel-help" aria-label="Help about layers" title="How layers and tags work" onClick={() => openHelp("layers")}>
            ?
          </button>
          <button type="button" className="md-minimap-close md-layers-close" aria-label="Close layers" title="Close" onClick={onClose}>
            ×
          </button>
        </span>
      </div>
      <ul className="md-layers-list">
        {top.map((l, i) => (
          <li
            key={l.id}
            className={`md-layer-row${l.id === view.active ? " on" : ""}${over === i ? " drop" : ""}${l.visible ? "" : " hidden"}`}
            data-layer={l.id}
            title="Right-click for more"
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ id: l.id, x: e.clientX, y: e.clientY });
            }}
            draggable={renaming !== l.id}
            onDragStart={(e) => {
              setDragging(l.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", l.id);
            }}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              setOver(i);
            }}
            onDragLeave={() => setOver((o) => (o === i ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              drop(i);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
          >
            <button type="button" className="md-layer-eye" aria-pressed={l.visible} title={l.visible ? "Hide this layer" : "Show this layer"} onClick={() => run(() => void patchLayer(api, l.id, { visible: !l.visible }))}>
              <EyeIcon on={l.visible} />
            </button>
            <button type="button" className="md-layer-lock" aria-pressed={l.locked} title={l.locked ? "Unlock: its shapes can be selected again" : "Lock: shown, but its shapes can't be selected"} onClick={() => run(() => void patchLayer(api, l.id, { locked: !l.locked }))}>
              <LockIcon on={l.locked} />
            </button>
            {renaming === l.id ? (
              <input
                className="md-layer-rename"
                defaultValue={l.name}
                autoFocus
                onFocus={(e) => e.target.select()}
                onBlur={(e) => {
                  setRenaming(null);
                  if (e.target.value.trim() && e.target.value.trim() !== l.name) run(() => void patchLayer(api, l.id, { name: e.target.value }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <button type="button" className="md-layer-name" title="Click: new shapes go in this layer · double-click: rename" onClick={() => run(() => void setActiveLayer(api, l.id))} onDoubleClick={() => setRenaming(l.id)}>
                {l.name}
              </button>
            )}
            <button type="button" className="md-layer-count" title="Select what is in this layer" disabled={!counts[l.id] || !l.visible || l.locked} onClick={() => run(() => selectLayer(l.id))}>
              {counts[l.id] ?? 0}
            </button>
            {l.id !== DEFAULT_LAYER_ID ? (
              <button type="button" className="md-layer-delete" title="Delete this layer (its shapes move to the default layer)" onClick={() => removeLayer(l.id)}>
                ×
              </button>
            ) : (
              <span className="md-layer-delete-gap" />
            )}
          </li>
        ))}
      </ul>
      <div className="md-flows-bar">
        <button type="button" className="md-brush-chip md-layers-new" title="Add a layer on top; new shapes go in it" onClick={() => run(() => `New layer “${addLayer(api).name}”: new shapes go in it`)}>
          + New layer
        </button>
        <button
          type="button"
          className="md-brush-chip md-layers-move"
          disabled={!selected.length}
          title="Put the selected shapes in the active layer"
          onClick={() => run(() => `${moveToLayer(api, view.active, selected)} element(s) moved to “${view.layers.find((l) => l.id === view.active)?.name}”`)}
        >
          Move selection here
        </button>
      </div>
      <div className="md-layers-tags">
        <span className="md-layers-tagtitle">Tags</span>
        {!tags.length && <span className="md-layers-notags">None yet: add tags in the panel's Properties</span>}
        {tags.map((t) => {
          const on = view.tagFilter.some((f) => f.toLowerCase() === t.tag.toLowerCase());
          return (
            <button
              key={t.tag}
              type="button"
              className={`md-tag-chip md-layers-tag${on ? " on" : ""}`}
              data-tag={t.tag}
              aria-pressed={on}
              title={on ? "Stop filtering by this tag" : "Show only elements with this tag"}
              onClick={() => run(() => setTagFilter(api, on ? view.tagFilter.filter((f) => f.toLowerCase() !== t.tag.toLowerCase()) : [...view.tagFilter, t.tag]))}
            >
              {t.tag} <small>{t.count}</small>
            </button>
          );
        })}
        {view.tagFilter.length > 0 && (
          <button type="button" className="md-brush-chip md-layers-tagclear" onClick={() => run(() => setTagFilter(api, []))}>
            Show all
          </button>
        )}
      </div>
      {menu && top.find((l) => l.id === menu.id) && <PopupMenu kind="layer" x={menu.x} y={menu.y} rows={menuRows(top.find((l) => l.id === menu.id)!)} onClose={() => setMenu(null)} />}
      <p className="md-layers-note">Layer changes are saved with the drawing; they are not undone with ⌘Z.</p>
    </div>
  );
}
