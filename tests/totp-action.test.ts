import { afterAll, afterEach, test as anyTest, beforeEach, expect, spyOn } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import streamDeck from "@elgato/streamdeck";
import { TotpAction } from "../src/actions/totp-action";
import { watchComputerLock } from "../src/services/computer-lock";
import { SystemSecretStore } from "../src/services/secret-store";
import type { PageRequest, PluginReply } from "../src/shared/page-messages";
import { defaultOptions, type Settings } from "../src/shared/settings";
import { fakePowerShell } from "./helpers/fake-powershell";
import { until } from "./helpers/until";

const secret = "JBSWY3DPEHPK3PXP";
// Windows can't run the shell scripts that play PowerShell.
const test = anyTest.skipIf(process.platform === "win32");
const powerShell = fakePowerShell();

// The password store.
const records = new Map<string, string>();
const getSecret = spyOn(SystemSecretStore.prototype, "getSecret");
const saveSecret = spyOn(SystemSecretStore.prototype, "saveSecret");
const deleteSecret = spyOn(SystemSecretStore.prototype, "deleteSecret");
saveSecret.mockImplementation(async (id, record) => void records.set(id, record));
deleteSecret.mockImplementation(async (id) => void records.delete(id));

// The settings page that is open belongs to this key. The replies are everything it was told.
let openPage = "";
const replies: PluginReply[] = [];
Object.defineProperty(streamDeck.ui, "action", { get: () => (openPage ? { id: openPage } : undefined) });
spyOn(streamDeck.ui, "sendToPropertyInspector").mockImplementation(
  async (reply) => void replies.push(reply as PluginReply)
);

// One window, always unlocked, and every typed code lands in a file.
const typedCodes = join(powerShell.folder, "typed");
const workingPowerShell = `#!/bin/sh
case "$5" in
*HELPER_READY*) printf HELPER_READY >&2; while read -r _; do echo 42; done;;
*WTSQuery*) while read -r _; do echo 1; done;;
*ActiveWindow) echo 42;;
*WaitForTarget*) read -r _; read -r code; echo "$code" >> '${typedCodes}';;
*) cat > /dev/null;; esac
`;
const countTyped = () => readFileSync(typedCodes, "utf8").trim().split("\n").filter(Boolean).length;

type ShownKey = { settings: Settings; images: string[]; alerts: number };
const shownKeys = new Map<string, ShownKey>();
let totpAction = new TotpAction();

// An event as Stream Deck sends it. The key named "step" is part of a Multi Action.
function createEvent(id: string, payload: object = {}) {
  const key = shownKeys.get(id);
  const action = {
    id,
    device: { id: "device" },
    isKey: () => true,
    isInMultiAction: () => id === "step",
    // The number at the end is 1 for a picture that only the device may show.
    setImage: async (image = "", { target = 0 } = {}) => void key?.images.push(decodeURIComponent(image) + target),
    setSettings: async (settings: Settings) => void (key && Object.assign(key, { settings })),
    showAlert: async () => void (key && key.alerts++)
  };
  return { action, payload: { settings: key?.settings, ...payload } } as never;
}

function showKey(id: string, settings: Settings) {
  const key: ShownKey = { settings: { ...defaultOptions, ...settings }, images: [], alerts: 0 };
  shownKeys.set(id, key);
  totpAction.onWillAppear(createEvent(id));
  return key;
}

const lastImage = ({ images }: ShownKey) => images.at(-1) ?? "";
const setTitle = (title: string) => totpAction.onTitleParametersDidChange(createEvent("key", { title }));
const askPlugin = (id: string, request: PageRequest) =>
  totpAction.onSendToPlugin({ ...(createEvent(id) as object), payload: { id: "1", ...request } } as never);
const enroll = (label = "") => askPlugin("key", { kind: "enroll", options: { ...defaultOptions, label }, secret });

function press(id: string) {
  totpAction.onKeyDown(createEvent(id));
  return totpAction.onKeyUp(createEvent(id));
}

function reappear(id: string) {
  totpAction.onWillDisappear(createEvent(id));
  totpAction.onWillAppear(createEvent(id));
}

// Makes the next save take until the caller finishes it.
function delayNextSave() {
  const delay = Promise.withResolvers<void>();
  saveSecret.mockImplementationOnce(async (id, record) => {
    records.set(id, record);
    await delay.promise;
  });
  return delay;
}

function delayNextRead() {
  const delay = Promise.withResolvers<string | undefined>();
  getSecret.mockImplementationOnce(() => delay.promise);
  return delay;
}

beforeEach(() => {
  powerShell.use(workingPowerShell);
  writeFileSync(typedCodes, "");
  getSecret.mockImplementation(async (id) => records.get(id));
  totpAction = new TotpAction();
  replies.length = 0;
  openPage = "";
});
afterEach(() => {
  for (const id of shownKeys.keys()) totpAction.onWillDisappear(createEvent(id));
  shownKeys.clear();
  records.clear();
});
afterAll(() => {
  watchComputerLock(false);
  powerShell.remove();
});

test("Title names the key, and without one the account does", async () => {
  openPage = "key";
  const accountId = crypto.randomUUID();
  const key = showKey("key", { accountId, label: "GitHub", face: "minimal" });
  await setTitle("");
  expect(lastImage(key)).toContain(">GitHub<");
  await setTitle("Git\nHub 2");
  expect(key.settings).toMatchObject({ label: "GitHub", title: "Git Hub 2", accountId });
  expect(lastImage(key)).toContain(">Git Hub 2<");
  expect(replies.at(-1)?.settings?.title).toBe("Git Hub 2");
  await setTitle(" ");
  expect(lastImage(key)).not.toContain(">GitHub<");

  // Titles are part of exported profiles, and nothing of a deleted one stays.
  const almostSecret = secret.slice(0, 15);
  for (const title of ["J", almostSecret, secret]) await setTitle(title);
  expect(key.settings.title).toBe(almostSecret);
  expect(key.alerts).toBe(1);
  expect(replies.at(-1)?.error).toContain("Delete it from Title");
  await setTitle("");
  expect(JSON.stringify(key.settings)).not.toContain(almostSecret);
  expect(lastImage(key)).toContain(">GitHub<");
  // The page stops asking for it once the refused title is gone.
  await setTitle(secret);
  await setTitle("");
  expect(replies.at(-1)).toEqual({ note: "" });
});

test("in OpenDeck a name waits until it is typed, and a word on the key stays readable", async () => {
  Object.defineProperty(process, "platform", { value: "linux" });
  const key = showKey("key", { accountId: crypto.randomUUID(), face: "minimal" });
  const step = showKey("step", { accountId: crypto.randomUUID(), label: "Bank" });
  await Promise.all(["Ma", "Mai", "Mail"].map(setTitle));
  expect(key.images.filter((image) => />Mai?</.test(image))).toEqual([]);
  expect(lastImage(key)).toContain(">Mail<");
  // Its warning sign would cover the word.
  openPage = "key";
  void press("key");
  await until(() => replies.some(({ error }) => error));
  expect(key.alerts).toBe(0);
  // It shows the steps of a Multi Action with their pictures.
  expect(lastImage(step)).toContain(">Bank<");
});

test("two taps lock a key for good, and two more unlock it", async () => {
  openPage = "key";
  const accountId = crypto.randomUUID();
  records.set(accountId, secret);
  const key = showKey("key", { accountId, label: "GitHub", lock: true });
  const tapTwice = () => {
    void press("key");
    void press("key");
  };
  tapTwice();
  expect(key.settings).toMatchObject({ locked: true, label: "GitHub", accountId });
  expect(lastImage(key)).toContain(">Locked<");
  await until(() => replies.at(-1)?.settings?.locked);
  // It stays locked after a restart and with a new title.
  reappear("key");
  await setTitle("Mail");
  expect(lastImage(key)).toContain(">Locked<");
  tapTwice();
  expect(key.settings).toMatchObject({ locked: false, lock: true, title: "Mail" });
  expect(lastImage(key)).not.toContain(">Locked<");
  expect(countTyped()).toBe(0);
});

test("a locked key still types as a step of a Multi Action", async () => {
  const accountId = crypto.randomUUID();
  records.set(accountId, secret);
  showKey("step", { accountId, lock: true, locked: true });
  totpAction.onKeyDown(createEvent("step"));
  await until(countTyped);
});

test("while an account is being added, only the newest title counts", async () => {
  openPage = "key";
  const almostSecret = secret.slice(0, 15);
  for (const [titles, left] of [
    [["Work"], "Work"],
    [[almostSecret, ""], undefined],
    [["First", "(reappear)", "Second"], "Second"]
  ] as const) {
    records.clear();
    const key = showKey("key", {});
    const save = delayNextSave();
    const enrolled = enroll("GitHub");
    await until(() => records.size);
    for (const title of titles) {
      if (title === "(reappear)") reappear("key");
      else await setTitle(title);
    }
    save.resolve();
    await enrolled;
    expect(key.settings.title).toBe(left);
    expect(JSON.stringify(key.settings)).not.toContain(almostSecret);
    if (left !== "Second") expect(lastImage(key)).toContain(`>${left ?? "GitHub"}<`);
  }
});

test("a refused title is forgotten once it is deleted", async () => {
  openPage = "key";
  const accountId = crypto.randomUUID();
  records.set(accountId, secret);
  const key = showKey("key", { accountId, label: "GitHub" });
  const read = delayNextRead();
  const previewed = askPlugin("key", { kind: "preview" });
  await setTitle(secret);
  read.resolve(secret);
  await previewed;
  await setTitle("");
  key.alerts = 0;
  replies.length = 0;
  await askPlugin("key", { kind: "inspect" });
  expect([key.alerts, replies.filter(({ error }) => error).length]).toEqual([0, 0]);
});

test("a slow first question is answered with the title that was typed meanwhile", async () => {
  openPage = "key";
  const accountId = crypto.randomUUID();
  records.set(accountId, secret);
  showKey("key", { accountId, label: "GitHub", title: "Old" });
  const read = delayNextRead();
  const inspected = askPlugin("key", { kind: "inspect" });
  await setTitle("New");
  read.resolve(secret);
  await inspected;
  expect(replies.filter(({ settings }) => settings).at(-1)?.settings?.title).toBe("New");
});

test("an old question never brings back an older title", async () => {
  openPage = "key";
  const key = showKey("key", { accountId: crypto.randomUUID(), label: "GitHub" });
  const read = delayNextRead();
  const inspected = askPlugin("key", { kind: "inspect" });
  const save = delayNextSave();
  const enrolled = enroll("GitHub");
  await until(() => records.size);
  await setTitle("First");
  save.resolve();
  await enrolled;
  await setTitle("Second");
  read.resolve(undefined);
  await inspected;
  expect(key.settings.title).toBe("Second");
});

test("a title never brings back a key that is gone, nor older settings", async () => {
  const key = showKey("key", { accountId: crypto.randomUUID(), label: "GitHub" });
  const titledThenGone = setTitle("A");
  totpAction.onWillDisappear(createEvent("key"));
  await titledThenGone;
  const imageCount = key.images.length;
  await Bun.sleep(1100);
  expect(key.images).toHaveLength(imageCount);
  totpAction.onWillAppear(createEvent("key"));
  const titledThenChanged = setTitle("B");
  key.settings = { ...key.settings, title: "Newer" };
  totpAction.onDidReceiveSettings(createEvent("key"));
  await titledThenChanged;
  await until(() => lastImage(key).includes(">Newer<"));
});

test("Paste brings a copied setup key or link to the page, and nothing else", async () => {
  openPage = "key";
  showKey("key", {});
  const paste = async (copied: string) => {
    const withClipboard = `*Get-Clipboard*) printf '%s' '${copied}';;\n*WTSQuery*)`;
    powerShell.use(workingPowerShell.replace("*WTSQuery*)", withClipboard));
    await askPlugin("key", { kind: "paste" });
    return replies.at(-1);
  };
  for (const copied of [secret, "jbsw y3dp ehpk 3pxp", `otpauth://totp/me?secret=${secret}`])
    expect(await paste(`${copied}\n`)).toEqual({ id: "1", text: copied });
  for (const copied of [
    "",
    "Correct-Horse-9!",
    "password",
    "hunter22",
    "meet me at noon",
    "correct horse battery staple",
    `otpauth://totp/me?secret=${secret}\nmy password`,
    `otpauth://totp/me?secret=${secret}\tmy password`,
    `otpauth://totp/${"a".repeat(5000)}?secret=${secret}`
  ])
    expect(await paste(copied)).toEqual({ id: "1", error: expect.stringContaining("No setup key is copied") });
  powerShell.use("#!/bin/sh\nexit 1\n");
  await askPlugin("key", { kind: "paste" });
  expect(replies.at(-1)?.error).toContain("can't be read");
});

test("a slow question from the page doesn't free a key that is being changed", async () => {
  openPage = "key";
  showKey("key", { accountId: crypto.randomUUID() });
  const readsBefore = getSecret.mock.calls.length;
  const countReads = () => getSecret.mock.calls.length - readsBefore;
  const firstRead = delayNextRead();
  const secondRead = delayNextRead();
  const inspected = askPlugin("key", { kind: "inspect" });
  const enrolled = enroll();
  await until(() => countReads() === 2);
  firstRead.resolve(undefined);
  await inspected;
  // The key is still being changed, so this is refused before it reads anything.
  await askPlugin("key", { kind: "inspect" });
  expect(countReads()).toBe(2);
  expect(replies.at(-1)?.error).toContain("busy");
  secondRead.reject(new Error("stop"));
  await enrolled;
});

test("copies stop showing the code of a deleted account, and waking up hides it at first", async () => {
  const accountId = crypto.randomUUID();
  records.set(accountId, secret);
  const settings: Settings = { accountId, face: "code", label: "Mail" };
  const keys = [showKey("one", settings), showKey("two", settings)];
  // Only on the device, never in the Stream Deck app.
  const allShowCodes = () => keys.every((key) => />\d{3}<.*1$/.test(lastImage(key)));
  await until(allShowCodes);
  const reads = getSecret.mock.calls.length;
  totpAction.wake();
  await until(() => getSecret.mock.calls.length > reads);
  await until(allShowCodes);

  // Pages of other keys can be loaded too, but only the open one gets an answer.
  await askPlugin("one", { kind: "delete" });
  expect([records.size, replies.length]).toEqual([1, 0]);
  openPage = "one";
  await totpAction.onPropertyInspectorDidAppear(createEvent("one"));
  expect(replies).toEqual([{ shown: true }]);
  await askPlugin("one", { kind: "delete" });
  expect(records.size).toBe(0);
  // Empty, for the device and the app.
  expect(lastImage(keys[0])).toBe("0");
  expect(lastImage(keys[1])).not.toMatch(/>\d{3}</);
});

test("a tap tells the open page of a copy its counter, and types nothing during a deletion", async () => {
  openPage = "copy";
  const accountId = crypto.randomUUID();
  records.set(accountId, `hotp:${"7".padStart(16, "0")}:${secret}`);
  const settings: Settings = { accountId, hotp: true, reveal: true };
  const key = showKey("key", settings);
  showKey("copy", settings);
  await until(async () => {
    await press("key");
    return countTyped();
  });
  expect(replies).toEqual([{ counter: 8 }]);

  const deletion = Promise.withResolvers<void>();
  deleteSecret.mockImplementationOnce(async (id) => {
    await deletion.promise;
    records.delete(id);
  });
  const deleted = askPlugin("copy", { kind: "delete" });
  await Bun.sleep(400);
  const pressed = press("key");
  deletion.resolve();
  await Promise.all([deleted, pressed]);
  expect([countTyped(), records.size]).toEqual([1, 0]);
  await press("key");
  expect(lastImage(key)).toContain(">Set up<");
  expect(countTyped()).toBe(1);
});

test("a key with settings from a newer version says so instead of staying silent", async () => {
  openPage = "key";
  const key = showKey("key", { accountId: crypto.randomUUID(), digits: 9 as never });
  expect(key.alerts).toBe(1);
  totpAction.onKeyDown(createEvent("key"));
  expect(key.alerts).toBe(2);
  await askPlugin("key", { kind: "inspect" });
  expect(replies.at(-1)?.error).toContain("don't work with this version");
});

test("a computer that blocks PowerShell gets the real reason, and the plugin keeps running", async () => {
  openPage = "key";
  const accountId = crypto.randomUUID();
  records.set(accountId, secret);
  const pressUntil = (isDone: () => boolean) =>
    until(() => {
      totpAction.onKeyDown(createEvent("key"));
      return isDone();
    });
  const showsReason = async () => {
    showKey("key", { accountId });
    showKey("other", { accountId, face: "code" });
    await pressUntil(() => !!replies.at(-1)?.error?.includes("Windows blocked PowerShell"));
  };
  powerShell.use("#!/bin/sh\necho 'FullyQualifiedErrorId : CannotDefineNewType,Microsoft' >&2\nexit 1\n");
  await showsReason();
  replies.length = 0;
  // A path that can't be started at all.
  process.env.SystemRoot = join(powerShell.folder, "missing");
  await showsReason();
  // Once it is allowed, a tap works again.
  powerShell.use(workingPowerShell);
  await pressUntil(() => countTyped() > 0);
});
