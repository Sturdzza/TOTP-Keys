import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { isMac, system } from "./system";

// What stderr says about a failure. The first match counts.
const failurePatterns = [
  [/FOCUS_CHANGED/, "focus"],
  [/CODE_EXPIRED/, "expired"],
  [/KEY_HELD/, "held"],
  [/-1743|not authorized/i, "automation"],
  [/-1719|1002|assistive access/i, "access"],
  [/CREDENTIAL_NOT_FOUND/, "missing"],
  [/NOT_INSTALLED/, "install"],
  // PowerShell forbidden or limited by a work computer, or a script refused by an antivirus.
  [/CannotDefineNewType|language mode|MaliciousContent/i, "blocked"]
] as const;
export type FailureReason = (typeof failurePatterns)[number][1] | "own" | "starting" | "failed";

export const failureReason = (stderr: string): FailureReason =>
  failurePatterns.find(([pattern]) => pattern.test(stderr))?.[1] ?? "failed";

// Carries only a reason. Arguments, input and raw error text could hold a secret.
export class ProcessFailure extends Error {
  constructor(readonly reason: FailureReason = "failed") {
    super("Operating system request failed");
  }
}
const startFailure = () => new ProcessFailure(process.platform === "win32" ? "blocked" : "failed");

// Keychain's tool ends with this status when there is no such item.
const keychainItemNotFound = 44;

type RunOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  // Text that means the work is done, although the process keeps running to clean up later.
  doneMarker?: string;
};

// Sends the input to a process and returns what it prints.
export function run(
  child: ChildProcessWithoutNullStreams,
  { input = "", signal, timeoutMs = 20_000, doneMarker }: RunOptions & { input?: string } = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let inputFailed = false;
    const timeout = setTimeout(() => child.kill(), timeoutMs);
    const abort = () => {
      child.kill();
      reject(new ProcessFailure());
    };

    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
      if (!doneMarker || !stdout.includes(doneMarker)) return;
      clearTimeout(timeout);
      resolve(stdout);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    // A refused script never reads its input. Wait for its last words, because they say why.
    child.stdin.on("error", () => {
      inputFailed = true;
    });
    child.on("error", () => reject(startFailure()));
    child.on("close", (status) => {
      clearTimeout(timeout);
      if (status === 0 && !inputFailed) resolve(stdout.replace(/\r?\n$/, ""));
      else reject(new ProcessFailure(status === keychainItemNotFound ? "missing" : failureReason(stderr)));
    });

    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else child.stdin.end(input);
  });
}

// Starting a script takes long enough to notice at a tap, so one copy of each script that a tap needs waits for its
// input. A copy works once and ends, so it never keeps a secret.
const waitingScripts = new Map<string, ChildProcessWithoutNullStreams | undefined>();

export function keepScriptWaiting(script: string) {
  if (waitingScripts.get(script)) return;
  let child: ChildProcessWithoutNullStreams;
  try {
    child = system().startScript(script);
  } catch {
    // The next tap tries again and says why.
    waitingScripts.set(script, undefined);
    return;
  }
  waitingScripts.set(script, child);
  const forget = () => {
    if (waitingScripts.get(script) === child) waitingScripts.set(script, undefined);
  };
  child.on("error", forget).on("exit", forget);
  child.stdin.on("error", forget);
}

// Runs one of the system's scripts. The values go through stdin, because other programs can read process arguments.
export async function runScript(script: string, values: unknown[] = [], options: RunOptions = {}) {
  const usesWaitingCopy = waitingScripts.has(script);
  const waiting = waitingScripts.get(script);
  if (usesWaitingCopy) waitingScripts.set(script, undefined);
  // PowerShell gets plain lines, because it can log what a command such as ConvertFrom-Json receives.
  const input = isMac() ? JSON.stringify(values) : values.join("\n");
  try {
    return await run(waiting ?? system().startScript(script), { ...options, input });
  } catch (error) {
    throw error instanceof ProcessFailure ? error : startFailure();
  } finally {
    // Starting the next copy blocks for a moment, so this result goes first.
    if (usesWaitingCopy) setImmediate(() => keepScriptWaiting(script));
  }
}
