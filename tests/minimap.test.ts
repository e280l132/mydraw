import { describe, expect, it } from "vitest";
import { fromMap, mapFit, sceneBox, scrollFor, toMap, visibleRegion, zoomAround } from "../shared/minimap";

const view = { scrollX: -100, scrollY: -50, zoom: 2, width: 800, height: 600 };

describe("minimap maths", () => {
  it("knows what is on screen", () => {
    expect(visibleRegion(view)).toEqual({ x: 100, y: 50, width: 400, height: 300 });
  });

  it("shows the drawing and the view together", () => {
    expect(sceneBox({ x: 0, y: 0, width: 200, height: 100 }, view, 0)).toEqual({ x: 0, y: 0, width: 500, height: 350 });
    expect(sceneBox(null, view)).toEqual(visibleRegion(view));
  });

  it("maps scene boxes into the map and back", () => {
    const fit = mapFit({ x: 0, y: 0, width: 500, height: 350 }, 250, 250);
    expect(fit.k).toBe(0.5);
    expect(toMap({ x: 100, y: 50, width: 400, height: 300 }, fit)).toEqual({ x: 50, y: 25 + 37.5, width: 200, height: 150 });
    expect(fromMap({ x: 50, y: 62.5 }, fit)).toEqual({ x: 100, y: 50 });
  });

  it("centres the view on a point and zooms around the centre", () => {
    const s = scrollFor({ x: 300, y: 200 }, view);
    const vis = visibleRegion({ ...view, ...s });
    expect(vis.x + vis.width / 2).toBe(300);
    expect(vis.y + vis.height / 2).toBe(200);
    const z = zoomAround(view, 2);
    expect(z.zoom).toBe(4);
    const after = visibleRegion({ ...view, ...z });
    expect(after.x + after.width / 2).toBe(300);
    expect(zoomAround(view, 100).zoom).toBe(30);
  });
});
