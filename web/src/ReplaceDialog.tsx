// "Replace with…" (right-click, palette): pick a shape, a drawn shape or a stencil; the selected
// shapes and icons become it, keeping labels, properties, zone and arrows (web/src/replaceShape.ts).
import { useMemo, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { libraryFileUrl, searchItems, type LibraryIndex } from "../../shared/library";
import type { IconSketch } from "../../shared/iconSketch";
import type { CaptionPrefs } from "./library/captionFont";
import { REPLACE_SHAPES, replaceUnits, type ReplaceWith } from "./replaceShape";
import { selectedIds } from "./uiActions";

interface Props {
  api: ExcalidrawImperativeAPI;
  library: LibraryIndex | null;
  sketch: IconSketch | null;
  captionPrefs: CaptionPrefs | null;
  onClose(): void;
  onDone(message: string, error?: boolean): void;
}



const MAX = 48;

export function ReplaceDialog({ api, library, sketch, captionPrefs, onClose, onDone }: Props) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const icons = useMemo(() => (library?.items ?? []).filter((i) => i.kind === "svg" || i.kind === "png"), [library]);
  const results = useMemo(() => (query.trim() ? searchItems(icons, query, MAX) : icons.slice(0, MAX)), [icons, query]);
  const run = async (w: ReplaceWith, what: string) => {
    setBusy(true);
    try {
      const r = await replaceUnits(api, selectedIds(api), w, { sketch, captionPrefs });
      if (!r.replaced.length) onDone("Select shapes or icons to replace (arrows, text and zones can't be)", true);
      else onDone(`Replaced ${r.replaced.length} with ${what}${r.skipped ? ` (${r.skipped} not replaceable)` : ""}; arrows kept. Undo to go back.`);
      onClose();
    } catch (e) {
      onDone(`Could not replace: ${e instanceof Error ? e.message : String(e)}`, true);
      setBusy(false);
    }
  };
  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="md-modal md-replace" role="dialog" aria-label="Replace with" onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}>
        <h2>Replace with…</h2>
        <p className="md-import-hint">The selected shapes and icons become this, in the same place, with their labels, properties and arrows.</p>
        <div className="md-replace-shapes" role="group" aria-label="Shapes">
          {REPLACE_SHAPES.map(([id, label]) => (
            <button key={id} type="button" className="md-replace-shape" data-shape={id} disabled={busy} onClick={() => void run({ shape: id }, label.toLowerCase())}>
              {label}
            </button>
          ))}
        </div>
        <input className="md-replace-search" placeholder="Search icons (ec2, router, firewall…)" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="md-replace-icons" role="listbox">
          {results.map((item) => (
            <button key={item.id} type="button" className="md-replace-icon" data-stencil={item.id} title={`${item.name} (${item.collection})`} disabled={busy} onClick={() => void run({ stencil: item }, item.name)}>
              <img src={`${libraryFileUrl(item.file)}?v=${item.mtime}`} alt="" draggable={false} />
              <span>{item.name}</span>
            </button>
          ))}
          {!results.length && <div className="md-hist-empty">No icons match. Icon packs… in the Stencils panel adds more.</div>}
        </div>
        <div className="md-modal-actions">
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
