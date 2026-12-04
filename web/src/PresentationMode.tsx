// Presentation mode (⌥⌘Return): the drawing's frames as full-screen slides, in page order. Arrow
// keys / space / click move between slides, L turns the laser pointer on / off, Esc leaves. Slides are the same SVG export as everything
// else, inlined (so flow arrows animate and click areas work), so what
// you see is what exports. A drawing without frames is one slide.
// With `flowId` (item 29) the slides are the flow's steps instead (renderFlowSlides: the drawing dimmed
// like the step, cropped to it), with the caption under the picture.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { nextState, type ActionMode } from "../../shared/actions";
import { actionTargets } from "./actionOps";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { sanitizeSvg } from "../../shared/htmlExport";
import { DEFAULT_EXPORT_OPTIONS, listFrames, renderExport, renderFlowSlides, type FlowSlide } from "./exportImage";
import { flowSequence } from "../../shared/flows";
import { getFlows } from "./drawingMeta";
import { LaserPointer } from "./LaserPointer";

interface Slide {
  /** Frame id, or null for the whole drawing. */
  id: string | null;
  name: string;
}

interface Props {
  api: ExcalidrawImperativeAPI;
  darkMode: boolean;
  /** Present this flow's steps instead of the frames. */
  flowId?: string;
  onClose(): void;
  /** Click actions (item 32): play a flow, open a link. */
  onPlayFlow?(flowId: string): void;
  onOpenLink?(link: string): void;
}

/** `svg` is the sanitized inline SVG of the slide. */
type Rendered = { svg: string; caption?: string } | { error: string };

export function slidesOf(api: ExcalidrawImperativeAPI): Slide[] {
  const frames = listFrames(api);
  return frames.length ? frames.map((f) => ({ id: f.id, name: f.name })) : [{ id: null, name: "Drawing" }];
}

export function PresentationMode({ api, darkMode, flowId, onClose, onPlayFlow, onOpenLink }: Props) {
  const [slides] = useState<Slide[]>(() =>
    flowId
      ? flowSequence(getFlows(api), flowId).map((s) => ({ id: null, name: `${getFlows(api).find((f) => f.id === s.flowId)?.name ?? ""} · ${s.index + 1}` }))
      : slidesOf(api),
  );
  // A flow's slides are rendered together (one dimmed export per step).
  const flowSlides = useRef<Promise<FlowSlide[]> | null>(null);
  const [index, setIndex] = useState(() => {
    // Start on the selected frame, if there is one.
    const sel = api.getAppState().selectedElementIds;
    const i = slides.findIndex((s) => s.id && sel[s.id]);
    return i >= 0 ? i : 0;
  });
  const [, bump] = useState(0);
  const cache = useRef(new Map<number, Rendered>());
  const pending = useRef(new Set<number>());
  const [hud, setHud] = useState(true);
  const [laser, setLaser] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const background = api.getAppState().viewBackgroundColor;
  // Click actions (item 32): layers / rule sets as the drawing has them, switched by hot spots on the slides.
  const [initial] = useState(() => {
    const t = actionTargets(api);
    return { layers: Object.fromEntries(t.layers.map((l) => [l.id, l.visible])), rules: Object.fromEntries(t.rules.map((r) => [r.id, r.on])) };
  });
  const [layerVis, setLayerVis] = useState<Record<string, boolean>>(initial.layers);
  const [ruleOn, setRuleOn] = useState<Record<string, boolean>>(initial.rules);
  const slideRef = useRef<HTMLDivElement>(null);

  const render = useCallback(
    async (i: number) => {
      if (i < 0 || i >= slides.length || cache.current.has(i) || pending.current.has(i)) return;
      pending.current.add(i);
      const s = slides[i];
      try {
        if (flowId) {
          flowSlides.current ??= renderFlowSlides(api, flowId, { darkMode, background: true });
          const all = await flowSlides.current;
          all.forEach((f, k) => cache.current.set(k, { svg: sanitizeSvg(f.svg), caption: f.caption }));
          pending.current.delete(i);
          bump((n) => n + 1);
          return;
        }
        const out = await renderExport(api, {
          ...DEFAULT_EXPORT_OPTIONS,
          format: "svg",
          scope: s.id ? "frame" : "all",
          frameId: s.id ?? undefined,
          embedScene: false,
          padding: s.id ? 0 : 40,
          background: true,
          darkMode,
          actions: true,
        });
        cache.current.set(i, { svg: sanitizeSvg(String(out.data)) });
      } catch (e) {
        cache.current.set(i, { error: (e as Error).message });
      }
      pending.current.delete(i);
      bump((n) => n + 1);
    },
    [api, darkMode, slides, flowId],
  );

  useEffect(() => {
    void render(index);
    void render(index + 1); // the next slide is ready before it's needed
  }, [index, render]);
  const go = useCallback((to: number) => setIndex((i) => Math.min(slides.length - 1, Math.max(0, typeof to === "number" ? to : i))), [slides.length]);

  // Keys: capture phase on window, so Excalidraw never sees them while presenting.
  useEffect(() => {
    root.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"];
      const prev = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") onClose();
      else if (next.includes(e.key)) setIndex((i) => Math.min(slides.length - 1, i + 1));
      else if (prev.includes(e.key)) setIndex((i) => Math.max(0, i - 1));
      else if (e.key === "Home") setIndex(0);
      else if (e.key === "End") setIndex(slides.length - 1);
      else if (e.key === "l" || e.key === "L") setLaser((on) => !on);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, slides.length]);

  // The counter and the cursor fade out after the mouse rests.
  useEffect(() => {
    let timer: number | undefined;
    const show = () => {
      setHud(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHud(false), 2200);
    };
    show();
    window.addEventListener("mousemove", show);
    return () => {
      window.removeEventListener("mousemove", show);
      window.clearTimeout(timer);
    };
  }, []);

  const current = cache.current.get(index);
  const slide = slides[index];
  // Switched layers / rule sets show on every slide.
  useLayoutEffect(() => {
    const root = slideRef.current;
    if (!root) return;
    root.querySelectorAll<SVGElement>("[data-layer]").forEach((g) => {
      g.style.display = layerVis[g.getAttribute("data-layer") ?? ""] === false ? "none" : "";
    });
    root.querySelectorAll<SVGElement>("[data-rule]").forEach((g) => {
      const set = g.getAttribute("data-rule") ?? "";
      g.style.display = ruleOn[set] !== initial.rules[set] ? "" : "none";
    });
    // Rule badges of the drawing hide while a set that changes them is switched.
    root.querySelectorAll<SVGElement>("[data-rule-base]").forEach((g) => {
      const sets = (g.getAttribute("data-rule-base") ?? "").split(" ");
      g.style.display = sets.some((s) => ruleOn[s] !== initial.rules[s]) ? "none" : "";
    });
  });
  /** A hot spot on the slide was clicked: run its action. */
  const runHot = (hot: Element) => {
    const kind = hot.getAttribute("data-action");
    const target = hot.getAttribute("data-target") ?? "";
    const mode = (hot.getAttribute("data-mode") ?? undefined) as ActionMode | undefined;
    if (kind === "page") {
      const i = slides.findIndex((s) => s.id === target);
      if (i >= 0) setIndex(i);
    } else if (kind === "layer") setLayerVis((v) => ({ ...v, [target]: nextState(v[target] !== false, mode) }));
    else if (kind === "rules") setRuleOn((v) => ({ ...v, [target]: nextState(!!v[target], mode) }));
    else if (kind === "flow") onPlayFlow?.(target);
    else if (kind === "link") onOpenLink?.(target);
    root.current?.setAttribute("data-last-action", `${kind}:${target}`);
  };
  return (
    <div
      ref={root}
      className={`md-present${hud ? "" : " idle"}${laser ? " laser" : ""}`}
      tabIndex={-1}
      role="dialog"
      aria-label="Presentation"
      data-index={index}
      data-count={slides.length}
      style={{ background }}
      onClick={(e) => {
        const hot = (e.target as Element).closest?.(".md-hot");
        if (hot) {
          e.stopPropagation();
          return runHot(hot);
        }
        // Right two thirds go forward, the left third back.
        const third = (e.currentTarget as HTMLElement).clientWidth / 3;
        go(e.clientX < third ? index - 1 : index + 1);
      }}
    >
      {current && "svg" in current && <div key={index} ref={slideRef} className={`md-present-slide${flowId ? " md-present-step" : ""}`} role="img" aria-label={slide.name} dangerouslySetInnerHTML={{ __html: current.svg }} />}
      {current && "svg" in current && current.caption !== undefined && <div className="md-present-caption">{current.caption}</div>}
      {current && "error" in current && <div className="md-present-msg">{slide.name}: {current.error}</div>}
      {!current && <div className="md-present-msg">Rendering…</div>}
      {laser && <LaserPointer />}
      <div className="md-present-hud">
        <span className="md-present-count">
          {index + 1} / {slides.length}
        </span>
        <span>{slide.name}</span>
        <button
          className={`md-present-laser${laser ? " on" : ""}`}
          aria-label="Laser pointer"
          aria-pressed={laser}
          title="Laser pointer (L)"
          onClick={(e) => {
            e.stopPropagation();
            setLaser((on) => !on);
          }}
        >
          ●
        </button>
        <button
          aria-label="End presentation"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
        >
          ×
        </button>
      </div>
    </div>
  );
}
