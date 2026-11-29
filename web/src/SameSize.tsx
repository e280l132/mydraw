// Same width / Same height / Same size: a row at the end of Excalidraw's Align section (shown with
// 2+ selected). The largest selected shape (or a pinned one) is the reference; each shape keeps its
// centre; icon nodes keep their size. One undo step (selectOps.matchSelectionSize).
import { createPortal } from "react-dom";
import type { ReactElement } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { SizeDimension } from "../../shared/arrange";
import { matchSelectionSize } from "./selectOps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  host: HTMLElement | null;
  onToast(text: string, error?: boolean): void;
}

const ICONS: Record<SizeDimension, ReactElement> = {
  width: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="16" height="6" rx="1" />
      <rect x="4" y="13" width="16" height="8" rx="1" strokeDasharray="2 2" />
      <path d="M4 11h16M6 10l-2 1 2 1M18 10l2 1-2 1" />
    </svg>
  ),
  height: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="6" height="16" rx="1" />
      <rect x="13" y="4" width="8" height="16" rx="1" strokeDasharray="2 2" />
      <path d="M11 4v16M10 6l1-2 1 2M10 18l1 2 1-2" />
    </svg>
  ),
  both: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="1" />
      <rect x="13" y="13" width="8" height="8" rx="1" strokeDasharray="2 2" />
      <path d="M13 3h8v8M11 21H3v-8" />
    </svg>
  ),
};

const LABELS: Record<SizeDimension, string> = { width: "Same width", height: "Same height", both: "Same size" };

export function SameSize({ api, host, onToast }: Props) {
  if (!api || !host) return null;
  return createPortal(
    <div className="buttonList md-size-row" role="group" aria-label="Make same size">
      {(["width", "height", "both"] as const).map((d) => (
        <button
          type="button"
          key={d}
          className="md-size-btn"
          data-size={d}
          title={`${LABELS[d]} as the largest selected shape (icons keep their size)`}
          aria-label={LABELS[d]}
          onClick={() => {
            const r = matchSelectionSize(api, d);
            onToast(r.message, r.warn);
          }}
        >
          {ICONS[d]}
        </button>
      ))}
    </div>,
    host,
  );
}
