import { afterEach, expect, setSystemTime, test } from "bun:test";
import { doubleTapMs, holdMs } from "../src/actions/totp-key";
import { TypingGate } from "../src/actions/typing-gate";
import { closeKeys, counterRecord, createKey, secret, settle, tap, waitForGate, waitForHold } from "./helpers/fake-key";

afterEach(closeKeys);
// Between the two taps of a double tap.
const shortPause = () => Bun.sleep(doubleTapMs - 200);
// Until a tap can no longer become a double tap.
const waitForSingleTap = () => Bun.sleep(doubleTapMs + 50);

test("on a key that can be locked, one tap types after a short wait and two lock it instead", async () => {
  // Also when the two taps come right after the code.
  for (const [settings, pause] of [
    [{}, 400],
    [{ holdEnter: true }, 400],
    [{ enter: true }, 30],
    [{ enter: true }, 250]
  ] as const) {
    const { key, typed, lockChanges, reports } = createKey({ lock: true, ...settings });
    await tap(key);
    expect(typed).toHaveLength(0);
    await Bun.sleep(doubleTapMs + pause);
    expect(typed).toHaveLength(1);
    await tap(key);
    await shortPause();
    await tap(key);
    await waitForSingleTap();
    expect([typed.length, lockChanges]).toEqual([1, [true]]);
    expect(reports.at(-1)).toBe("Key locked. Tap it twice to unlock it.");
  }
});

test("a key that can be locked still acts on a hold, and holding it is not a second tap", async () => {
  const { key, typed, lockChanges } = createKey({ lock: true, holdEnter: true });
  key.down();
  await waitForHold();
  await key.up();
  expect(typed.map(({ enter }) => enter)).toEqual([true]);
  expect(lockChanges).toEqual([]);
});

test("a second tap counts until the code is on its way, and then never cuts it off", async () => {
  setSystemTime(10000);
  const answer = Promise.withResolvers<string>();
  const reading = createKey({ lock: true }, { getSecret: () => answer.promise });
  await tap(reading.key);
  await Bun.sleep(doubleTapMs + 30);
  await tap(reading.key);
  answer.resolve(secret);
  await Bun.sleep(50);
  expect([reading.lockChanges, reading.typed.length]).toEqual([[true], 0]);

  const typing = Promise.withResolvers<void>();
  const { key, desktop, lockChanges, reports } = createKey({ lock: true });
  desktop.typeCode = () => typing.promise;
  await tap(key);
  await waitForSingleTap();
  await tap(key);
  await tap(key);
  expect(lockChanges).toEqual([]);
  typing.resolve();
  await settle();
  expect(reports).toEqual(["Code typed."]);
});

test("two taps stop a code that still waits for the next period, after a tap and after a hold", async () => {
  setSystemTime(27000);
  for (const pressMs of [0, holdMs + 60]) {
    const { key, desktop, lockChanges, typed } = createKey({ lock: true, holdEnter: true });
    let isStopped = false;
    desktop.typeCode = (request, signal) => {
      typed.push(request);
      signal.addEventListener("abort", () => {
        isStopped = true;
      });
      return new Promise(() => {});
    };
    key.down();
    await Bun.sleep(pressMs);
    await key.up();
    await waitForSingleTap();
    expect(typed[0]).toMatchObject({ enter: pressMs > 0, start: 30050 });
    await Bun.sleep(holdMs);
    await tap(key);
    expect([lockChanges, isStopped]).toEqual([[], false]);
    await tap(key);
    expect([lockChanges, isStopped]).toEqual([[true], true]);
  }
});

test("a lost release or a clock that is set back leaves no key waiting, or locked by accident", async () => {
  setSystemTime(3610000);
  const held = createKey({ lock: true, reveal: true });
  held.key.down();
  await waitForHold();
  held.key.down();
  expect(held.lockChanges).toEqual([]);

  const { key, typed } = createKey({ lock: true, holdEnter: true });
  key.down();
  await settle();
  setSystemTime(Date.now() - 3600000);
  await key.up();
  await waitForSingleTap();
  expect(typed).toHaveLength(1);
});

test("two quick taps use up no counter", async () => {
  const saved: string[] = [];
  const { key, lockChanges } = createKey(
    { lock: true, hotp: true },
    { getSecret: async () => counterRecord(7), saveSecret: async (_, record) => void saved.push(record) }
  );
  await tap(key);
  await tap(key);
  await waitForSingleTap();
  expect([lockChanges, saved]).toEqual([[true], []]);
});

test("a locked key says so, and only two quick taps unlock it", async () => {
  let reads = 0;
  const { key, pictures, lastImage, typed, copied, lockChanges } = createKey(
    { lock: true, locked: true, face: "code" },
    {
      getSecret: async () => {
        reads++;
        return secret;
      }
    }
  );
  expect(pictures.at(-1)).toMatchObject({ image: expect.stringContaining(">Locked<"), onlyOnDevice: false });
  key.down();
  expect(lastImage()).toContain(">Tap twice<");
  await waitForHold();
  await key.up();
  await tap(key);
  expect(lockChanges).toEqual([]);
  await shortPause();
  await tap(key);
  expect(lockChanges).toEqual([false]);
  expect([reads, typed.length, copied.length]).toEqual([0, 0, 0]);
});

test("unlocking one key never lets a second key type into the first, and a third tap does nothing", async () => {
  const gate = new TypingGate();
  const typing = Promise.withResolvers<void>();
  const first = createKey({}, { gate });
  first.desktop.typeCode = () => typing.promise;
  first.key.down();
  const locked = createKey({ lock: true, locked: true }, { gate });
  await tap(locked.key);
  await tap(locked.key);
  expect([locked.lockChanges, gate.isBusy]).toEqual([[false], true]);
  typing.resolve();
  await waitForGate();
  const other = createKey({ lock: true, locked: true }, { gate });
  await tap(other.key);
  await tap(other.key);
  expect(gate.tryEnter()).toBe(false);
});
