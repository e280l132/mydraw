// Page navigator (⌥⌘P): the drawing's frames as pages. Click to zoom, double-click to rename,
// arrows to reorder (exports and slides follow this order), + to add a page.
import { useEffect, useReducer, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { listFrames } from "./exportImage";
import { addPage, deletePage, movePage, renamePage, selectPageContents, zoomToPage } from "./pages";
import { PopupMenu, type PopupRow } from "./PopupMenu";
import { openHelp } from "./helpEvent";
import { usePageThumbs } from "./pageThumbs";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  onClose(): void;
}

export function PagesPanel({ api, onClose }: Props) {
  const [tick, refresh] = useReducer((n: number) => n + 1, 0);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    refresh();
    if (!api) return;
    let timer: number | undefined;
    // Frames change rarely; redraw at most every 150 ms while the scene changes.
    const off = api.onChange(() => {
      if (timer === undefined) timer = window.setTimeout(() => ((timer = undefined), refresh()), 150);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [api]);
  useEffect(() => input.current?.select(), [editing]);

  const frames = api ? listFrames(api) : [];
  const selected = api?.getAppState().selectedElementIds ?? {};
  const thumbs = usePageThumbs(api, frames.map((f) => f.id), tick);

  const commit = () => {
    // Escape unmounts the focused input, which fires onBlur: don't save then.
    if (api && editing && !cancelled.current) renamePage(api, editing, draft);
    cancelled.current = false;
    setEditing(null);
  };

  return (
    <aside className="md-pages" aria-label="Pages">
      <div className="md-panel-head">
        <span className="md-panel-title">Pages</span>
        <div className="md-panel-actions">
          <button className="md-icon-btn" title="Add page" aria-label="Add page" disabled={!api} onClick={() => api && addPage(api)}>
            +
          </button>
          <button className="md-icon-btn md-panel-help" title="How pages work" aria-label="Help about pages" onClick={() => openHelp("pages")}>
            ?
          </button>
          <button className="md-icon-btn" title="Close" aria-label="Close pages" onClick={onClose}>
            ×
          </button>
        </div>
      </div>
      <div className="md-pages-list">
        {frames.map((f, i) => (
          <div
            key={f.id}
            className={`md-page${selected[f.id] ? " on" : ""}`}
            data-page={f.id}
            title="Click to go to this page, double-click its name to rename, right-click for more"
            onClick={() => api && zoomToPage(api, f.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ id: f.id, x: e.clientX, y: e.clientY });
            }}
          >
            <span className="md-page-num">{i + 1}</span>
            {editing === f.id ? (
              <input
                ref={input}
                className="md-page-edit"
                value={draft}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commit();
                  else if (e.key === "Escape") {
                    cancelled.current = true;
                    setEditing(null);
                  }
                  e.stopPropagation();
                }}
              />
            ) : (
              <span
                className="md-page-name"
                title="Click to go to this page, double-click to rename"
                onDoubleClick={() => {
                  setEditing(f.id);
                  setDraft(f.name);
                }}
              >
                {f.name}
              </span>
            )}
            <span className="md-page-actions">
              <button
                aria-label={`Move ${f.name} up`}
                title="Move up"
                disabled={i === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  api && movePage(api, f.id, -1);
                }}
              >
                ↑
              </button>
              <button
                aria-label={`Move ${f.name} down`}
                title="Move down"
                disabled={i === frames.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  api && movePage(api, f.id, 1);
                }}
              >
                ↓
              </button>
            </span>
            <div className="md-page-thumb" aria-hidden="true">
              {thumbs[f.id] ? <img src={thumbs[f.id]} alt="" draggable={false} /> : null}
            </div>
          </div>
        ))}
        {!frames.length && (
          <div className="md-pages-empty">
            No pages yet. A page is a frame; press <b>+</b> to add one, or use the frame tool (F).
          </div>
        )}
      </div>
      {menu && api && (() => {
        const i = frames.findIndex((f) => f.id === menu.id);
        const f = frames[i];
        if (!f) return null;
        const rows: PopupRow[] = [
          { label: "Go to page", run: () => zoomToPage(api, f.id) },
          { label: "Rename…", run: () => (setEditing(f.id), setDraft(f.name)) },
          { label: "Select page contents", run: () => void selectPageContents(api, f.id) },
          "sep",
          { label: "Move up", disabled: i === 0, run: () => movePage(api, f.id, -1) },
          { label: "Move down", disabled: i === frames.length - 1, run: () => movePage(api, f.id, 1) },
          { label: "Add page", run: () => void addPage(api) },
          "sep",
          { label: "Delete page and its contents", danger: true, run: () => deletePage(api, f.id) },
        ];
        return <PopupMenu kind="page" x={menu.x} y={menu.y} rows={rows} onClose={() => setMenu(null)} />;
      })()}
    </aside>
  );
}
