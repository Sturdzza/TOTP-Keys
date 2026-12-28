import { expect } from "bun:test";

// Waits for something that happens in its own time, instead of guessing how long it takes.
export async function until(isDone: () => unknown) {
  const end = performance.now() + 4000;
  while (!(await isDone()) && performance.now() < end) await Bun.sleep(20);
  expect(await isDone()).toBeTruthy();
}
