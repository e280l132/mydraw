import { describe, expect, it } from "vitest";
import { mcpServerSpec } from "../shared/platform";
import { bundleCommand, canReplaceCommand, claudeCandidates, claudeStateOf, commandStateOf, describeMcp, isBundleCommand, locationOf, mcpAddArgs, mcpEntryOf, onPath, pickTarget, targetOf } from "../shared/setup";

const APPS = ["/Applications", "/Users/u/Applications"];

describe("setup", () => {
  it("judges where the app runs", () => {
    expect(locationOf("/Applications/mydraw.app", APPS).state).toBe("ok");
    expect(locationOf("/Users/u/Applications/mydraw.app", APPS).state).toBe("ok");
    expect(locationOf("/Users/u/Downloads/mydraw.app", APPS)).toEqual({ state: "move", reason: "mydraw is in /Users/u/Downloads" });
    expect(locationOf("/private/var/folders/x/AppTranslocation/y/d/mydraw.app", APPS).reason).toMatch(/temporary/);
    expect(locationOf("/Volumes/mydraw/mydraw.app", APPS).reason).toMatch(/disk image/);
    expect(locationOf(null, APPS).state).toBe("dev");
  });

  it("offers ~/Applications when /Applications is not writable (no admin rights)", () => {
    expect(pickTarget(true)).toBe("system");
    expect(pickTarget(false)).toBe("user");
  });

  it("knows which target folder holds the app", () => {
    const targets = { system: { dir: "/Applications" }, user: { dir: "/Users/u/Applications" } };
    expect(targetOf("/Applications/mydraw.app", targets)).toBe("system");
    expect(targetOf("/Users/u/Applications/mydraw.app", targets)).toBe("user");
    expect(targetOf("/Users/u/Downloads/mydraw.app", targets)).toBeUndefined();
    expect(targetOf(null, targets)).toBeUndefined();
  });

  it("reads the command link", () => {
    const want = bundleCommand("/Applications/mydraw.app");
    expect(want).toBe("/Applications/mydraw.app/Contents/Resources/bin/mydraw");
    expect(commandStateOf(null, want)).toBe("missing");
    expect(commandStateOf(want, want)).toBe("installed");
    expect(commandStateOf("/old/mydraw.app/Contents/Resources/bin/mydraw", want)).toBe("other");
    expect(commandStateOf("", want)).toBe("other");
    expect(canReplaceCommand(null)).toBe(true);
    expect(canReplaceCommand("/old/mydraw.app/Contents/Resources/bin/mydraw")).toBe(true);
    expect(canReplaceCommand("/Users/u/Projects/mydraw/bin/mydraw.mjs")).toBe(false);
    expect(canReplaceCommand("")).toBe(false);
    expect(isBundleCommand("/x/mydraw.app/Contents/Resources/bin/mydraw")).toBe(true);
  });

  it("reads Claude Code's registration", () => {
    const cmd = bundleCommand("/Applications/mydraw.app");
    const spec = mcpServerSpec("/Applications/mydraw.app", "mac");
    expect(spec).toEqual({ command: cmd, args: ["mcp"] });
    expect(mcpEntryOf(null)).toBeNull();
    expect(mcpEntryOf({ mcpServers: {} })).toBeNull();
    const ours = { type: "stdio", command: cmd, args: ["mcp"] };
    const dev = { type: "stdio", command: "node", args: ["/Users/u/Projects/mydraw/mcp/dist/index.js"] };
    expect(mcpEntryOf({ mcpServers: { mydraw: ours } })).toBe(ours);
    expect(claudeStateOf(null, spec)).toBe("missing");
    expect(claudeStateOf(ours, spec)).toBe("connected");
    expect(claudeStateOf(dev, spec)).toBe("other");
    expect(claudeStateOf({ command: "/old/mydraw.app/Contents/Resources/bin/mydraw", args: ["mcp"] }, spec)).toBe("other");
    expect(describeMcp(dev)).toBe("node /Users/u/Projects/mydraw/mcp/dist/index.js");
    expect(describeMcp({ url: "https://x" })).toBe("https://x");
  });

  it("builds the claude arguments and finds candidates", () => {
    expect(mcpAddArgs({ command: "/A/mydraw", args: ["mcp"] })).toEqual(["mcp", "add", "--scope", "user", "mydraw", "--", "/A/mydraw", "mcp"]);
    expect(claudeCandidates("/Users/u")[0]).toBe("/Users/u/.local/bin/claude");
    expect(onPath("/usr/bin:/Users/u/.local/bin/", "/Users/u/.local/bin")).toBe(true);
    expect(onPath("/usr/bin", "/Users/u/.local/bin")).toBe(false);
  });
});

describe("setup on Windows", () => {
  const root = "C:\\Users\\Jo Smith\\AppData\\Local\\Programs\\mydraw";
  const spec = mcpServerSpec(root, "win");

  it("registers the exe in Node mode on bin\\mydraw.mjs", () => {
    expect(spec).toEqual({
      command: `${root}\\mydraw.exe`,
      args: [`${root}\\resources\\bin\\mydraw.mjs`, "mcp"],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    });
    expect(mcpAddArgs(spec)).toEqual(["mcp", "add", "--scope", "user", "mydraw", "-e", "ELECTRON_RUN_AS_NODE=1", "--", spec.command, ...spec.args]);
  });

  it("reads the registration, env included", () => {
    expect(claudeStateOf({ type: "stdio", command: spec.command, args: spec.args, env: { ELECTRON_RUN_AS_NODE: "1" } } as never, spec)).toBe("connected");
    expect(claudeStateOf({ command: spec.command, args: spec.args }, spec)).toBe("other");
    expect(claudeStateOf({ command: spec.command, args: ["mcp"], env: { ELECTRON_RUN_AS_NODE: "1" } }, spec)).toBe("other");
  });
});
