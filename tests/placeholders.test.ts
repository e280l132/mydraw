import { describe, expect, it } from "vitest";
import { fillLabelTemplate, hasPlaceholders, placeholderAction, placeholderKeys, renderTemplate, valueOf } from "../shared/placeholders";

describe("renderTemplate", () => {
  const props = { address: "10.0.0.5", hostname: "web-1", rack: "R3", cpu: 42, mydrawZoneId: "z" };
  it("fills properties (with aliases) and other keys", () => {
    expect(renderTemplate("%hostname%\n%ip%", props)).toBe("web-1\n10.0.0.5");
    expect(renderTemplate("rack %RACK% cpu %cpu%", props)).toBe("rack R3 cpu 42");
  });
  it("keeps unknown keys, mydraw keys and empty values; %% is a percent", () => {
    expect(renderTemplate("%vlan% %mydrawZoneId% 100%%", props)).toBe("%vlan% %mydrawZoneId% 100%");
    expect(renderTemplate("%x%", { x: "" })).toBe("%x%");
  });
});

describe("hasPlaceholders / placeholderKeys / valueOf", () => {
  it("finds keys", () => {
    expect(hasPlaceholders("a %ip% b")).toBe(true);
    expect(hasPlaceholders("50%% off")).toBe(false);
    expect(hasPlaceholders("50% off")).toBe(false);
    expect(placeholderKeys("%ip% %host% %ip% %%")).toEqual(["ip", "host"]);
    expect(valueOf({ fqdn: "a.b" }, "hostname")).toBe("a.b");
    expect(valueOf(null, "ip")).toBeNull();
  });
});

describe("placeholderAction", () => {
  const props = { ip: "10.0.0.1" };
  it("stores a new template", () => {
    expect(placeholderAction({ text: "web\n%ip%" }, props)).toEqual({ kind: "store", template: "web\n%ip%", text: "web\n10.0.0.1" });
  });
  it("re-renders when the props change, leaves a current one alone", () => {
    const t = { text: "web\n10.0.0.1", template: "web\n%ip%", rendered: "web\n10.0.0.1" };
    expect(placeholderAction(t, props)).toBeNull();
    expect(placeholderAction(t, { ip: "10.0.0.9" })).toEqual({ kind: "render", template: "web\n%ip%", text: "web\n10.0.0.9" });
  });
  it("an edit that kept the template renders it; plain text drops it", () => {
    expect(placeholderAction({ text: "web\n%ip%", template: "web\n%ip%", rendered: "web\n10.0.0.1" }, props)).toEqual({ kind: "render", template: "web\n%ip%", text: "web\n10.0.0.1" });
    expect(placeholderAction({ text: "just text", template: "web\n%ip%", rendered: "web\n10.0.0.1" }, props)).toEqual({ kind: "drop" });
  });
  it("a missing value stays as the placeholder and is stable", () => {
    const a = placeholderAction({ text: "%vlan%" }, props);
    expect(a).toEqual({ kind: "store", template: "%vlan%", text: "%vlan%" });
    expect(placeholderAction({ text: "%vlan%", template: "%vlan%", rendered: "%vlan%" }, props)).toBeNull();
  });
  it("text without a template does nothing", () => {
    expect(placeholderAction({ text: "plain" }, props)).toBeNull();
  });
});

it("fillLabelTemplate", () => {
  expect(fillLabelTemplate("{label}\n%ip%", "web")).toBe("web\n%ip%");
});
