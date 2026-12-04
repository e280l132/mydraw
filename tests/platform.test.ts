import { describe, expect, it } from "vitest";
import {
  addPathEntry,
  appCommand,
  appCommandDir,
  appRootOfExe,
  claudeCandidates,
  defaultUserData,
  exeOf,
  installerName,
  npmShimTarget,
  onPath,
  platformOf,
  removePathEntry,
  resourcesOf,
} from "../shared/platform";
import { expandWinEnv, parseRegValue } from "../shared/winRegistry";

const WIN_ROOT = "C:\\Users\\jo\\AppData\\Local\\Programs\\mydraw";

describe("platform paths", () => {
  it("maps node platforms", () => {
    expect(platformOf("win32")).toBe("win");
    expect(platformOf("darwin")).toBe("mac");
  });

  it("finds the app root from the exe", () => {
    expect(appRootOfExe("/Applications/mydraw.app/Contents/MacOS/mydraw", "mac")).toBe("/Applications/mydraw.app");
    expect(appRootOfExe("/usr/bin/node", "mac")).toBeNull();
    expect(appRootOfExe(`${WIN_ROOT}\\mydraw.exe`, "win")).toBe(WIN_ROOT);
    expect(appRootOfExe(`${WIN_ROOT}\\MYDRAW.EXE`, "win")).toBe(WIN_ROOT);
    expect(appRootOfExe("C:\\x\\node_modules\\electron\\dist\\electron.exe", "win")).toBeNull();
  });

  it("knows where things are inside the app", () => {
    expect(exeOf("/Applications/mydraw.app", "mac")).toBe("/Applications/mydraw.app/Contents/MacOS/mydraw");
    expect(resourcesOf("/Applications/mydraw.app", "mac")).toBe("/Applications/mydraw.app/Contents/Resources");
    expect(appCommand("/Applications/mydraw.app", "mac")).toBe("/Applications/mydraw.app/Contents/Resources/bin/mydraw");
    expect(exeOf(WIN_ROOT, "win")).toBe(`${WIN_ROOT}\\mydraw.exe`);
    expect(exeOf(`${WIN_ROOT}\\`, "win")).toBe(`${WIN_ROOT}\\mydraw.exe`);
    expect(appCommand(WIN_ROOT, "win")).toBe(`${WIN_ROOT}\\resources\\bin\\mydraw.cmd`);
    expect(appCommandDir(WIN_ROOT, "win")).toBe(`${WIN_ROOT}\\resources\\bin`);
  });

  it("knows Electron's userData folder", () => {
    expect(defaultUserData("mac", "/Users/u", {})).toBe("/Users/u/Library/Application Support/mydraw");
    expect(defaultUserData("win", "C:\\Users\\jo", { APPDATA: "C:\\Users\\jo\\AppData\\Roaming" })).toBe("C:\\Users\\jo\\AppData\\Roaming\\mydraw");
    expect(defaultUserData("win", "C:\\Users\\jo", {})).toBe("C:\\Users\\jo\\AppData\\Roaming\\mydraw");
  });

  it("names the installers", () => {
    expect(installerName("0.9.0", "mac")).toBe("mydraw-0.9.0-arm64.dmg");
    expect(installerName("0.9.0", "win")).toBe("mydraw-0.9.0-x64-setup.exe");
  });
});

describe("PATH lists", () => {
  it("checks the Mac PATH", () => {
    expect(onPath("/usr/bin:/Users/u/.local/bin/", "/Users/u/.local/bin")).toBe(true);
    expect(onPath("/usr/bin", "/Users/u/.local/bin")).toBe(false);
  });

  it("checks the Windows PATH (any case, quotes, trailing slashes)", () => {
    const dir = `${WIN_ROOT}\\resources\\bin`;
    expect(onPath(`C:\\Windows;${dir.toUpperCase()}\\`, dir, "win")).toBe(true);
    expect(onPath(`C:\\Windows;"${dir}"`, dir, "win")).toBe(true);
    expect(onPath("C:\\Windows;;", dir, "win")).toBe(false);
  });

  it("adds and removes a Windows PATH entry", () => {
    const dir = "C:\\p\\mydraw\\resources\\bin";
    expect(addPathEntry("", dir, "win")).toBe(dir);
    expect(addPathEntry("%USERPROFILE%\\.local\\bin;", dir, "win")).toBe(`%USERPROFILE%\\.local\\bin;${dir}`);
    expect(addPathEntry(`a;${dir}\;b`, dir, "win")).toBe(`a;${dir}\;b`);
    expect(removePathEntry(`a;${dir};b;C:\\P\\MYDRAW\\resources\\bin\\`, dir, "win")).toBe("a;b");
    expect(removePathEntry(dir, dir, "win")).toBe("");
    expect(removePathEntry("a;;b", dir, "win")).toBe("a;;b");
  });
});

describe("Claude Code on Windows", () => {
  it("lists the usual places", () => {
    expect(claudeCandidates("/Users/u")[0]).toBe("/Users/u/.local/bin/claude");
    const c = claudeCandidates("C:\\Users\\jo", "win", { APPDATA: "C:\\Users\\jo\\AppData\\Roaming" });
    expect(c[0]).toBe("C:\\Users\\jo\\.local\\bin\\claude.exe");
    expect(c).toContain("C:\\Users\\jo\\AppData\\Roaming\\npm\\claude.cmd");
  });

  it("reads npm .cmd shims", () => {
    const js = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
    expect(npmShimTarget(js, "C:\\npm")).toEqual({ script: "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js" });
    const exe = 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';
    expect(npmShimTarget(exe, "C:\\npm")).toEqual({ exe: "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe" });
    expect(npmShimTarget("@echo off\r\nclaude-real %*", "C:\\npm")).toBeNull();
  });
});

describe("Windows registry values", () => {
  it("reads reg query output", () => {
    const out = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\x\r\n\r\n";
    expect(parseRegValue(out, "Path")).toEqual({ type: "REG_EXPAND_SZ", value: "%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\x" });
    expect(parseRegValue("\r\nHKEY_CURRENT_USER\\Environment\r\n    PATH    REG_SZ    C:\\a b\r\n", "Path")).toEqual({ type: "REG_SZ", value: "C:\\a b" });
    expect(parseRegValue("    Path    REG_SZ    \r\n", "Path")).toEqual({ type: "REG_SZ", value: "" });
    expect(parseRegValue("ERROR: nothing", "Path")).toBeNull();
  });

  it("expands %VARS% like Windows", () => {
    expect(expandWinEnv("%UserProfile%\\bin;%NOPE%;x", { USERPROFILE: "C:\\Users\\jo" })).toBe("C:\\Users\\jo\\bin;%NOPE%;x");
  });
});
