import { afterAll, test as anyTest, expect, setSystemTime } from "bun:test";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TotpAction } from "../src/actions/totp-action";
import { watchComputerLock } from "../src/services/computer-lock";
import { desktop } from "../src/services/desktop";
import { SystemSecretStore } from "../src/services/secret-store";
import { defaultOptions, type Settings } from "../src/shared/settings";
import { fakePowerShell } from "./helpers/fake-powershell";
import { until } from "./helpers/until";

// Windows can't run the shell scripts that play PowerShell.
const test = anyTest.skipIf(process.platform === "win32");
const powerShell = fakePowerShell();
const { signal } = new AbortController();
const secret = "JBSWY3DPEHPK3PXP";

afterAll(() => {
  setSystemTime();
  watchComputerLock(false);
  powerShell.remove();
});

// A helper that answers every line with the text of a file. Without the file it stays silent.
const answerFile = join(powerShell.folder, "answer");
const useHelper = (ending: string) =>
  powerShell.use(`#!/bin/sh
printf HELPER_READY >&2
while read -r _; do cat '${answerFile}' 2>/dev/null || sleep 5; ${ending}; done
`);
const beSilent = () => rmSync(answerFile);
function answer(text: string) {
  // Replaced in one step, so the helper never reads half a change.
  writeFileSync(`${answerFile}.new`, text);
  renameSync(`${answerFile}.new`, answerFile);
}

test("one Windows helper answers tap after tap, and a silent one is replaced", async () => {
  useHelper("printf '\\r\\n'");
  const captureApp = () => desktop.captureActiveApp(signal).catch((error) => error.reason);
  const untilAppIs = (app: string) => until(async () => (await captureApp()) === app);
  answer("42");
  expect(await captureApp()).toBe("starting");
  await untilAppIs("42");
  for (let i = 0; i < 12; i++) expect(await captureApp()).toBe("42");
  // Two at once can't share one answer.
  expect(await Promise.all([captureApp(), captureApp()])).toEqual(["42", "starting"]);
  answer("0");
  expect(await captureApp()).toBe("focus");
  beSilent();
  expect(await captureApp()).toBe("starting");
  answer("77");
  await untilAppIs("77");

  // One that hangs while starting gets fifteen seconds.
  const hangs = join(powerShell.folder, "hangs");
  writeFileSync(powerShell.program, `#!/bin/sh\n: > '${hangs}'\nexec sleep 30\n`);
  beSilent();
  expect(await captureApp()).toBe("starting");
  await until(() => existsSync(hangs));
  useHelper("printf '\\r\\n'");
  answer("78");
  for (const waitedMs of [14000, 16000]) {
    setSystemTime(Date.now() + waitedMs);
    expect(await captureApp()).toBe("starting");
    setSystemTime();
    // Replaced too early, it would answer the next question.
    if (waitedMs === 14000) await Bun.sleep(300);
  }
  await untilAppIs("78");
});

test("a split answer never looks like a lock, and a real lock is seen", async () => {
  // Windows can send the line ending late.
  useHelper("sleep 0.05; printf '\\r\\n'");
  answer("1");
  expect(desktop.isUnlocked()).toBe(false);
  watchComputerLock(true);
  await until(desktop.isUnlocked);
  for (let i = 0; i < 80; i++) {
    expect(desktop.isUnlocked()).toBe(true);
    await Bun.sleep(20);
  }
  answer("0");
  await until(() => !desktop.isUnlocked());
  answer("1");
  await until(desktop.isUnlocked);
  // One that falls silent counts as locked, and is replaced after ten seconds.
  beSilent();
  await until(() => !desktop.isUnlocked());
  answer("1");
  setSystemTime(Date.now() + 11000);
  await until(desktop.isUnlocked);
  setSystemTime();
  watchComputerLock(false);
  expect(desktop.isUnlocked()).toBe(false);
}, 10000);

test("each Windows script gets its values in the order it reads them, and a copy lasts 30 to 90 seconds", async () => {
  const inputFile = join(powerShell.folder, "input");
  powerShell.use(`#!/bin/sh
cat > '${inputFile}'
printf COPIED
case "$5" in *SetDataObject*) sleep 9;; esac
`);
  const lastInput = () => readFileSync(inputFile, "utf8").split("\n");
  const code = { code: "012345", start: 10000 };
  for (const [expires, clearAt] of [
    [20000, 40000],
    [50000, 50000],
    [900000, 100000]
  ]) {
    await desktop.copyCode({ ...code, expires }, signal);
    expect(lastInput()).toEqual(["012345", "10000", String(expires), String(clearAt)]);
  }
  await desktop.typeCode({ ...code, app: "42", delay: 5, expires: 20000, enter: true }, signal);
  expect(lastInput()).toEqual(["42", "012345", "5", "10000", "20000", "true"]);
  const id = crypto.randomUUID();
  await new SystemSecretStore().saveSecret(id, "JBSWY3DP");
  expect(lastInput()).toEqual([`com.sturdza.totp:${id}`, "JBSWY3DP"]);
});

// Otherwise a setup key in a locked store would look lost and be replaced, or look deleted and stay.
test("only a record that isn't there counts as missing", async () => {
  const store = new SystemSecretStore();
  for (const [error, status] of [
    ["CREDENTIAL_NOT_FOUND", "fulfilled"],
    ["CredRead failed: 5", "rejected"]
  ] as const) {
    powerShell.use(`#!/bin/sh\necho '${error}' >&2\nexit 1\n`);
    const id = crypto.randomUUID();
    const results = await Promise.allSettled([store.getSecret(id), store.deleteSecret(id)]);
    expect(results.map((result) => result.status)).toEqual([status, status]);
  }
});

const createEvent = (id: string, settings: Settings = {}) =>
  ({
    action: {
      id,
      isKey: () => true,
      isInMultiAction: () => false,
      setImage: async () => {},
      showAlert: async () => {}
    },
    payload: { settings: { ...defaultOptions, ...settings } }
  }) as never;

// Without this, a tap still works but waits for PowerShell to start and to close.
test("keys start the Windows scripts that their taps need, and a read ends with its line", async () => {
  const startedFile = join(powerShell.folder, "started");
  writeFileSync(startedFile, "");
  powerShell.use(`#!/bin/sh
case "$5" in
*HELPER_READY*) name=helper;; *'$done = [CredMan]::CredRead'*) name=read;; *'$done = [CredMan]::CredWrite'*) name=save;;
*WaitForTarget*) name=type;; *SetDataObject*) name=copy;; esac
echo $name >> '${startedFile}'
cat > /dev/null
echo ${secret}
sleep 3
`);
  const startedScripts = () =>
    readFileSync(startedFile, "utf8").replaceAll("helper\n", "").trim().split("\n").sort().join(" ");
  const totpAction = new TotpAction();
  const keys: string[] = [];
  const expectStarted = async (settings: Settings, expected: string) => {
    const id = `key ${keys.length}`;
    keys.push(id);
    totpAction.onWillAppear(createEvent(id, settings));
    await until(() => startedScripts() === expected);
    // Time for one that should not start.
    await Bun.sleep(100);
    expect(startedScripts()).toBe(expected);
  };
  const accountId = crypto.randomUUID();
  await expectStarted({}, "");
  await expectStarted({ accountId, copy: true }, "copy read");
  // A held tap types.
  await expectStarted({ accountId, copy: true, holdEnter: true }, "copy read type");
  await expectStarted({ accountId }, "copy read type");
  await expectStarted({ accountId, hotp: true }, "copy read save type");

  const start = performance.now();
  expect(await new SystemSecretStore().getSecret(accountId)).toBe(secret);
  expect(performance.now() - start).toBeLessThan(2000);
  for (const id of keys) totpAction.onWillDisappear(createEvent(id));
});
