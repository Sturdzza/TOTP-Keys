import { randomUUID } from "node:crypto";
import { isValidCounter } from "../shared/code-parameters";
import type { PageRequest, PluginReply } from "../shared/page-messages";
import type { KeySettings, Options, Settings } from "../shared/settings";
import { containsSecret, normalizeSetupKey } from "../shared/setup-key";
import { isSetupLink } from "../shared/setup-link";
import { isMac, isWayland } from "../system/system";
import { exclusive, formatRecord, makeCode, parseRecord } from "./account-records";
import { readClipboard } from "./desktop";
import { readKeySettings } from "./key-settings";
import type { SecretStore } from "./secret-store";

type Context = {
  store: SecretStore;
  settings: KeySettings;
  saveSettings: (settings: Settings) => Promise<void>;
};
type Request<Kind> = Extract<PageRequest, { kind: Kind }>;

export const missingSetupKey =
  "This computer doesn't have the setup key for this account. Reopen this key to add it again.";
const invalidCounter = "Enter a whole number for the counter.";
const maxClipboardLength = 4096;
// Keychain silently cuts off anything longer.
const maxKeychainLength = 128;

// Answers the settings page. The account always comes from the key's own settings, never from the request.
export async function answerPage(
  store: SecretStore,
  stored: Settings,
  request: PageRequest,
  saveSettings: Context["saveSettings"]
): Promise<PluginReply> {
  const context: Context = { store, settings: readKeySettings(stored), saveSettings };
  switch (request.kind) {
    case "inspect":
      return inspect(context);
    case "paste":
      return paste();
    case "preview":
      return preview(context);
    case "counter":
      return changeCounter(context, request);
    case "enroll":
      return enroll(context, request);
    case "detach":
      return detach(context);
    case "delete":
      return deleteAccount(context);
  }
}

async function inspect({ store, settings }: Context): Promise<PluginReply> {
  const { accountId } = settings;
  const record = accountId && (await store.getSecret(accountId));
  return {
    settings,
    system: isWayland() ? "wayland" : process.platform,
    missing: !!accountId && !record,
    counter: record ? parseRecord(record).counter : undefined
  };
}

async function paste(): Promise<PluginReply> {
  let text: string;
  try {
    text = (await readClipboard()).trim();
  } catch {
    return { error: "The clipboard can't be read right now. Click the field and paste there." };
  }
  // Anything else that was copied, such as a password, never gets to the page.
  if (text.length <= maxClipboardLength && isOneKeyOrLink(text)) return { text };
  return {
    error: "No setup key is copied. Copy the whole key or link and choose Paste again, or paste it into the field."
  };
}

function isOneKeyOrLink(text: string) {
  if (isSetupLink(text) && !/[\t\r\n]/.test(text)) return true;
  // Many words are valid Base32 too, so the text must also look like a key.
  return containsSecret(text) && normalizeSetupKey(text) !== "";
}

async function preview({ store, settings }: Context): Promise<PluginReply> {
  const { accountId } = settings;
  if (!accountId) return { error: missingSetupKey };
  return exclusive(accountId, async () => {
    const record = await store.getSecret(accountId);
    return record ? makeCode(store, accountId, record, settings) : { error: missingSetupKey };
  });
}

async function changeCounter(
  { store, settings: { accountId } }: Context,
  { counter, from }: Request<"counter">
): Promise<PluginReply> {
  if (!accountId) return { error: missingSetupKey };
  if (!isValidCounter(counter)) return { error: invalidCounter };
  return exclusive(accountId, async () => {
    const { secret, counter: current } = parseRecord((await store.getSecret(accountId)) ?? "");
    if (current === undefined) return { error: "This account has no counter." };
    if (current !== from)
      return { error: "The key was used in the meantime. Check the counter and try again.", counter: current };
    await store.saveSecret(accountId, formatRecord(secret, counter));
    return { counter };
  });
}

async function enroll({ store, settings, saveSettings }: Context, request: Request<"enroll">): Promise<PluginReply> {
  const secret = normalizeSetupKey(request.secret);
  if (!secret) return { error: "That is not a valid setup key." };
  const options = readKeySettings(request.options);
  const counter = options.hotp ? request.counter : undefined;
  if (options.hotp && !isValidCounter(counter)) return { error: invalidCounter };
  const record = formatRecord(secret, counter);
  if (isMac() && record.length > maxKeychainLength)
    return { error: "This setup key is too long for the macOS Keychain." };

  // A key that lost its secret gets it back under the same reference, so its copies work again too.
  // With other code options those copies would make wrong codes, so then this key gets a new reference.
  const oldAccountId = settings.accountId;
  const accountId = oldAccountId && makesSameCodes(options, settings) ? oldAccountId : randomUUID();
  const next: KeySettings = { ...options, locked: false, accountId };
  return exclusive(accountId, async () => {
    if (oldAccountId && (await store.getSecret(oldAccountId)))
      return { error: "This key already has an account. Remove it first." };
    try {
      await store.saveSecret(accountId, record);
      if ((await store.getSecret(accountId)) !== record) throw new Error("Verification failed");
      await saveSettings(next);
    } catch (error) {
      await store.deleteSecret(accountId);
      throw error;
    }
    return { settings: next, counter };
  });
}

const makesSameCodes = (a: Options, b: Options) =>
  a.digits === b.digits && a.period === b.period && a.algorithm === b.algorithm && a.hotp === b.hotp;

// Takes the account off this key only. Its copies keep working.
async function detach({ settings: { title }, saveSettings }: Context): Promise<PluginReply> {
  // Stream Deck keeps showing its title, and may not send it again.
  const settings: Settings = title ? { title } : {};
  await saveSettings(settings);
  return { settings };
}

async function deleteAccount(context: Context): Promise<PluginReply> {
  const { accountId } = context.settings;
  if (accountId) await exclusive(accountId, () => context.store.deleteSecret(accountId));
  return detach(context);
}
