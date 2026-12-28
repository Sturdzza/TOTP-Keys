import { setSystemTime } from "bun:test";
import { holdMs, TotpKey } from "../../src/actions/totp-key";
import { TypingGate } from "../../src/actions/typing-gate";
import type { CopyRequest, Desktop, TypeRequest } from "../../src/services/desktop";
import { generateHotp, generateTotp } from "../../src/services/one-time-code";
import type { SecretStore } from "../../src/services/secret-store";
import { defaultLook } from "../../src/shared/key-art";
import { defaultOptions, type Settings } from "../../src/shared/settings";

export const secret = "JBSWY3DPEHPK3PXP";
export const counterRecord = (counter: number) => `hotp:${String(counter).padStart(16, "0")}:${secret}`;
export const timeCode = (timestamp?: number) => generateTotp({ ...defaultOptions, secret, timestamp });
export const counterCode = (counter: number) => generateHotp({ ...defaultOptions, secret, counter });
// A code shown on a key is split in two lines.
export const firstLine = (code: string) => `>${code.slice(0, 3)}<`;

const openKeys: TotpKey[] = [];

type StandIns = { gate?: TypingGate } & Partial<Pick<SecretStore, "getSecret" | "saveSecret">>;

// A key with stand-ins for Stream Deck, the password store and the computer, which note what the key does.
export function createKey(
  settings: Settings = {},
  { gate = new TypingGate(), getSecret = async () => secret, saveSecret = async () => {} }: StandIns = {}
) {
  const pictures: { image?: string; onlyOnDevice: boolean }[] = [];
  const typed: TypeRequest[] = [];
  const copied: CopyRequest[] = [];
  const reports: string[] = [];
  const problems: string[] = [];
  const counters: number[] = [];
  const lockChanges: boolean[] = [];
  const desktop: Desktop = {
    captureActiveApp: async () => "42",
    findActiveApp: async () => "88",
    typeCode: async (request) => void typed.push(request),
    copyCode: async (request) => void copied.push(request),
    isUnlocked: () => true
  };
  const key = new TotpKey(
    { ...defaultOptions, accountId: crypto.randomUUID(), ...settings },
    {
      show: (image, onlyOnDevice) => void pictures.push({ image, onlyOnDevice }),
      report: (text) => void reports.push(text),
      reportProblem(text) {
        reports.push(text);
        problems.push(text);
      },
      counterChanged: (next) => void counters.push(next),
      setLocked: (locked) => void lockChanges.push(locked),
      theme: () => defaultLook
    },
    { getSecret, saveSecret, async deleteSecret() {} },
    desktop,
    gate
  );
  openKeys.push(key);
  const lastImage = () => pictures.at(-1)?.image;
  return { key, desktop, pictures, lastImage, typed, copied, reports, problems, counters, lockChanges };
}

// Call this after each test.
export function closeKeys() {
  for (const key of openKeys) key.close();
  openKeys.length = 0;
  setSystemTime();
}

// Without a hold action the press already types. With one, the release does.
export const tap = (key: TotpKey) => Promise.all([key.down(), key.up()]);
export const waitForHold = () => Bun.sleep(holdMs + 60);
// Right after a code, every key ignores taps for a moment.
export const waitForGate = () => Bun.sleep(400);
// Gives work that needs no timer the time to finish.
export const settle = () => Bun.sleep(20);
// Keys draw themselves again with every second.
export const waitForRedraw = () => Bun.sleep(1050);
