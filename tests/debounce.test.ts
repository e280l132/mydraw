import { describe, expect, it } from "vitest";
import { debounceDelay } from "../shared/debounce";

describe("debounceDelay", () => {
  it("waits the full delay while the cap is far off", () => {
    expect(debounceDelay(1000, 1000, 1500, 10_000)).toBe(1500);
    expect(debounceDelay(1000, 5000, 1500, 10_000)).toBe(1500);
  });
  it("shortens near the cap and never goes negative", () => {
    expect(debounceDelay(1000, 10_500, 1500, 10_000)).toBe(500);
    expect(debounceDelay(1000, 20_000, 1500, 10_000)).toBe(0);
  });
});
