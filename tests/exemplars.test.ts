import { describe, expect, it } from "vitest";
import { EXEMPLARS, exemplarFor, exemplarForType, exemplarText } from "../shared/exemplars";
import { normalizeSpec } from "../shared/diagram";
import { DIAGRAM_TYPES } from "../shared/diagramTypes";

describe("exemplars", () => {
  it("are valid build_diagram specs with a title", () => {
    for (const e of EXEMPLARS) {
      const s = normalizeSpec(e.spec);
      expect(s.title, e.id).toBeTruthy();
      // Architecture examples teach a weighted main path; the others set their type.
      if (e.type === "architecture" || e.type === "network") expect(s.edges!.some((x) => x.weight === "primary"), e.id).toBe(true);
      else expect(s.type, e.id).toBe(e.type);
    }
  });
  it("cover every diagram type", () => {
    for (const t of DIAGRAM_TYPES) expect(EXEMPLARS.some((e) => e.type === t), t).toBe(true);
  });
  it("picks the example of the request's type, by domain within architecture", () => {
    expect(exemplarFor("draw our AWS setup with RDS")?.id).toBe("aws");
    expect(exemplarFor("a k8s cluster with ingress")?.id).toBe("kubernetes");
    expect(exemplarFor("an ETL pipeline into a data lake")?.id).toBe("pipeline");
    expect(exemplarFor("org chart of the engineering team")?.id).toBe("orgchart");
    expect(exemplarFor("brainstorm ideas for the offsite")?.id).toBe("mindmap");
    expect(exemplarFor("sequence diagram of the OAuth flow")?.id).toBe("sequence");
    expect(exemplarFor("our product roadmap with milestones")?.id).toBe("timeline");
    expect(exemplarFor("database schema for a blog")?.id).toBe("erd");
    // Nothing recognisable: no example rather than the wrong kind.
    expect(exemplarFor("something else")).toBeNull();
    expect(exemplarForType("architecture", "the thing we run")).toBeNull();
    expect(exemplarText(EXEMPLARS[0])).toContain('"title":"Sign-in flow"');
  });
});

describe("feel exemplars", () => {
  it("are picked by the request's feel", () => {
    expect(exemplarForType("network", "our WAN with MPLS links to branch offices")?.id).toBe("netmap");
    expect(exemplarForType("architecture", "an Azure SaaS as a whiteboard working diagram")?.id).toBe("whiteboard");
    expect(exemplarForType("architecture", "AWS landing zone for the wiki documentation")?.id).toBe("blueprint");
    expect(exemplarForType("sequence", "a hand-drawn sketch of the login with the payloads")?.id).toBe("handdrawn");
    expect(exemplarForType("sequence", "sequence diagram of the OAuth flow")?.id).toBe("sequence");
    expect(exemplarForType("architecture", "draw our AWS setup with RDS")?.id).toBe("aws");
  });
});

describe("c4 and dark exemplars", () => {
  it("are picked by their words", () => {
    expect(exemplarForType("architecture", "a C4 container diagram of the shop")?.id).toBe("c4");
    expect(exemplarForType("architecture", "our data platform on a dark background for a slide")?.id).toBe("dark");
  });
});
