import { expect, mock, test } from "bun:test";
import childProcess from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepScriptWaiting, ProcessFailure, run, runScript } from "../src/system/process";
import { fakePowerShell } from "./helpers/fake-powershell";

// Lets a test refuse to start any process.
const { spawn } = childProcess;
let refusesToStart = false;
let refusedStarts = 0;
mock.module("node:child_process", () => ({
  ...childProcess,
  spawn(...args: Parameters<typeof spawn>) {
    if (!refusesToStart) return spawn(...args);
    refusedStarts++;
    throw Error("Refused");
  }
}));

const startBun = (code: string) => spawn(process.execPath, ["-e", code]);

test("a script that reported its work may outlive the time limit, and a silent one may not", async () => {
  const file = join(tmpdir(), `totp-keys-${crypto.randomUUID()}`);
  const cleansUpLater = `process.stdout.write("DONE");
    setTimeout(() => Bun.write(${JSON.stringify(file)}, "cleaned"), 1300)`;
  expect(await run(startBun(cleansUpLater), { timeoutMs: 1000, doneMarker: "DONE" })).toBe("DONE");
  const staysSilent = startBun("setTimeout(() => {}, 5000)");
  await expect(run(staysSilent, { timeoutMs: 1000 })).rejects.toThrow(ProcessFailure);
  await Bun.sleep(700);
  expect(await Bun.file(file).text()).toBe("cleaned");
  await Bun.file(file).delete();
});

test("a failure is told apart by its own words", async () => {
  // Nobody reads the long input, as when a script is refused before it starts.
  const longInput = "x".repeat(1e6);
  for (const [text, reason] of [
    ["execution error: Error: Not authorized to send Apple events to System Events. (-1743)", "automation"],
    ["execution error: Error: osascript is not allowed to send keystrokes. (1002)", "access"],
    ["execution error: Error: osascript is not allowed assistive access. (-1719)", "access"],
    ["FullyQualifiedErrorId : ScriptContainedMaliciousContent", "blocked"]
  ])
    for (const input of ["", longInput]) {
      const failing = startBun(`console.error(${JSON.stringify(text)}); process.exit(1)`);
      await expect(run(failing, { input })).rejects.toMatchObject({ reason });
    }
  await expect(run(startBun("process.exit(0)"), { input: longInput })).rejects.toThrow(ProcessFailure);
  await expect(run(startBun("process.exit(44)"))).rejects.toMatchObject({ reason: "missing" });
});

test.skipIf(process.platform === "win32")(
  "a waiting script answers at once, works only once and is replaced",
  async () => {
    const { program, use, remove } = fakePowerShell();
    // Takes 400 ms to start, then answers with its process number and what it was sent.
    use('#!/bin/sh\nsleep 0.4\necho "$$ $(cat)"\n');
    const waitForStart = () => Bun.sleep(600);
    const runTimed = async (signal?: AbortSignal) => {
      const start = performance.now();
      const [processId, text] = (await runScript("script", ["code"], { signal })).split(" ");
      expect(text).toBe("code");
      return { processId, wasWaiting: performance.now() - start < 250 };
    };
    try {
      expect((await runTimed()).wasWaiting).toBe(false);
      keepScriptWaiting("script");
      keepScriptWaiting("script");
      await waitForStart();
      // Only one waits, so a second run at the same time starts its own.
      const both = await Promise.all([runTimed(), runTimed()]);
      expect(both.map(({ wasWaiting }) => wasWaiting)).toEqual([true, false]);
      await waitForStart();
      const next = await runTimed();
      expect(next.wasWaiting).toBe(true);
      expect(new Set([...both, next].map(({ processId }) => processId)).size).toBe(3);

      // A canceled press ends the script, before or during its work, and the next press still finds one waiting.
      await waitForStart();
      await expect(runTimed(AbortSignal.abort())).rejects.toThrow(ProcessFailure);
      await expect(runTimed(AbortSignal.timeout(50))).rejects.toThrow(ProcessFailure);
      await waitForStart();
      expect((await runTimed()).wasWaiting).toBe(true);

      // A replacement that can't start leaves the result alone. Node throws for some of these errors.
      await waitForStart();
      refusesToStart = true;
      expect((await runTimed()).wasWaiting).toBe(true);
      await Bun.sleep(20);
      expect(refusedStarts).toBe(1);
      // The next tap then fails in a way the key can explain.
      await expect(runTimed()).rejects.toThrow(ProcessFailure);
      await Bun.sleep(20);
      refusesToStart = false;
      keepScriptWaiting("script");

      // One that ends while it waits is not used.
      await waitForStart();
      Bun.spawnSync(["pkill", "-f", program]);
      await Bun.sleep(100);
      expect((await runTimed()).wasWaiting).toBe(false);
    } finally {
      Bun.spawnSync(["pkill", "-f", program]);
      remove();
    }
  },
  10000
);

test.skipIf(process.platform !== "darwin")("a Mac script gets its values with their types", async () => {
  const echo = `const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
    ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding))`;
  expect(await runScript(echo, ["012345", 5, true])).toBe('["012345",5,true]');
});
