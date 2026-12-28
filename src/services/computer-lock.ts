import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { system } from "../system/system";

// Asks a helper every second whether this user's unlocked session is on screen. No answer counts as locked, so a
// code never stays visible because the helper ended or the computer slept.
const askEveryMs = 1000;
const answerLifeMs = 2500;
const maxSilenceMs = 10_000;

let helper: ChildProcessWithoutNullStreams | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
// When the question was asked that still has no answer, or 0.
let waitingSince = 0;
// When the last question was asked that got "unlocked" as its answer, or 0.
let unlockedAt = 0;

export const isComputerUnlocked = () => Math.abs(Date.now() - unlockedAt) < answerLifeMs;

export function watchComputerLock(isNeeded: boolean) {
  if (isNeeded === !!timer) return;
  waitingSince = unlockedAt = 0;
  if (isNeeded) {
    timer = setInterval(ask, askEveryMs);
    ask();
    return;
  }
  clearInterval(timer);
  timer = undefined;
  helper?.kill();
  helper = undefined;
}

function ask() {
  const now = Date.now();
  const isWaiting = waitingSince > 0;
  if (isWaiting && Math.abs(now - waitingSince) < maxSilenceMs) return;
  if (isWaiting) helper?.kill();
  try {
    if (isWaiting || !helper) helper = startHelper();
    helper.stdin.write("\n");
  } catch {
    // Windows can refuse to start a process. The code stays hidden, and this tries again later.
    helper = undefined;
  }
  waitingSince = now;
}

function startHelper() {
  const child = system().startScript(system().lockHelper);
  const forget = () => {
    if (helper === child) helper = undefined;
  };
  child.on("error", forget).on("close", forget);
  child.stdin.on("error", forget);
  child.stderr.resume();
  child.stdout.setEncoding("utf8").on("data", (data: string) => {
    const answer = data.trim();
    // Windows can send the line ending on its own.
    if (helper !== child || !answer) return;
    unlockedAt = answer === "1" ? waitingSince : 0;
    waitingSince = 0;
  });
  return child;
}
