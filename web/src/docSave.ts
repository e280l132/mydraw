// "Document this diagram" (plan-upgrades item 16), renderer side: turns Claude's Markdown answer
// (or nothing, for the template) into the document + SVG and hands them to main to write
// (bridge.saveDoc: beside a saved drawing, else a save dialog). Ask runs never write files: this does.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { hasProse, parseDocProse } from "../../shared/docExport";
import { DEFAULT_EXPORT_OPTIONS, exportElements, renderDoc } from "./exportImage";
import { loadExportOptions } from "./ExportDialog";

export interface DocTarget {
  api: ExcalidrawImperativeAPI;
  title: string;
  /** The saved drawing; null = ask where to save. */
  filePath: string | null;
}

/**
 * Builds the document (with Claude's prose when `answer` has any) for the whole drawing, or for
 * `ids` (the run's selection), and saves it. Returns the written paths, or null when cancelled.
 */
export async function saveDocument(t: DocTarget, answer?: string, ids?: readonly string[]): Promise<{ md: string; svg: string } | null> {
  const prose = answer ? parseDocProse(answer) : undefined;
  const scope = ids?.length ? "selection" : "all";
  const elements = exportElements(t.api, scope, ids?.length ? new Set(ids) : undefined);
  if (!elements.length) throw new Error("nothing to document: the drawing is empty");
  const opts = { ...DEFAULT_EXPORT_OPTIONS, ...pictureOptions(), format: "doc" as const, scope: "all" as const };
  const out = await renderDoc(t.api, opts, elements, null, t.title || "Diagram", hasProse(prose) ? prose : undefined);
  return window.mydraw.saveDoc({ drawingPath: t.filePath, defaultName: t.title || "diagram", markdown: String(out.data), svg: out.image ?? "" });
}

/** The picture follows the Export dialog's last padding / background / dark mode. */
function pictureOptions() {
  const o = loadExportOptions();
  return { padding: o.padding, background: o.background, darkMode: o.darkMode };
}

/** One-line message for a toast. */
export function savedMessage(saved: { md: string; svg: string }): string {
  return `Saved ${saved.md} (+ ${saved.svg.replace(/^.*[\\/]/, "")})`;
}
