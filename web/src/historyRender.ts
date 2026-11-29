// Rendering for the version history: plain previews of a version, and compare previews (the newer
// version with green boxes round what was added, amber round what changed, and red ghosts of what
// was removed). Also "Restore this element" from an older version. Pure diffing: shared/sceneDiff.ts.
import { CaptureUpdateAction, convertToExcalidrawElements, exportToBlob } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { diffScenes, type DiffEl, type SceneDiff } from "../../shared/sceneDiff";
import { boundsOf, type El } from "./agent/sceneOps";

export interface Version {
  elements: El[];
  files: BinaryFiles;
  background: string;
}

const COLORS = { added: "#2f9e44", changed: "#f08c00", removed: "#e03131" } as const;
const PAD = 8;

const live = (v: Version) => v.elements.filter((e) => !e.isDeleted);

/** The text a person would call an element by: its label, its text, or its type. */
export function elementName(id: string, v: Version): string {
  const els = live(v);
  const el = els.find((e) => e.id === id);
  if (!el) return id;
  const label = els.find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === id) as (El & { text: string }) | undefined;
  const text = label?.text ?? (el as El & { text?: string }).text;
  const zone = el.customData?.mydrawZone ? (els.find((e) => e.customData?.mydrawZoneTitle === id) as (El & { text: string }) | undefined)?.text : undefined;
  return (zone ?? text ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || el.type;
}

export function diffVersions(older: Version, newer: Version): SceneDiff {
  return diffScenes(older.elements as unknown as DiffEl[], newer.elements as unknown as DiffEl[]);
}

/** A PNG of a version, optionally marked up with the changes from `older`. */
export async function renderVersion(v: Version, older?: Version, maxSize = 1000): Promise<Blob | null> {
  const base = live(v);
  let elements: El[] = base;
  if (older) {
    const d = diffVersions(older, v);
    const oldEls = live(older);
    const box = (id: string, from: El[]) => {
      const el = from.find((e) => e.id === id);
      return el ? boundsOf([el]) : null;
    };
    const ghosts = d.removed.flatMap((id) => {
      const ids = new Set([id, ...oldEls.filter((e) => (e as El & { containerId?: string | null }).containerId === id).map((e) => e.id)]);
      return oldEls.filter((e) => ids.has(e.id)).map((e) => ({ ...e, opacity: 35, strokeColor: COLORS.removed, groupIds: [] }) as El);
    });
    const marks = (
      [
        ...d.added.map((id) => ({ b: box(id, base), c: COLORS.added as string })),
        ...d.changed.map((c) => ({ b: box(c.id, base), c: COLORS.changed as string })),
        ...d.removed.map((id) => ({ b: box(id, oldEls), c: COLORS.removed as string })),
      ].filter((m) => m.b !== null) as { b: NonNullable<ReturnType<typeof box>>; c: string }[]
    ).map(({ b, c }) => ({ type: "rectangle", x: b.x - PAD, y: b.y - PAD, width: b.width + PAD * 2, height: b.height + PAD * 2, strokeColor: c, backgroundColor: "transparent", strokeWidth: 3, roughness: 0, roundness: { type: 3 } }));
    elements = [...ghosts, ...base, ...(convertToExcalidrawElements(marks as never) as El[])];
  }
  if (!elements.length) return null;
  return exportToBlob({
    elements: elements as ExcalidrawElement[],
    appState: { exportBackground: true, viewBackgroundColor: v.background },
    files: { ...(older?.files ?? {}), ...v.files },
    mimeType: "image/png",
    maxWidthOrHeight: maxSize,
  });
}

/**
 * Put one element (with its label and, for an icon or a group, the rest of its group) back as it is
 * in `from`, into the open drawing: one undo step. Returns how many elements were restored.
 */
export function restoreElement(api: ExcalidrawImperativeAPI, from: Version, id: string): number {
  const old = live(from);
  const el = old.find((e) => e.id === id);
  if (!el) return 0;
  const g = el.groupIds.at(-1);
  const ids = new Set([id]);
  if (g) for (const e of old) if (e.groupIds.includes(g)) ids.add(e.id);
  for (const e of old) if ((e as El & { containerId?: string | null }).containerId && ids.has((e as El & { containerId: string }).containerId)) ids.add(e.id);
  const now = api.getSceneElementsIncludingDeleted() as El[];
  const byId = new Map(now.map((e) => [e.id, e]));
  const back = old
    .filter((e) => ids.has(e.id))
    .map((e) => {
      const cur = byId.get(e.id);
      return { ...e, isDeleted: false, version: Math.max(e.version, cur?.version ?? 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) } as El;
    });
  const backIds = new Set(back.map((e) => e.id));
  // An arrow bound to a restored element keeps pointing at it; a shape that lists a bound arrow
  // that no longer exists simply ignores it.
  const elements = [...now.filter((e) => !backIds.has(e.id)), ...back];
  api.updateScene({ elements: elements as ExcalidrawElement[], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  const files = Object.values(from.files).filter((f) => back.some((e) => (e as El & { fileId?: string }).fileId === f.id));
  if (files.length) api.addFiles(files);
  return back.length;
}

/** The open drawing as a Version. */
export function currentVersion(api: ExcalidrawImperativeAPI): Version {
  return { elements: api.getSceneElements() as El[], files: api.getFiles(), background: api.getAppState().viewBackgroundColor };
}
