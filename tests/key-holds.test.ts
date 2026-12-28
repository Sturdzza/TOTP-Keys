import { afterEach, expect, jest, setSystemTime, test } from "bun:test";
import { holdMs } from "../src/actions/totp-key";
import { ProcessFailure } from "../src/system/process";
import {
  closeKeys,
  counterRecord,
  createKey,
  firstLine,
  secret,
  settle,
  tap,
  timeCode,
  waitForGate,
  waitForHold,
  waitForRedraw
} from "./helpers/fake-key";

afterEach(closeKeys);

test("letting go hides a shown code, and a slow password store never shows or types one afterwards", async () => {
  setSystemTime(10000);
  const answer = Promise.withResolvers<string>();
  const shown = createKey({ reveal: true });
  const readingSlowly = createKey({ reveal: true }, { getSecret: () => answer.promise });
  const savingSlowly = createKey(
    { reveal: true, hotp: true },
    { getSecret: async () => counterRecord(0), saveSecret: async () => void (await answer.promise) }
  );
  const all = [shown, readingSlowly, savingSlowly];
  for (const { key } of all) key.down();
  await waitForHold();
  expect(shown.pictures.at(-1)?.onlyOnDevice).toBe(true);
  expect(shown.lastImage()).toContain(firstLine(timeCode()));
  for (const { key } of all) await key.up();
  answer.resolve(secret);
  await settle();
  for (const { pictures, typed } of all) {
    expect(pictures.at(-1)?.onlyOnDevice).toBe(false);
    expect(typed).toHaveLength(0);
  }
  for (const { pictures } of [readingSlowly, savingSlowly])
    expect(pictures.every(({ onlyOnDevice }) => !onlyOnDevice)).toBe(true);
});

test("a shown code goes away after ten seconds, also when the release gets lost", async () => {
  jest.useFakeTimers();
  try {
    const { key, pictures } = createKey({ reveal: true });
    key.down();
    for (const [ms, isShown] of [
      [9000, true],
      [2000, false]
    ] as const) {
      await jest.advanceTimersByTimeAsync(ms);
      expect(pictures.at(-1)?.onlyOnDevice).toBe(isShown);
    }
  } finally {
    jest.useRealTimers();
  }
});

test("a code that is held past the end of its period makes way for the next one", async () => {
  setSystemTime(29000);
  const { key, pictures, lastImage } = createKey({ reveal: true });
  key.down();
  await waitForHold();
  const isShown = (timestamp: number) => lastImage()?.includes(firstLine(timeCode(timestamp)));
  expect(isShown(29000)).toBe(true);
  setSystemTime(30001);
  await waitForRedraw();
  expect([isShown(30001), isShown(29000)]).toEqual([true, false]);
  await key.up();
  expect(pictures.at(-1)?.onlyOnDevice).toBe(false);
});

test("a locked computer or an unknown active app never shows a code, and the key says which it was", async () => {
  setSystemTime(10000);
  for (const [reason, word] of [
    ["focus", "Canceled"],
    ["starting", "Not ready"]
  ] as const) {
    const { key, desktop, pictures, lastImage } = createKey({ reveal: true });
    desktop.captureActiveApp = async () => {
      throw new ProcessFailure(reason);
    };
    key.down();
    await waitForHold();
    expect(lastImage()).toContain(`>${word}<`);
    expect(pictures.every(({ onlyOnDevice }) => !onlyOnDevice)).toBe(true);
    await key.up();
  }
});

test("with Enter on hold, a tap has no Enter and a hold types once with it, even on a key that copies", async () => {
  setSystemTime(10000);
  for (const copy of [false, true]) {
    const { key, typed, copied, pictures, lastImage, reports } = createKey({ holdEnter: true, copy });
    await tap(key);
    expect(copy ? copied : typed).toHaveLength(1);
    expect(typed.filter(({ enter }) => enter)).toHaveLength(0);
    await waitForGate();
    // It types while the key is still down, and letting go adds nothing.
    await key.down();
    await waitForHold();
    expect(lastImage()).toContain(">Typed<");
    await key.up();
    expect(typed.map(({ enter }) => enter)).toEqual(copy ? [true] : [false, true]);
    expect(copied).toHaveLength(copy ? 1 : 0);
    expect(reports.at(-1)).toBe("Code typed.");
    expect(pictures.every(({ onlyOnDevice }) => !onlyOnDevice)).toBe(true);
    await waitForGate();
    // Letting go can arrive just before the timer.
    await key.down();
    setSystemTime(Date.now() + holdMs);
    await key.up();
    expect(typed.at(-1)?.enter).toBe(true);
    expect(typed).toHaveLength(copy ? 2 : 3);
  }
});

test("with copying on hold, a tap types and a hold copies once", async () => {
  setSystemTime(10000);
  const { key, typed, copied, lastImage, reports } = createKey({ holdCopy: true, enter: true });
  await tap(key);
  expect([typed.length, copied.length]).toEqual([1, 0]);
  await waitForGate();
  await key.down();
  await waitForHold();
  expect(lastImage()).toContain(">Copied<");
  await key.up();
  expect([typed.length, copied.length]).toEqual([1, 1]);
  expect(reports.at(-1)).toBe("Code copied.");
});

test("letting go while a hold is still typing adds nothing", async () => {
  setSystemTime(10000);
  const { key, typed, desktop } = createKey({ holdEnter: true });
  const typing = Promise.withResolvers<void>();
  desktop.typeCode = async (request) => {
    typed.push(request);
    await typing.promise;
  };
  key.down();
  await waitForHold();
  await key.up();
  typing.resolve();
  await settle();
  expect(typed.map(({ enter }) => enter)).toEqual([true]);
});

test("on a busy computer, a tap that looks like a hold types nothing instead of pressing Enter", async () => {
  setSystemTime(10000);
  const { key, typed, reports } = createKey({ holdEnter: true });
  key.down();
  // The active app was read in time, so only the late release is left to notice.
  await Bun.sleep(10);
  setSystemTime(10000 + holdMs + 200);
  await key.up();
  expect(typed).toHaveLength(0);
  expect(reports.at(-1)).toContain("missed this tap");
  // The next tap works again.
  await waitForGate();
  await tap(key);
  expect(typed.map(({ enter }) => enter)).toEqual([false]);
});

test("a hold types nothing on a locked computer or after its key is gone", async () => {
  setSystemTime(10000);
  const locked = createKey({ holdEnter: true });
  locked.desktop.captureActiveApp = async () => {
    throw new ProcessFailure("focus");
  };
  const gone = createKey({ holdEnter: true });
  locked.key.down();
  gone.key.down();
  gone.key.close();
  await waitForHold();
  await Promise.all([locked.key.up(), gone.key.up()]);
  expect(locked.lastImage()).toContain(">Canceled<");
  for (const { typed } of [locked, gone]) expect(typed).toHaveLength(0);
});
