import { describe, expect, it } from "vitest";
import { nextLabel } from "../shared/labelNumber";

describe("nextLabel", () => {
  it("counts up a trailing number", () => {
    expect(nextLabel("web-1", [])).toBe("web-2");
    expect(nextLabel("node 9", [])).toBe("node 10");
    expect(nextLabel("10.0.0.1", [])).toBe("10.0.0.2");
  });

  it("keeps zero padding", () => {
    expect(nextLabel("db01", [])).toBe("db02");
    expect(nextLabel("db09", [])).toBe("db10");
    expect(nextLabel("db099", [])).toBe("db100");
  });

  it("adds 2 to a label without a number", () => {
    expect(nextLabel("Server", [])).toBe("Server 2");
    expect(nextLabel("Server ", [])).toBe("Server 2");
  });

  it("skips names already in the drawing", () => {
    expect(nextLabel("web-1", ["web-1", "web-2", "WEB-3"])).toBe("web-4");
    expect(nextLabel("Server", ["Server", "Server 2"])).toBe("Server 3");
  });

  it("changes only the first line", () => {
    expect(nextLabel("web-1\n10.0.0.1", ["web-2\nx"])).toBe("web-3\n10.0.0.1");
  });

  it("leaves empty labels alone", () => {
    expect(nextLabel("", [])).toBeNull();
  });

  it("keeps an icon's own name", () => {
    expect(nextLabel("EC2", ["EC2"], { iconName: "EC2" })).toBeNull();
    expect(nextLabel("Amazon S3\nbucket", [], { iconName: "amazon s3 " })).toBeNull();
    expect(nextLabel("web-1", [], { iconName: "EC2", icon: true })).toBe("web-2");
  });

  it("leaves product-name digits in icon captions alone", () => {
    expect(nextLabel("EC2", [], { icon: true })).toBeNull();
    expect(nextLabel("Route 53", [], { icon: true })).toBe("Route 54"); // separated: can't tell, counts
    expect(nextLabel("M365", [], { icon: true })).toBeNull();
    expect(nextLabel("db01", [], { icon: true })).toBe("db02");
    expect(nextLabel("node 9", [], { icon: true })).toBe("node 10");
    expect(nextLabel("10.0.0.1", [], { icon: true })).toBe("10.0.0.2");
    expect(nextLabel("Lambda", [], { icon: true })).toBe("Lambda 2");
    expect(nextLabel("EC2", [])).toBe("EC3"); // plain shapes keep counting
    expect(nextLabel("  \nx", [])).toBeNull();
  });
});
