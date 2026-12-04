// What the current selection is (SelectionInfo, shared/commands.ts): menus grey out commands whose
// need isn't met, and the palette suggests the ones that are.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { NO_SELECTION, type SelectionInfo } from "../../shared/commands";
import { selectedZone } from "./zoneOps";
import { selectedLane } from "./swimlaneOps";
import { selectedTableCell } from "./tableOps";
import { instancesOfIds } from "./componentOps";
import { selectedPicture } from "./imageToDiagram";
import { selectedTraceNodes } from "./traceOps";

export function selectionInfo(api: ExcalidrawImperativeAPI | undefined, tab: { filePath: string | null; draft?: unknown } | undefined): SelectionInfo {
  if (!api) return { ...NO_SELECTION, drawing: false };
  const sel = api.getAppState().selectedElementIds;
  const picked = api.getSceneElements().filter((e) => sel[e.id]);
  const base = { ...NO_SELECTION, saved: !!tab?.filePath, draft: !!tab?.draft };
  if (!picked.length) return base;
  const ids = picked.map((e) => e.id);
  const safe = <T,>(f: () => T, fallback: T): T => {
    try {
      return f();
    } catch {
      return fallback;
    }
  };
  return {
    ...base,
    count: picked.length,
    nodes: safe(() => selectedTraceNodes(api).length, 0),
    zone: safe(() => !!selectedZone(api), false),
    lane: safe(() => !!selectedLane(api), false),
    table: safe(() => !!selectedTableCell(api), false),
    instance: safe(() => instancesOfIds(api, ids).length > 0, false),
    picture: safe(() => !!selectedPicture(api), false),
    strokes: picked.some((e) => e.type === "freedraw"),
    text: picked.some((e) => e.type === "text" || (e.boundElements ?? []).some((b) => b.type === "text")),
    linesOnly: picked.every((e) => e.type === "arrow" || e.type === "line"),
  };
}
