import type { Options } from "../shared/settings";
import { generateHotp, generateTotp } from "./one-time-code";
import type { SecretStore } from "./secret-store";

// A record is what the password store keeps for one account: the setup key of a time-based account,
// or "hotp:<next counter>:<setup key>".
export function parseRecord(record: string): { secret: string; counter?: number } {
  const [, counter, secret] = /^hotp:(\d+):(.+)$/.exec(record) ?? [];
  return secret ? { secret, counter: Number(counter) } : { secret: record };
}

// The counter has a fixed length, so a record never outgrows the Keychain limit that was checked when it was added.
export const formatRecord = (secret: string, counter?: number) =>
  counter === undefined ? secret : `hotp:${String(counter).padStart(16, "0")}:${secret}`;

export const usesCounter = (record: string) => parseRecord(record).counter !== undefined;

const lastJobs = new Map<string, Promise<unknown>>();

// Runs one job at a time for each name. Two keys of one account can then never use the same counter.
export function exclusive<T>(name: string, work: () => Promise<T>): Promise<T> {
  const job = (lastJobs.get(name) ?? Promise.resolve()).then(work, work);
  lastJobs.set(name, job);
  const forget = () => {
    if (lastJobs.get(name) === job) lastJobs.delete(name);
  };
  job.then(forget, forget);
  return job;
}

export type Code = {
  code: string;
  expires: number;
  // The next counter, after this code used one up.
  counter?: number;
};
// How long a counter-based code is shown and offered for pasting. The website doesn't limit it.
const counterCodeLifeMs = 90_000;

// Makes a code. Call it inside exclusive().
// A counter is saved before anyone sees its code. A crash can then only skip a counter, which websites accept,
// and never repeat one, which they refuse.
export async function makeCode(
  store: SecretStore,
  accountId: string,
  record: string,
  options: Options,
  timestamp = Date.now()
): Promise<Code> {
  const { secret, counter } = parseRecord(record);
  if (counter === undefined) {
    const period = options.period * 1000;
    const code = generateTotp({ ...options, secret, timestamp });
    return { code, expires: timestamp + period - (timestamp % period) };
  }
  const code = generateHotp({ ...options, secret, counter });
  const next = counter + 1;
  await store.saveSecret(accountId, formatRecord(secret, next));
  return { code, expires: Date.now() + counterCodeLifeMs, counter: next };
}

// Puts back the counter of a code that nobody saw, unless another code was made since.
export const restoreCounter = (store: SecretStore, accountId: string, usedRecord: string) =>
  exclusive(accountId, async () => {
    const { secret, counter = 0 } = parseRecord(usedRecord);
    if ((await store.getSecret(accountId)) !== formatRecord(secret, counter + 1)) return;
    await store.saveSecret(accountId, usedRecord);
    return counter;
  });
