// What's new (Help menu; shown once after an update): this version's CHANGELOG.md section.
import { useEffect, useRef } from "react";
import changelog from "../../CHANGELOG.md?raw";
import { changelogFor, splitItem } from "../../shared/changelog";
import { APP_VERSION, APP_VERSION_LABEL } from "../../shared/appVersion";

export function WhatsNew({ onClose, onHelp }: { onClose(): void; onHelp(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const section = changelogFor(changelog, APP_VERSION);
  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        tabIndex={-1}
        className="md-modal md-whatsnew"
        role="dialog"
        aria-modal="true"
        aria-label="What's new"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <h2>What's new in mydraw {APP_VERSION_LABEL}</h2>
        {section?.items.length ? (
          <ul className="md-whatsnew-list">
            {section.items.map((it, i) => {
              const { title, text } = splitItem(it);
              return (
                <li key={i}>
                  {title && <b>{title}: </b>}
                  {text}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>No notes for this version.</p>
        )}
        <div className="md-modal-actions">
          <button type="button" onClick={onHelp}>
            Open Help Center
          </button>
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
