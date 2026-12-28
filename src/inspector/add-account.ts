import { defaultOptions, type Options, parseOptions, type Settings } from "../shared/settings";
import { containsSecret, normalizeSetupKey } from "../shared/setup-key";
import { isSetupLink, parseSetupLink, type SetupLink } from "../shared/setup-link";
import { invalidOptions } from "./edits";
import { readFields } from "./form";
import { counterField, element, needsSetupKey, setupKeyField, showError, state } from "./page";
import { request } from "./requests";

// The shortest text that counts as a setup key without a click on Add. A shorter one may be a word.
const minKeyLength = 16;

// Adds the account of a setup key or link.
export function addAccount(text: string) {
  if (isSetupLink(text)) {
    const link = parseSetupLink(text);
    if (link) addLink(link);
    else
      showError(
        "This link doesn't work here. Paste one setup link at a time. Steam codes and Google Authenticator exports aren't supported."
      );
    return;
  }
  const secret = hasSeveralKeys(text) ? "" : normalizeSetupKey(text);
  if (!secret) showError("That is not a setup key. Paste one complete key or link.");
  else if (enroll(secret, readFields(), counterField.valueAsNumber)) setupKeyField.value = "";
}

export async function addFromClipboard() {
  const reply = await request({ kind: "paste" });
  if (reply) replaceSetupKey(reply.text ?? "");
}

// Text already in the field never mixes with a new key.
function replaceSetupKey(text: string) {
  setupKeyField.value = "";
  addAccount(text);
}

// Uses the link's own options. Written into the fields, those of a link that failed could reach the next account.
function addLink({ secret, issuer, label, digits, period, algorithm, counter }: SetupLink) {
  const current = { ...defaultOptions, ...state.saved, typeDelayMs: element("delay").valueAsNumber || 0 };
  const account = nameWithoutSecret(label, secret);
  const name = current.label || (nameWithoutSecret(issuer, secret) || account).slice(0, 80);
  const options = { ...current, label: name, digits, period, algorithm, hotp: counter !== undefined };
  enroll(secret, options, counter, account);
}

// Some links repeat the key as the name, and exported profiles contain names. A long one is already cut off.
function nameWithoutSecret(name = "", secret: string) {
  const compact = name.replace(/[\s-]/g, "").toUpperCase();
  return compact.includes(secret.slice(0, minKeyLength)) ? "" : name;
}

// Returns false if the options are wrong. The plugin would blame them on the password store.
function enroll(secret: string, settings: Settings, counter?: number, account?: string) {
  let options: Options;
  try {
    options = parseOptions(settings);
  } catch {
    element<HTMLDetailsElement>("advanced").open = true;
    showError(invalidOptions);
    return false;
  }
  void request({ kind: "enroll", secret, options, counter }, account);
  return true;
}

// Two keys copied together must not become one wrong key. A line can hold one key in groups.
function hasSeveralKeys(text: string) {
  const isKey = (part: string) => normalizeSetupKey(part).length >= minKeyLength;
  return [/[\t\r\n]+/, /\s+/].some((separator) => text.split(separator).filter(isKey).length > 1);
}

// Handles everything that is pasted or dropped, wherever it lands. A setup key is used at once and never gets into
// another field, because the settings are part of exported profiles.
export function receive(event: ClipboardEvent | DragEvent, data: DataTransfer | null) {
  const text = data?.getData("text/plain").trim() ?? "";
  const isLink = isSetupLink(text);
  const isPicture = !!data?.files[0] && !isLink && !isTextWithPicture(event.target, text);
  const isUnwanted = !needsSetupKey() && containsSecret(text);
  // A browser would open a dropped link or file in place of this page.
  if (isPicture || isLink || isUnwanted || state.isBusy || event.type === "drop") event.preventDefault();
  if (state.isBusy) return;

  if (isPicture) {
    refusePicture();
    return;
  }
  if (isUnwanted) {
    showError("That looks like a setup key or code, but this key already has an account. Use another Type Code key.");
    return;
  }
  const isLong = text.replace(/[\s-]/g, "").length >= minKeyLength;
  if (!needsSetupKey() || !(isLink || isLong)) return;
  event.preventDefault();
  replaceSetupKey(text);
}

// Office apps add a picture to copied text, and a copied file brings its name.
function isTextWithPicture(target: EventTarget | null, text: string) {
  const isOtherField = target instanceof HTMLInputElement && target !== setupKeyField;
  return normalizeSetupKey(text).length >= minKeyLength || (isOtherField && text !== "");
}

// A QR code stays readable in a logo, and exported profiles contain logos. So a pasted picture never becomes one.
function refusePicture() {
  showError(
    needsSetupKey()
      ? "That is not a setup key. Paste it as text, because pictures of QR codes don't work here."
      : "Pictures don't work here. For a logo, use Choose image."
  );
}
