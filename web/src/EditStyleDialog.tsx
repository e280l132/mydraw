// Edit style… dialog: one element's style as JSON (web/src/editStyle.ts). Apply validates like the
// agent's update_elements and is one undo step; errors stay in the dialog.
import { useMemo, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { El } from "./agent/sceneOps";
import { applyEditedStyle, STYLE_FIELDS, styleSnapshot } from "./editStyle";

interface Props {
  api: ExcalidrawImperativeAPI;
  element: El;
  onClose(): void;
  onDone(message: string): void;
}

export function EditStyleDialog({ api, element, onClose, onDone }: Props) {
  const before = useMemo(() => styleSnapshot(element), [element]);
  const [text, setText] = useState(() => JSON.stringify(before, null, 2));
  const [error, setError] = useState<string | null>(null);
  const apply = () => {
    const err = applyEditedStyle(api, element, before, text);
    if (err) return setError(err);
    onDone("Style applied. Undo to go back.");
    onClose();
  };
  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="md-modal md-edit-style"
        role="dialog"
        aria-label="Edit style"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) apply();
        }}
      >
        <h2>Edit style · {element.type}</h2>
        <p className="md-import-hint">
          Change any value and Apply. Colors as hex or names (navy, blue-600); null removes an effect. Fields: {STYLE_FIELDS.join(", ")}. Shadows, gradients and dash styles take preset names too (soft, sky, dash-dot).
        </p>
        <textarea className="md-import-text md-edit-style-text" autoFocus spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        {error && <div className="md-import-error">{error}</div>}
        <div className="md-modal-actions">
          <button onClick={() => setText(JSON.stringify(before, null, 2))}>Reset</button>
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Cancel</button>
          <button className="primary md-edit-style-apply" onClick={apply} title="⌘Enter">
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
