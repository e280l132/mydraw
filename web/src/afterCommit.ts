// How to store a change made AFTER Excalidraw recorded the change that caused it: syncs from App's
// onChange or a timer (zone membership, swimlane tiling, rules, placeholders, layers, master page,
// stamped shadows / patterns / dashes, table re-layout), and follow-ups to one of our own commits.
//
// Not EVENTUALLY. Excalidraw's updateScene leaves EVENTUALLY changes out of its undo snapshot, and
// every later updateScene(IMMEDIATELY) skips elements whose version is ahead of that snapshot
// (Store.filterUncomittedElements, meant for collaboration). So after one EVENTUALLY sync, MCP tools
// and palette commands that change those elements were left out of undo (a zone that quick connect
// grew stayed grown after ⌘Z) until the user did something with Excalidraw's own tools.
//
// NEVER brings the snapshot up to date: the sync is not an undo step of its own (it runs again after
// an undo anyway). Elements in the middle of an Excalidraw gesture are still left to Excalidraw's own
// commit at the end of it (the same filter), so nothing is lost there.
//
// Keep EVENTUALLY only for changes made DURING a gesture that Excalidraw commits at its end (zone
// contents following a dragged zone, web/src/zoneFollow.ts). EXCALIDRAW-UPGRADE.md has the details.
import { CaptureUpdateAction } from "@excalidraw/excalidraw";

export const AFTER_COMMIT = CaptureUpdateAction.NEVER;
