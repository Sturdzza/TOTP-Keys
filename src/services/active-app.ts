import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { failureReason, ProcessFailure, runScript } from "../system/process";
import { isMac, system } from "../system/system";

// Tells which app is active. A helper waits for the question from the first account key on, so a tap never misses it.
type Helper = {
  child: ChildProcessWithoutNullStreams;
  state: "starting" | "ready" | "answering";
  startedAt: number;
};
const maxStartMs = 15_000;
const maxAnswerMs = 300;

let helper: Helper | undefined;
// Why the last helper couldn't run.
let problem: "blocked" | "install" | undefined;

export function prepareActiveApp() {
  if (helper) return;
  const onMac = isMac();
  let child: ChildProcessWithoutNullStreams;
  try {
    child = system().startScript(system().activeAppHelper);
  } catch {
    if (!onMac) problem = "blocked";
    return;
  }
  // The Mac's helper takes a question at any time. The others first say that they are ready.
  const started: Helper = { child, state: onMac ? "ready" : "starting", startedAt: Date.now() };
  helper = started;

  const forget = () => {
    if (helper === started) helper = undefined;
  };
  let stderr = "";
  child.stdin.on("error", forget);
  child.stderr.on("data", (data) => {
    stderr += data;
    if (helper !== started || started.state !== "starting" || !stderr.includes("HELPER_READY")) return;
    started.state = "ready";
    problem = undefined;
  });
  child.on("error", () => {
    if (!onMac) problem = "blocked";
    forget();
  });
  child.on("close", () => {
    const reason = failureReason(stderr);
    if (reason === "blocked" || reason === "install") problem = reason;
    forget();
  });
}

// The app that is active at a tap: its number, or "own" for Stream Deck itself. Fails while the computer is locked.
export async function captureActiveApp(signal: AbortSignal): Promise<string> {
  if (helper?.state !== "ready") {
    replaceStuckHelper();
    throw new ProcessFailure(problem ?? "starting");
  }
  const asked = helper;
  const onMac = isMac();
  asked.state = "answering";
  // The Mac's helper answers once, when its input ends.
  if (onMac) asked.child.stdin.end();
  else asked.child.stdin.write("\n");
  const app = await readLine(asked.child);
  if (app && !onMac) asked.state = "ready";
  else {
    stop(asked);
    // Starting the next helper blocks for a moment, so this answer goes first.
    setImmediate(prepareActiveApp);
  }
  if (!app) throw new ProcessFailure("starting");
  if (signal.aborted) throw new ProcessFailure("focus");
  return checked(app);
}

// The same without a helper. Slower, for a Multi Action step, which has no tap to time.
export async function findActiveApp(signal: AbortSignal): Promise<string> {
  return checked(await runScript(system().findActiveApp, [], { signal }));
}

function checked(app: string) {
  if (!/^(?:own|[1-9]\d*)$/.test(app)) throw new ProcessFailure("focus");
  return app;
}

// A helper that hangs while starting would make every later tap fail.
function replaceStuckHelper() {
  if (helper?.state === "starting" && Math.abs(Date.now() - helper.startedAt) > maxStartMs) stop(helper);
  prepareActiveApp();
}

function stop(stopped: Helper) {
  stopped.child.kill();
  if (helper === stopped) helper = undefined;
}

// Returns an empty text if the helper ends or takes too long.
function readLine(child: ChildProcessWithoutNullStreams) {
  return new Promise<string>((resolve) => {
    let text = "";
    const finish = (line: string) => {
      clearTimeout(timeout);
      child.stdout.off("data", read);
      child.off("close", giveUp);
      resolve(line.trim());
    };
    const giveUp = () => finish("");
    const read = (chunk: Buffer) => {
      text += chunk;
      if (text.includes("\n")) finish(text);
    };
    const timeout = setTimeout(giveUp, maxAnswerMs);
    child.stdout.on("data", read);
    child.on("close", giveUp);
  });
}
