import { afterEach, expect, setSystemTime, test } from "bun:test";
import {
  closeKeys,
  counterRecord,
  createKey,
  firstLine,
  secret,
  settle,
  tap,
  timeCode,
  waitForRedraw
} from "./helpers/fake-key";

afterEach(closeKeys);
const periodMs = 30000;

test("the Code face shows its code on the device only, rarely reads the setup key, and hides on a lock", async () => {
  setSystemTime(10000);
  let reads = 0;
  const { key, pictures, desktop } = createKey(
    { face: "code", label: "Mail" },
    {
      getSecret: async () => {
        reads++;
        return secret;
      }
    }
  );
  const showsCodeOf = (period: number) => {
    const last = pictures.at(-1);
    return last?.image?.includes(firstLine(timeCode(period * periodMs))) && last.onlyOnDevice;
  };
  const cover = pictures[0];
  expect(cover.onlyOnDevice).toBe(false);
  await settle();
  expect(showsCodeOf(0)).toBe(true);
  setSystemTime(40000);
  await waitForRedraw();
  expect([showsCodeOf(1), reads]).toEqual([true, 1]);
  setSystemTime(10 * periodMs);
  await waitForRedraw();
  expect([showsCodeOf(10), reads]).toEqual([true, 2]);
  await tap(key);
  expect(pictures.at(-1)).toMatchObject({ image: expect.stringContaining(">Typed<"), onlyOnDevice: true });
  setSystemTime(10 * periodMs + 1000);
  await waitForRedraw();
  expect(showsCodeOf(10)).toBe(true);
  desktop.isUnlocked = () => false;
  await waitForRedraw();
  expect(pictures.at(-1)).toEqual(cover);
  desktop.isUnlocked = () => true;
  await waitForRedraw();
  expect([showsCodeOf(10), reads]).toEqual([true, 4]);
  key.close();
  await waitForRedraw();
  expect(pictures.at(-1)).toEqual(cover);
  // The Stream Deck app only ever got the padlock.
  expect(pictures.filter(({ image, onlyOnDevice }) => !onlyOnDevice && image !== cover.image)).toEqual([]);
}, 10000);

test("the Code face stays covered without a usable setup key, or if it arrives after a lock", async () => {
  setSystemTime(10000);
  let reads = 0;
  const answerWith = (record?: string) => ({
    getSecret: async () => {
      reads++;
      return record;
    }
  });
  const covered = [
    createKey({ face: "code" }, answerWith()),
    // Even with a new code every second, a missing setup key is not looked up every second.
    createKey({ face: "code", period: 1 }, answerWith()),
    createKey({ face: "code" }, answerWith(counterRecord(0))),
    createKey({ face: "code" }, answerWith("damaged record!")),
    createKey({ face: "code", hotp: true }, answerWith(counterRecord(0)))
  ];
  for (const now of [11000, 12000]) {
    setSystemTime(now);
    await waitForRedraw();
  }
  expect(reads).toBe(4);
  const answer = Promise.withResolvers<string>();
  const late = createKey({ face: "code" }, { getSecret: () => answer.promise });
  await settle();
  late.key.forget();
  late.desktop.isUnlocked = () => false;
  answer.resolve(secret);
  await settle();
  for (const { pictures } of [...covered, late]) expect(pictures.some(({ onlyOnDevice }) => onlyOnDevice)).toBe(false);
});
