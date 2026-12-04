// The running platform's implementation of the seam (types.ts).
import { macPlatform } from "./mac";
import type { Platform } from "./types";
import { winPlatform } from "./win";

export const platform: Platform = process.platform === "win32" ? winPlatform : macPlatform;
export type { Platform, StagedUpdate } from "./types";
