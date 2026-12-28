import { expect, test } from "bun:test";
import { answerPage } from "../src/services/account-requests";
import { generateHotp } from "../src/services/one-time-code";
import type { SecretStore } from "../src/services/secret-store";
import type { PageRequest } from "../src/shared/page-messages";
import { defaultOptions, type Settings } from "../src/shared/settings";
import { parseSetupLink } from "../src/shared/setup-link";

const secret = "JBSWY3DPEHPK3PXP";
const accountId = crypto.randomUUID();
const enroll = { kind: "enroll", secret, options: defaultOptions } as const;

// A password store and a key that keep everything in memory.
function createStore() {
  const records = new Map<string, string>();
  const savedSettings: Settings[] = [];
  const store: SecretStore = {
    getSecret: async (id) => records.get(id),
    saveSecret: async (id, record) => void records.set(id, record),
    deleteSecret: async (id) => void records.delete(id)
  };
  const saveSettings = async (settings: Settings) => void savedSettings.push(settings);
  const ask = (settings: Settings, request: PageRequest, save = saveSettings) =>
    answerPage(store, settings, request, save);
  return { records, savedSettings, store, ask };
}

async function fail(): Promise<never> {
  throw Error("Refused");
}

test("a setup link keeps its own code options when it is stored and previewed", async () => {
  const { records, savedSettings, ask } = createStore();
  const link = parseSetupLink(`otpauth://totp/User?secret=${secret}&digits=8&period=45&algorithm=SHA256`);
  if (!link) throw Error("Invalid link");
  // Neither the secret nor a chosen reference may get into the settings.
  const options = { ...defaultOptions, ...link, label: "Work", accountId };
  const reply = await ask({}, { ...enroll, options });
  const [saved] = savedSettings;
  expect(saved).toMatchObject({ label: "Work", digits: 8, algorithm: "SHA256", period: 45 });
  expect(saved.accountId).not.toBe(accountId);
  expect(records.get(saved.accountId ?? "")).toEqual(secret);
  expect(JSON.stringify([savedSettings, reply])).not.toContain(secret);
  const preview = await ask(saved, { kind: "preview" });
  expect(preview.code).toMatch(/^\d{8}$/);
  expect((preview.expires ?? 1) % 45000).toBe(0);
});

test("a new account is removed again if storing it, checking it or saving the settings fails", async () => {
  for (const failure of ["save", "read", "settings"]) {
    const { records, savedSettings, store, ask } = createStore();
    if (failure === "save") {
      // A store can save and still fail, for example when its answer comes too late.
      const { saveSecret } = store;
      store.saveSecret = async (...record) => {
        await saveSecret(...record);
        throw Error("timed out");
      };
    }
    if (failure === "read") store.getSecret = async () => "wrong";
    await expect(ask({}, enroll, failure === "settings" ? fail : undefined)).rejects.toThrow();
    expect(records.size).toBe(0);
    expect(savedSettings).toHaveLength(0);
  }
});

test("a wrong setup key or a copied key can't overwrite an existing account", async () => {
  const { records, savedSettings, ask } = createStore();
  records.set(accountId, secret);
  expect((await ask({ accountId }, enroll)).error).toBeTruthy();
  expect((await ask({}, { ...enroll, secret: "!" })).error).toBeTruthy();
  expect(savedSettings).toHaveLength(0);
  await ask({ accountId }, { kind: "detach" });
  expect(records.get(accountId)).toEqual(secret);
  expect(savedSettings).toEqual([{}]);
});

test.skipIf(process.platform !== "darwin")("a Mac refuses a record that its Keychain would cut off", async () => {
  for (const [length, hotp, fits] of [
    [128, false, true],
    [130, false, false],
    [106, true, true],
    [108, true, false]
  ] as const) {
    const { records, ask } = createStore();
    const options = { ...defaultOptions, hotp };
    const reply = await ask({}, { ...enroll, options, counter: 0, secret: "A".repeat(length) });
    expect([reply.error?.includes("too long") ?? false, records.size]).toEqual([!fits, fits ? 1 : 0]);
  }
});

test("a lost setup key comes back under the same reference, but never replaces one or mixes two accounts", async () => {
  const { records, savedSettings, ask } = createStore();
  const lost: Settings = { ...defaultOptions, accountId, label: "Work", face: "bar" };
  const options = { ...defaultOptions, label: "Work", face: "bar" as const, lock: true };
  // The page tells the user to tap the key next, so it can't stay locked.
  const restored = await ask(lost, { ...enroll, options: { ...options, locked: true } });
  expect(restored.settings).toEqual({ ...options, accountId });
  expect(records.get(accountId)).toBe(secret);

  for (const digits of [6, 8] as const) {
    const otherAccount = { ...enroll, secret: "GEZDGNBVGY3TQOJQ", options: { ...options, digits } };
    expect((await ask(lost, otherAccount)).error).toBeTruthy();
  }
  expect([...records.values()]).toEqual([secret]);

  records.clear();
  // Copies of this key would make wrong codes with other options, so they must not get this setup key.
  for (const change of [{ digits: 8 as const }, { period: 60 }, { algorithm: "SHA256" as const }, { hotp: true }]) {
    await ask(lost, { ...enroll, options: { ...options, ...change }, counter: 0 });
    expect(records.has(accountId)).toBe(false);
    expect(savedSettings.at(-1)).toMatchObject({ ...change, label: "Work" });
  }
  await expect(ask(lost, { ...enroll, options }, fail)).rejects.toThrow();
  expect(records.has(accountId)).toBe(false);
});

test("a counter-based account counts up before it gives a code, even when two keys ask at once", async () => {
  const { records, savedSettings, store, ask } = createStore();
  const options = { ...defaultOptions, hotp: true };
  for (const counter of [-1, null as never, undefined])
    expect((await ask({}, { ...enroll, options, counter })).error).toBeTruthy();
  expect((await ask({}, { ...enroll, options, counter: 5 })).counter).toBe(5);
  const [saved] = savedSettings;
  const id = saved.accountId ?? "";
  expect(records.get(id)).toBe(`hotp:0000000000000005:${secret}`);
  expect(JSON.stringify(savedSettings)).not.toContain(secret);

  const preview = () => ask(saved, { kind: "preview" });
  const replies = await Promise.all([preview(), preview()]);
  const codeFor = (counter: number) => generateHotp({ ...defaultOptions, secret, counter });
  expect(replies.map(({ code, counter }) => [code, counter])).toEqual([
    [codeFor(5), 6],
    [codeFor(6), 7]
  ]);

  const changeCounter = (counter: number, from: number) => ask(saved, { kind: "counter", counter, from });
  expect((await changeCounter(NaN, 7)).error).toBeTruthy();
  // The page still showed 5, so its edit must not move the counter back.
  expect(await changeCounter(6, 5)).toMatchObject({ error: expect.any(String), counter: 7 });
  expect((await changeCounter(100, 7)).counter).toBe(100);
  expect((await ask(saved, { kind: "inspect" })).counter).toBe(100);
  store.saveSecret = fail;
  await expect(preview()).rejects.toThrow();
  expect(records.get(id)).toBe(`hotp:0000000000000100:${secret}`);
});

test("a time-based account has no counter to change", async () => {
  const { records, ask } = createStore();
  records.set(accountId, secret);
  const reply = await ask({ accountId }, { kind: "counter", counter: 1, from: 0 });
  expect(reply.error).toBeTruthy();
  expect(records.get(accountId)).toBe(secret);
});

test("a missing setup key is reported, and a failed deletion doesn't count as done", async () => {
  const { records, savedSettings, store, ask } = createStore();
  expect((await ask({ accountId }, { kind: "inspect" })).missing).toBe(true);
  records.set(accountId, secret);
  store.deleteSecret = fail;
  await expect(ask({ accountId }, { kind: "delete" })).rejects.toThrow();
  expect(savedSettings).toHaveLength(0);
});
