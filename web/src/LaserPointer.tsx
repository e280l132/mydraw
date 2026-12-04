// Laser pointer for presentation mode (L): a red dot that follows the mouse and leaves a short trail
// that fades out, drawn on a canvas over the slide (slides are SVG, not Excalidraw's canvas, so its
// own laser tool can't be used here). Pointer events pass through, so clicks still change slides.
import { useEffect, useRef } from "react";

/** How long a point of the trail stays visible, in ms. */
const FADE_MS = 450;

export function LaserPointer() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const points: { x: number; y: number; t: number }[] = [];
    let frame = 0;
    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      cv.width = window.innerWidth * dpr;
      cv.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      const now = performance.now();
      while (points.length && now - points[0].t > FADE_MS) points.shift();
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const life = 1 - (now - b.t) / FADE_MS;
        ctx.strokeStyle = `rgba(255, 40, 40, ${0.75 * life})`;
        ctx.lineWidth = 2 + 4 * life;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const head = points[points.length - 1];
      if (head) {
        ctx.fillStyle = "rgba(255, 40, 40, 0.95)";
        ctx.shadowColor = "rgba(255, 40, 40, 0.8)";
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(head.x, head.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      frame = points.length ? requestAnimationFrame(draw) : 0;
    };
    const move = (e: MouseEvent) => {
      points.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      if (!frame) frame = requestAnimationFrame(draw);
    };
    size();
    window.addEventListener("resize", size);
    window.addEventListener("mousemove", move);
    return () => {
      window.removeEventListener("resize", size);
      window.removeEventListener("mousemove", move);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas ref={canvas} className="md-laser" aria-hidden="true" />;
}
