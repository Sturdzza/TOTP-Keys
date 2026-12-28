import { afterEach, expect, setSystemTime, test } from "bun:test";
import { holdMs } from "../src/actions/totp-key";
import { TypingGate } from "../src/actions/typing-gate";
import { generateTotp } from "../src/services/one-time-code";
import { defaultOptions, type Settings } from "../src/shared/settings";
import { ProcessFailure } from "../src/system/process";
import {
  closeKeys,
  counterRecord,
  createKey,
  secret,
  tap,
  timeCode,
  waitForGate,
  waitForHold,
  waitForRedraw
} from "./helpers/fake-key";

afterEach(closeKeys);

test("a tap types exactly once, on release, and briefly ignores repeats", async () => {
  setSystemTime(10000);
  const { key, typed, pictures } = createKey({ reveal: true });
  key.down();
  key.down();
  expect(typed).toHaveLength(0);
  await Promise.all([key.up(), key.up()]);
  await tap(key);
  expect(typed).toHaveLength(1);
  expect(typed[0].app).toEqual("42");
  expect(typed[0].code).toEqual(timeCode());
  expect(pictures.every(({ onlyOnDevice }) => !onlyOnDevice)).toBe(true);
});

test("shortly before a code expires, a tap waits for the next one", async () => {
  setSystemTime(28200);
  const { key, typed, pictures } = createKey();
  await tap(key);
  expect(typed[0].start).toBe(30050);
  expect(typed[0].expires).toBe(60000);
  expect(typed[0].code).toEqual(timeCode(30050));
  expect(pictures.some(({ image }) => image?.includes(">Wait 2<"))).toBe(true);
});

test("without a hold action, a press types at once and holding it changes nothing", async () => {
  setSystemTime(10000);
  const { key, typed, pictures, problems } = createKey();
  const pressed = key.down();
  await waitForHold();
  await Promise.all([pressed, key.up()]);
  expect([typed.length, problems.length]).toEqual([1, 0]);
  expect(pictures.every(({ onlyOnDevice }) => !onlyOnDevice)).toBe(true);
});

test("a deleted account stops its code and lets other keys type again", async () => {
  const gate = new TypingGate();
  const deleted = createKey({}, { gate });
  const other = createKey({}, { gate });
  const started = Promise.withResolvers<AbortSignal>();
  deleted.desktop.typeCode = async (_, signal) => {
    started.resolve(signal);
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
  };
  deleted.key.down();
  const released = deleted.key.up();
  const signal = await started.promise;
  await tap(other.key);
  expect(other.typed).toHaveLength(0);
  expect(other.lastImage()).toContain(">Busy<");
  deleted.key.forget();
  await released;
  expect(signal.aborted).toBe(true);
  await tap(other.key);
  expect(other.typed).toHaveLength(1);
  // Right after a code, a second tap on the same key changes nothing. Another key says why it stays quiet.
  await Promise.all([tap(deleted.key), tap(other.key)]);
  expect(deleted.lastImage()).toContain(">Busy<");
  expect(other.lastImage()).toContain(">Typed<");
  expect([deleted.typed.length, other.typed.length]).toEqual([0, 1]);
});

test("a tap finishes when its key leaves the page, and no other key types into it", async () => {
  setSystemTime(10000);
  const gate = new TypingGate();
  const leaving = createKey({ reveal: true }, { gate });
  const other = createKey({}, { gate });
  const started = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<void>();
  leaving.desktop.typeCode = async (_, signal) => {
    started.resolve(signal);
    await finish.promise;
  };
  leaving.key.down();
  const released = leaving.key.up();
  const signal = await started.promise;
  leaving.key.close();
  const pictureCount = leaving.pictures.length;
  await tap(other.key);
  expect([signal.aborted, other.typed.length]).toEqual([false, 0]);
  finish.resolve();
  await released;
  expect([leaving.reports, leaving.pictures.length]).toEqual([["Code typed."], pictureCount]);
  await waitForGate();
  await tap(other.key);
  expect(other.typed).toHaveLength(1);
  // A key that is only held shows nothing after it left.
  const held = createKey({ reveal: true });
  held.key.down();
  held.key.close();
  await waitForHold();
  expect(held.pictures.some(({ onlyOnDevice }) => onlyOnDevice)).toBe(false);
});

test("every press says how it ended, in words that help and hold no code", async () => {
  setSystemTime(10000);
  for (const [reason, word, text] of [
    ["focus", "Canceled", "switched apps"],
    ["access", "Access", "Accessibility"],
    ["automation", "Access", "Automation"]
  ] as const) {
    const { key, desktop, lastImage, reports, typed, problems } = createKey();
    const { typeCode } = desktop;
    desktop.typeCode = async () => {
      throw new ProcessFailure(reason);
    };
    await tap(key);
    expect(lastImage()).toContain(`>${word}<`);
    expect(reports).toEqual([expect.stringContaining(text)]);
    expect(problems).toHaveLength(1);
    desktop.typeCode = typeCode;
    await waitForGate();
    await tap(key);
    expect(reports.at(-1)).toBe("Code typed.");
    expect(reports.join()).not.toContain(typed[0].code);
  }
});

test("nothing is typed without a setup key, without an active app, or after a late release", async () => {
  const withoutSecret = createKey({}, { getSecret: async () => undefined });
  const withoutApp = createKey();
  withoutApp.desktop.captureActiveApp = async () => {
    throw Error("Unavailable");
  };
  const releasedLate = createKey({ reveal: true });
  releasedLate.key.down();
  setSystemTime(Date.now() + holdMs + 50);
  await releasedLate.key.up();
  for (const { key, problems } of [withoutSecret, withoutApp]) {
    await tap(key);
    expect(problems).toHaveLength(1);
  }
  for (const { typed } of [withoutSecret, withoutApp, releasedLate]) expect(typed).toHaveLength(0);
});

test("an active app that is read too late can't send a tap to another app", async () => {
  for (const [delay, typedCount] of [
    [240, 1],
    [260, 0]
  ]) {
    setSystemTime(10000);
    const { key, desktop, typed, lastImage } = createKey();
    const answer = Promise.withResolvers<string>();
    desktop.captureActiveApp = () => answer.promise;
    const pressed = tap(key);
    setSystemTime(10000 + delay);
    answer.resolve("77");
    await pressed;
    expect(typed).toHaveLength(typedCount);
    expect(lastImage()).toContain(typedCount ? ">Typed<" : ">Not ready<");
  }
});

test("setting the clock back leaves no word on the key and blocks no tap, and Enter is sent only when chosen", async () => {
  setSystemTime(600000);
  const gate = new TypingGate();
  const { key, typed, lastImage } = createKey({}, { gate });
  await tap(key);
  expect(lastImage()).toContain(">Typed<");
  setSystemTime(10000);
  await waitForRedraw();
  expect(lastImage()).not.toContain(">Typed<");
  const withEnter = createKey({ enter: true }, { gate });
  await tap(withEnter.key);
  expect(typed[0].enter).toBe(false);
  expect(withEnter.typed[0]?.enter).toBe(true);
});

test("a copy needs no active app, never types or presses Enter, and waits for the next code too", async () => {
  setSystemTime(28200);
  const { key, desktop, typed, copied, lastImage } = createKey({ copy: true, enter: true, digits: 7 });
  desktop.captureActiveApp = async () => {
    throw new ProcessFailure("focus");
  };
  await tap(key);
  expect(typed).toHaveLength(0);
  const code = generateTotp({ ...defaultOptions, digits: 7, secret, timestamp: 30050 });
  expect(copied).toEqual([{ code, start: 30050, expires: 60000 }]);
  expect(code).toMatch(/^\d{7}$/);
  expect(lastImage()).toContain(">Copied<");
});

test("a Multi Action step types once, into the app that is active when it starts", async () => {
  setSystemTime(10000);
  const gate = new TypingGate();
  // Neither the lock nor the wait for a second tap applies to it.
  const { key, typed, problems } = createKey({ lock: true, locked: true }, { gate });
  const first = key.runStep();
  await Promise.all([key.runStep(), key.up()]);
  await first;
  expect(typed.map(({ app }) => app)).toEqual(["88"]);
  const second = createKey({}, { gate });
  await second.key.runStep();
  expect(second.typed).toHaveLength(0);
  expect([problems.length, second.problems.length]).toEqual([0, 1]);
});

test("a code is never typed into Stream Deck itself, but copying and showing still work", async () => {
  setSystemTime(10000);
  let record = counterRecord(7);
  const createOwnKey = (settings: Settings) => {
    const created = createKey(settings, {
      getSecret: async () => record,
      saveSecret: async (_, next) => {
        record = next;
      }
    });
    created.desktop.captureActiveApp = created.desktop.findActiveApp = async () => "own";
    return created;
  };
  const typing = createOwnKey({});
  await tap(typing.key);
  await typing.key.runStep();
  expect(typing.typed).toHaveLength(0);
  expect(typing.problems).toHaveLength(2);
  expect(typing.reports[0]).toContain("Stream Deck itself is active");
  expect(record).toBe(counterRecord(7));
  const copying = createOwnKey({ copy: true });
  await tap(copying.key);
  expect(copying.copied).toHaveLength(1);
  const showing = createOwnKey({ reveal: true });
  showing.key.down();
  await waitForHold();
  expect(showing.pictures.at(-1)?.onlyOnDevice).toBe(true);
  await showing.key.up();
});
