import { describe, expect, it } from "vitest";
import { EXEMPLARS, exemplarFor, exemplarText } from "../shared/exemplars";
import { normalizeSpec } from "../shared/diagram";

describe("exemplars", () => {
  it("are valid build_diagram specs with a title, subtitle and weighted path", () => {
    for (const e of EXEMPLARS) {
      const s = normalizeSpec(e.spec);
      expect(s.title, e.id).toBeTruthy();
      expect(s.subtitle, e.id).toBeTruthy();
      expect(s.edges!.some((x) => x.weight === "primary"), e.id).toBe(true);
    }
  });
  it("picks the example closest to the request", () => {
    expect(exemplarFor("draw our AWS setup with RDS").id).toBe("aws");
    expect(exemplarFor("a k8s cluster with ingress").id).toBe("kubernetes");
    expect(exemplarFor("the login flow").id).toBe("flow");
    expect(exemplarFor("an ETL pipeline into a data lake").id).toBe("pipeline");
    expect(exemplarFor("something else").id).toBe("web");
    expect(exemplarText(EXEMPLARS[0])).toContain('"title":"Sign-in flow"');
  });
});
