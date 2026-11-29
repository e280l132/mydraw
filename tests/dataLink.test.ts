import { describe, expect, it } from "vitest";
import { baseName, columnsOf, formatOf, keyColumn, matchRows, normalizeSources, parseRows } from "../shared/dataLink";

describe("parseRows", () => {
  it("reads CSV with a header row", () => {
    expect(parseRows("hostname,status,cpu\nweb-1,up,12\n\ndb-1, down ,90\n", "csv")).toEqual([
      { hostname: "web-1", status: "up", cpu: "12" },
      { hostname: "db-1", status: "down", cpu: "90" },
    ]);
  });
  it("reads JSON arrays and {rows}", () => {
    expect(parseRows('[{"id":"a","up":true,"n":null,"x":{"y":1}}]', "json")).toEqual([{ id: "a", up: "true", x: '{"y":1}' }]);
    expect(parseRows('{"rows":[{"id":"b"}]}', "json")).toEqual([{ id: "b" }]);
    expect(() => parseRows('{"a":1}', "json")).toThrow(/array/);
  });
});

describe("keyColumn / columnsOf / formatOf / baseName", () => {
  it("guesses", () => {
    const rows: Record<string, string>[] = [{ Name: "a", Status: "up" }, { Name: "b", Extra: "1" }];
    expect(columnsOf(rows)).toEqual(["Name", "Status", "Extra"]);
    expect(keyColumn(rows)).toBe("Name");
    expect(keyColumn(rows, "status")).toBe("Status");
    expect(keyColumn(rows, "nope")).toBeNull();
    expect(keyColumn([{ a: "1" }])).toBe("a");
    expect(formatOf("x/status.JSON")).toBe("json");
    expect(formatOf("https://h/s.csv?x=1")).toBe("csv");
    expect(baseName("https://h/dir/status.json?x")).toBe("status.json");
  });
});

describe("matchRows", () => {
  const nodes = [
    { id: "web", label: "web-1\n10.0.0.1", props: { ip: "10.0.0.1" } },
    { id: "n2", label: "Database", props: { hostname: "DB-1" } },
    { id: "n3", label: "cache", props: null },
  ];
  const rows: Record<string, string>[] = [
    { host: "web-1", status: "up", mydrawX: "no" },
    { host: "db-1", status: "down" },
    { host: "ghost", status: "down" },
  ];
  it("matches by label first line, hostname or id (auto)", () => {
    const r = matchRows(rows, nodes, { match: "auto" });
    expect(r.key).toBe("host");
    expect(Object.fromEntries(r.patches)).toEqual({ web: { status: "up" }, n2: { status: "down" } });
    expect(r.unmatched).toEqual(["ghost"]);
  });
  it("honours match mode and columns", () => {
    expect([...matchRows(rows, nodes, { match: "hostname" }).patches.keys()]).toEqual(["n2"]);
    expect([...matchRows([{ id: "n3", a: "1", b: "2" }], nodes, { match: "id", columns: ["B"] }).patches]).toEqual([["n3", { b: "2" }]]);
  });
});

describe("normalizeSources", () => {
  it("validates", () => {
    const s = normalizeSources([{ path: "status.csv" }, { url: "https://x/y.json", every: 5 }, { ref: "file:///etc/passwd" }, { ref: "" }, { id: "data-1", ref: "b.csv", refresh: "manual", match: "id", key: "id" }]);
    expect(s).toEqual([
      { id: "data-1", name: "status.csv", ref: "status.csv", format: "csv", match: "auto", refresh: "watch" },
      { id: "data-2", name: "y.json", ref: "https://x/y.json", format: "json", match: "auto", refresh: "interval", every: 60 },
      { id: "data-1-2", name: "b.csv", ref: "b.csv", format: "csv", key: "id", match: "id", refresh: "manual" },
    ]);
  });
});
