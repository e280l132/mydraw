// Getting-started tour (Help → Getting started tour; opens once on a new install): a few cards,
// each pointing at the part of the window it is about. Esc or Skip ends it; it never opens by itself again.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { sc } from "../../shared/shortcuts";
import { keyNames } from "../../shared/shortcuts";

interface Step {
  /** What to point at (the first visible match); none = a card in the middle. */
  target?: string;
  title: string;
  text: string;
}

export function tourSteps(): Step[] {
  const { option, cmd } = keyNames();
  return [
    { title: "Welcome to mydraw", text: "A one-minute look at where things are. Use → or Next to go on, Esc to skip. You can take it again from the Help menu." },
    { target: '.md-drawing:not([style*="display: none"]) .App-toolbar', title: "Draw", text: "Shapes, arrows and text are in the toolbar. The last two buttons are mydraw's: Table and Zone (a tinted box for a VPC, subnet or network whose contents move with it)." },
    { target: ".md-stencils-btn", title: "Icons and stencils", text: `Thousands of icons for clouds, networks and apps. Search, then click or drag one in. (${sc("stencils")})` },
    { title: "Connect as you go", text: `Hover a shape: + handles appear around it. Click one for a copy beside it, ${option}-click for a connected copy, ${cmd}-drag to another shape for an arrow that routes around things.` },
    { title: "Right-click anything", text: "The right-click menu offers what fits what you clicked: a zone, a table, a lane, two nodes to trace between, a picture to rebuild as a diagram." },
    { title: "Find any command", text: `Press ${sc("paletteAlways")} and type what you want to do: “zone”, “export pdf”, “align left”. It also shows what fits your selection.` },
    { target: ".md-ask-btn", title: "Ask Claude", text: "Describe a change in your own words (“add a load balancer in front of the web servers”) and Claude makes it, live. Every step can be undone." },
    { target: ".md-help-btn", title: "Help is here", text: `The Help Center (${sc("help")}) explains every feature with a Try it button. Menu items also explain themselves when you hover them.` },
  ];
}

export function Tour({ step, onStep, onDone }: { step: number; onStep(n: number): void; onDone(): void }) {
  const steps = tourSteps();
  const s = steps[Math.min(step, steps.length - 1)];
  const [rect, setRect] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const last = step >= steps.length - 1;

  useLayoutEffect(() => {
    const el = s.target ? document.querySelector<HTMLElement>(s.target) : null;
    setRect(el && el.offsetParent !== null ? el.getBoundingClientRect() : null);
  }, [s.target]);
  useEffect(() => {
    card.current?.focus();
  }, [step]);

  const next = () => (last ? onDone() : onStep(step + 1));
  const pad = 6;
  // The card goes under the target, or above it near the bottom of the window; centred when there is none.
  const style: React.CSSProperties = rect
    ? {
        left: Math.max(12, Math.min(rect.left + rect.width / 2 - 170, window.innerWidth - 352)),
        top: rect.bottom + 14 + 200 < window.innerHeight ? rect.bottom + 14 : Math.max(12, rect.top - 14 - 200),
      }
    : { left: "50%", top: "38%", transform: "translate(-50%, -50%)" };

  return (
    <div className="md-tour" role="dialog" aria-label="Getting started tour">
      {rect ? (
        <div className="md-tour-spot" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : (
        <div className="md-tour-dim" />
      )}
      <div
        ref={card}
        tabIndex={-1}
        className="md-tour-card"
        style={style}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onDone();
          else if (e.key === "ArrowRight" || e.key === "Enter") next();
          else if (e.key === "ArrowLeft" && step > 0) onStep(step - 1);
        }}
      >
        <div className="md-tour-count">
          {step + 1} of {steps.length}
        </div>
        <h3>{s.title}</h3>
        <p>{s.text}</p>
        <div className="md-tour-actions">
          <button type="button" className="md-tour-skip" onClick={onDone}>
            {last ? "Close" : "Skip tour"}
          </button>
          {step > 0 && (
            <button type="button" onClick={() => onStep(step - 1)}>
              Back
            </button>
          )}
          <button type="button" className="md-tour-next" onClick={next}>
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
