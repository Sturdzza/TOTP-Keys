import { afterEach, expect, setSystemTime, test } from "bun:test";
import { doubleTapMs, holdMs, type TotpKey } from "../src/actions/totp-key";
import { ProcessFailure } from "../src/system/process";
import {
  closeKeys,
  counterCode,
  counterRecord,
  createKey,
  firstLine,
  settle,
  tap,
  waitForGate,
  waitForHold
} from "./helpers/fake-key";

afterEach(closeKeys);

test("a press that ended early uses up no counter", async () => {
  for (const [settings, wait, end] of [
    [{ reveal: true }, holdMs + 60, (key: TotpKey) => key.up()],
    [{ lock: true }, doubleTapMs + 30, tap],
    [{}, 10, async () => setSystemTime(Date.now() + 7000)]
  ] as const) {
    const answer = Promise.withResolvers<string>();
    let saves = 0;
    const { key } = createKey(
      { hotp: true, ...settings },
      { getSecret: () => answer.promise, saveSecret: async () => void saves++ }
    );
    key.down();
    await Bun.sleep(wait);
    await end(key);
    answer.resolve(counterRecord(7));
    await settle();
    expect(saves).toBe(0);
  }
});

test("a counter is saved before its code is typed, never waits, and nothing is typed if saving fails", async () => {
  setSystemTime(28200);
  let record = counterRecord(7);
  let canSave = true;
  const { key, typed, lastImage, counters } = createKey(
    { hotp: true, reveal: true },
    {
      getSecret: async () => record,
      saveSecret: async (_, next) => {
        if (!canSave) throw new ProcessFailure();
        record = next;
      }
    }
  );
  await tap(key);
  expect(typed[0]).toMatchObject({ code: counterCode(7), start: 28200, expires: 28200 + 90000 });
  expect(record).toBe(counterRecord(8));
  await waitForGate();
  key.down();
  await waitForHold();
  expect(lastImage()).toContain(firstLine(counterCode(8)));
  await key.up();
  expect(record).toBe(counterRecord(9));
  // The open settings page hears about both.
  expect(counters).toEqual([8, 9]);
  canSave = false;
  await tap(key);
  expect(typed).toHaveLength(1);
  expect(lastImage()).toContain(">Error<");
});

test("only a Mac that refuses typing gives the counter back, unless a copy of the key used one since", async () => {
  for (const [reason, usedSince, left] of [
    ["access", undefined, 7],
    ["access", 9, 9],
    // Part of the code may be typed already.
    ["focus", undefined, 8]
  ] as const) {
    let record = counterRecord(7);
    const { key, desktop, counters } = createKey(
      { hotp: true },
      {
        getSecret: async () => record,
        saveSecret: async (_, next) => {
          record = next;
        }
      }
    );
    desktop.typeCode = async () => {
      if (usedSince) record = counterRecord(usedSince);
      throw new ProcessFailure(reason);
    };
    await tap(key);
    expect(record).toBe(counterRecord(left));
    expect(counters).toEqual(left === 7 ? [8, 7] : [8]);
  }
});

test("a counter that is saved too slowly never types a late code", async () => {
  setSystemTime(10000);
  const { key, typed, lastImage } = createKey(
    { hotp: true },
    { getSecret: async () => counterRecord(0), saveSecret: async () => void setSystemTime(16100) }
  );
  await tap(key);
  expect(typed).toHaveLength(0);
  expect(lastImage()).toContain(">Expired<");
});

test("a locked computer never uses up a counter, whether the key types, copies or shows", async () => {
  setSystemTime(10000);
  let saves = 0;
  for (const [copy, reason, word] of [
    [false, "focus", "Canceled"],
    [true, "focus", "Canceled"],
    [true, "starting", "Not ready"]
  ] as const) {
    const { key, desktop, lastImage, typed, copied, problems } = createKey(
      { hotp: true, copy, reveal: true },
      { getSecret: async () => counterRecord(0), saveSecret: async () => void saves++ }
    );
    desktop.captureActiveApp = desktop.findActiveApp = async () => {
      throw new ProcessFailure(reason);
    };
    await tap(key);
    expect(lastImage()).toContain(`>${word}<`);
    await waitForGate();
    await key.runStep();
    await waitForGate();
    key.down();
    await waitForHold();
    await key.up();
    expect([...typed, ...copied]).toHaveLength(0);
    expect(problems).toHaveLength(3);
  }
  expect(saves).toBe(0);
});
