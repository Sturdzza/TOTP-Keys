import { keepScriptWaiting, ProcessFailure, runScript } from "../system/process";
import { system } from "../system/system";
import { captureActiveApp, findActiveApp } from "./active-app";
import { isComputerUnlocked } from "./computer-lock";

// Times are in milliseconds since 1970. "start" can be in the future, to wait for the next code.
export type CopyRequest = { code: string; start: number; expires: number };
export type TypeRequest = CopyRequest & { app: string; delay: number; enter: boolean };

// What a key does on the user's computer. Tests replace it with a stand-in.
export interface Desktop {
  captureActiveApp(signal: AbortSignal): Promise<string>;
  findActiveApp(signal: AbortSignal): Promise<string>;
  // Types only while the given app stays active.
  typeCode(request: TypeRequest, signal: AbortSignal): Promise<void>;
  copyCode(request: CopyRequest, signal: AbortSignal): Promise<void>;
  isUnlocked(): boolean;
}

// Enough to wait for the next code, type it slowly and press Enter.
const timeoutMs = 30_000;
// How long a copied code stays. Most websites still accept a code shortly after it expires.
const minCopyLifeMs = 30_000;
const maxCopyLifeMs = 90_000;

export const desktop: Desktop = {
  captureActiveApp,
  findActiveApp,
  isUnlocked: isComputerUnlocked,

  async typeCode({ app, code, delay, start, expires, enter }, signal) {
    if (!isCode(code) || !/^[1-9]\d*$/.test(app)) throw new ProcessFailure();
    await runScript(system().typeCode, [app, code, delay, start, expires, enter], { signal, timeoutMs });
  },

  async copyCode({ code, start, expires }, signal) {
    if (!isCode(code)) throw new ProcessFailure();
    const clearAt = Math.max(start + minCopyLifeMs, Math.min(expires, start + maxCopyLifeMs));
    const values = [code, start, expires, clearAt];
    await runScript(system().copyCode, values, { signal, timeoutMs, doneMarker: "COPIED" });
  }
};

const isCode = (code: string) => /^\d{6,8}$/.test(code);

export const readClipboard = () => runScript(system().readClipboard);
export const prepareTyping = () => keepScriptWaiting(system().typeCode);
export const prepareCopying = () => keepScriptWaiting(system().copyCode);
