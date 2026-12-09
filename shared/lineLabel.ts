// Where a label of an arrow or line goes (pure; tests/lineLabel.test.ts): half way along its path.

export type Pt = readonly [number, number];

/** The point half way along a polyline (by length), relative to the same origin as `points`. */
export function polylineMidpoint(points: readonly Pt[]): { x: number; y: number } {
  if (!points.length) return { x: 0, y: 0 };
  const seg = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const total = seg.reduce((s, l) => s + l, 0);
  if (!total) return { x: points[0][0], y: points[0][1] };
  let left = total / 2;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const t = seg[i] ? Math.min(1, left / seg[i]) : 0;
      return { x: points[i][0] + (points[i + 1][0] - points[i][0]) * t, y: points[i][1] + (points[i + 1][1] - points[i][1]) * t };
    }
    left -= seg[i];
  }
  return { x: points[0][0], y: points[0][1] };
}

/** customData key on the text that labels a line (Excalidraw binds text to arrows only). */
export const LINE_LABEL_KEY = "mydrawLineLabelOf";
