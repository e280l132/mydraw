// Components (plan-upgrades item 19): the Edit component banner and the double-click that opens it.
// Double-clicking an instance (not its text: that edits the instance's own label, an override)
// starts Edit component mode (web/src/componentOps.ts): the rest of the drawing dims, the instance's
// group is entered so a click picks one member, and the banner offers Done (save the definition, every
// instance follows, one undo step) or Cancel (the instance goes back as it was).
import { useEffect, useState } from "react";
import { viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { instanceRef, instancesOf, type CompEl } from "../../shared/components";
import { finishEdit, getEdit, onEditChange, startEdit } from "./componentOps";
import { editMaster } from "./masterSync";
import { MASTER_OF_KEY } from "../../shared/master";
import { getComponents } from "./drawingMeta";
import { elementAt } from "./library/pickColor";
import { Modal } from "./library/dialogs";

interface Props {
  tabId: string;
  getApi(): ExcalidrawImperativeAPI | undefined;
  onToast(msg: string, warn?: boolean): void;
}

export function ComponentEditBar({ tabId, getApi, onToast }: Props) {
  const [, setTick] = useState(0);
  useEffect(() => onEditChange(() => setTick((t) => t + 1)), []);

  // Double-click on an instance (capture phase, before Excalidraw enters the group).
  useEffect(() => {
    const onDouble = (e: MouseEvent) => {
      if (getEdit()) return;
      const target = e.target as Element | null;
      if (!target?.closest(`[data-md-tab="${tabId}"]`) || target.tagName !== "CANVAS") return;
      const api = getApi();
      if (!api) return;
      const p = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState());
      const hit = elementAt(api, p.x, p.y, { labels: true });
      if (hit && hit.customData?.[MASTER_OF_KEY] && instanceRef(hit as unknown as CompEl)) {
        // Master page (item 21): any part of the title block edits the master, fields shown.
        e.preventDefault();
        e.stopPropagation();
        const err = editMaster(tabId, api, hit.id);
        if (err) onToast(err, true);
        return;
      }
      if (!hit || hit.type === "text" || !instanceRef(hit as unknown as CompEl)) return;
      e.preventDefault();
      e.stopPropagation();
      const err = startEdit(tabId, api, hit.id);
      if (err) onToast(err, true);
    };
    window.addEventListener("dblclick", onDouble, true);
    return () => window.removeEventListener("dblclick", onDouble, true);
  }, [tabId, getApi, onToast]);

  const edit = getEdit();
  if (!edit || edit.tabId !== tabId) return null;
  const count = instancesOf(edit.api.getSceneElements() as unknown as CompEl[], getComponents(edit.api), edit.component).length;
  const end = (save: boolean) => {
    const r = finishEdit(save);
    onToast(r.message, !r.ok);
    document.querySelector<HTMLElement>(`[data-md-tab="${tabId}"] .excalidraw`)?.focus();
  };
  return (
    <div className="md-trace-hud md-comp-edit" data-component={edit.component} onPointerDown={(e) => e.stopPropagation()}>
      <span className="md-trace-title" title={edit.name}>
        Editing component “{edit.name}”
      </span>
      <span className="md-trace-count">
        {count} instance{count === 1 ? "" : "s"} follow when you press Done
      </span>
      <button type="button" className="md-brush-chip md-comp-cancel" title="Put this instance back as it was" onClick={() => end(false)}>
        Cancel
      </button>
      <button type="button" className="md-brush-done md-comp-done" title="Save the component and update every instance (one undo step)" onClick={() => end(true)}>
        Done
      </button>
    </div>
  );
}

/** Name for a new component (Create component…). */
export function ComponentNameDialog({ initial, onClose, onSubmit }: { initial: string; onClose(): void; onSubmit(name: string): void }) {
  const [name, setName] = useState(initial);
  return (
    <Modal title="Create component" onClose={onClose} width={400}>
      <form
        className="md-form md-comp-name"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSubmit(name.trim());
        }}
      >
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
        </label>
        <p className="md-form-hint">Copies of a component stay linked: double-click one to edit the component and every copy follows. Each copy keeps its own label, properties and colours.</p>
        <div className="md-modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Create
          </button>
        </div>
      </form>
    </Modal>
  );
}
