import type { ChildProcessWithoutNullStreams } from "node:child_process";

// Existing setup keys are stored under this name, so it can't change.
export const serviceName = "com.sturdza.totp";
export type CredentialOperation = "get" | "save" | "delete";

// What the plugin needs from an operating system. Each system has a file that provides it.
// Scripts report the active app as a number, as "own" for Stream Deck itself, or as 0 while the computer is locked.
// They report problems on stderr, with the words that process.ts looks for.
export type System = {
  // The password store, as the user knows it.
  vaultName: string;
  startScript(script: string): ChildProcessWithoutNullStreams;

  // Scripts that do one job and end.
  typeCode: string;
  copyCode: string;
  readClipboard: string;
  findActiveApp: string;

  // Scripts that keep running and answer each line they get.
  activeAppHelper: string;
  lockHelper: string;
};
