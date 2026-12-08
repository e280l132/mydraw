import { isAbsolutePath } from "./platform";
import { DEFAULT_PAGE_VIEW, normalizePageView } from "./canvasGuides";
import { DEFAULT_GRID, normalizeGrid } from "./grid";
import { normalizePanelOrder } from "./panelOrder";
import { cloneQuickConnect, defaultQuickConnect, normalizeQuickConnect } from "./quickBindings";
import { CAPTION_FONT_MODES, DEFAULT_HAND_FONT, DEFAULT_ICON_SKETCH, ICON_STYLE_SETTINGS, type CaptionFontMode, type IconStyleSetting, lookOfSetting, normalizeHandFont, normalizeIconSketch } from "./iconSketch";
import type { DrawingStyle, Settings, ThemeSetting } from "./types";
import { tagVersion } from "./version";
import { DEFAULT_ASK_SETTINGS, normalizeAskSettings } from "./askClaude";

export const MAX_RECENT = 10;

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  drawingStyle: "clean",
  autosave: true,
  recentFiles: [],
  libraryPath: null,
  autoExport: {},
  quickConnect: defaultQuickConnect(),
  grid: { ...DEFAULT_GRID },
  panelOrder: [],
  iconStyle: "auto",
  iconSketch: lookOfSetting(null),
  captionFont: "match",
  captionHandFont: DEFAULT_HAND_FONT,
  updates: { check: true, lastCheck: 0, skipped: null },
  setupShown: false,
  askClaude: { ...DEFAULT_ASK_SETTINGS },
  spellcheck: { enabled: true, languages: [] },
  pageView: { ...DEFAULT_PAGE_VIEW },
  rulers: false,
  recognizeShapes: false,
  help: { tips: true, tourDone: false, seenTips: [], lastVersion: null },
};

const THEMES: ThemeSetting[] = ["system", "light", "dark"];
const STYLES: DrawingStyle[] = ["clean", "sketch"];

/**
 * A settings patch from the renderer, minus what only main may change: the recent files list (a path
 * there can be opened, and an opened path saved over, so the page must not be able to add one).
 */
export function rendererPatch(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const { recentFiles: _r, ...rest } = raw as Record<string, unknown>;
  void _r;
  return rest;
}

/** Merge untrusted JSON (settings file or a renderer patch) onto a base, keeping only valid values. */
export function mergeSettings(base: Settings, raw: unknown): Settings {
  const out: Settings = { ...base, recentFiles: [...base.recentFiles], autoExport: { ...base.autoExport }, quickConnect: cloneQuickConnect(base.quickConnect), grid: { ...base.grid }, panelOrder: [...base.panelOrder], iconSketch: { ...base.iconSketch }, updates: { ...base.updates }, askClaude: { ...base.askClaude }, spellcheck: { ...base.spellcheck, languages: [...base.spellcheck.languages] }, pageView: { ...base.pageView }, help: { ...base.help, seenTips: [...base.help.seenTips] } };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (THEMES.includes(r.theme as ThemeSetting)) out.theme = r.theme as ThemeSetting;
  if (STYLES.includes(r.drawingStyle as DrawingStyle)) out.drawingStyle = r.drawingStyle as DrawingStyle;
  if (typeof r.autosave === "boolean") out.autosave = r.autosave;
  if (typeof r.setupShown === "boolean") out.setupShown = r.setupShown;
  if (Array.isArray(r.recentFiles)) {
    out.recentFiles = r.recentFiles.filter((p): p is string => typeof p === "string").slice(0, MAX_RECENT);
  }
  if (r.libraryPath === null || (typeof r.libraryPath === "string" && isAbsolutePath(r.libraryPath))) {
    out.libraryPath = r.libraryPath as string | null;
  }
  if (r.autoExport && typeof r.autoExport === "object" && !Array.isArray(r.autoExport)) {
    out.autoExport = {};
    for (const [p, v] of Object.entries(r.autoExport as Record<string, unknown>)) {
      if (isAbsolutePath(p) && (v === "png" || v === "svg")) out.autoExport[p] = v;
    }
  }
  if (r.askClaude !== undefined) out.askClaude = normalizeAskSettings(r.askClaude, base.askClaude);
  if (r.pageView !== undefined) out.pageView = normalizePageView(r.pageView, base.pageView);
  if (typeof r.rulers === "boolean") out.rulers = r.rulers;
  if (typeof r.recognizeShapes === "boolean") out.recognizeShapes = r.recognizeShapes;
  if (r.spellcheck && typeof r.spellcheck === "object" && !Array.isArray(r.spellcheck)) {
    const sp = r.spellcheck as Record<string, unknown>;
    if (typeof sp.enabled === "boolean") out.spellcheck.enabled = sp.enabled;
    if (Array.isArray(sp.languages)) out.spellcheck.languages = sp.languages.filter((l): l is string => typeof l === "string" && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(l)).slice(0, 8);
  }
  if (r.help && typeof r.help === "object" && !Array.isArray(r.help)) {
    const h = r.help as Record<string, unknown>;
    if (typeof h.tips === "boolean") out.help.tips = h.tips;
    if (typeof h.tourDone === "boolean") out.help.tourDone = h.tourDone;
    if (Array.isArray(h.seenTips)) out.help.seenTips = [...new Set(h.seenTips.filter((t): t is string => typeof t === "string" && /^[a-z0-9-]{1,40}$/.test(t)))].slice(0, 200);
    if (h.lastVersion === null || (typeof h.lastVersion === "string" && h.lastVersion.length <= 40)) out.help.lastVersion = h.lastVersion as string | null;
  }
  if (r.quickConnect !== undefined) out.quickConnect = normalizeQuickConnect(r.quickConnect);
  if (r.grid !== undefined) out.grid = normalizeGrid(r.grid, base.grid);
  if (r.panelOrder !== undefined) out.panelOrder = normalizePanelOrder(r.panelOrder);
  if (ICON_STYLE_SETTINGS.includes(r.iconStyle as IconStyleSetting)) out.iconStyle = r.iconStyle as IconStyleSetting;
  if (CAPTION_FONT_MODES.includes(r.captionFont as CaptionFontMode)) out.captionFont = r.captionFont as CaptionFontMode;
  if (r.updates && typeof r.updates === "object") {
    const u = r.updates as Record<string, unknown>;
    if (typeof u.check === "boolean") out.updates.check = u.check;
    if (typeof u.lastCheck === "number" && Number.isFinite(u.lastCheck) && u.lastCheck >= 0) out.updates.lastCheck = u.lastCheck;
    if (u.skipped === null || (typeof u.skipped === "string" && tagVersion(u.skipped))) out.updates.skipped = u.skipped === null ? null : tagVersion(u.skipped as string);
  }
  const hand = normalizeHandFont(r.captionHandFont);
  if (hand) out.captionHandFont = hand;
  if (r.iconSketch && typeof r.iconSketch === "object") {
    try {
      const s = normalizeIconSketch({ ...(r.iconSketch as object), seed: 1 }, { ...DEFAULT_ICON_SKETCH, ...base.iconSketch, seed: 1 });
      if (s) {
        const { seed: _seed, ...look } = s;
        void _seed;
        out.iconSketch = look;
      }
    } catch {
      // keep the current look
    }
  }
  return out;
}

/** Move `path` to the front of the recent list, de-duplicated and capped. */
export function addRecent(list: readonly string[], path: string, max = MAX_RECENT): string[] {
  return [path, ...list.filter((p) => p !== path)].slice(0, max);
}
