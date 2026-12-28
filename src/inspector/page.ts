import { defaultLook, type Look } from "../shared/key-art";
import type { Settings } from "../shared/settings";

// The settings page is "ui/inspector.html". Stream Deck calls it the property inspector.
export const element = <T extends HTMLElement = HTMLInputElement>(id: string) =>
  document.getElementById(id) as unknown as T;

const editor = element<HTMLFieldSetElement>("editor");
const messageLine = element<HTMLElement>("message");
export const setupKeyField = element("setup-key");
export const counterField = element("counter");

// What the page knows about its key.
export const state = {
  saved: {} as Settings,
  // The key has an account, but this computer doesn't have its setup key.
  isSetupKeyMissing: false,
  theme: defaultLook as Look,
  logo: undefined as string | undefined,
  // The operating system, or "wayland".
  system: "",
  isMultiAction: false,
  // The counter in the password store.
  storedCounter: 0,
  // A request is running.
  isBusy: false
};

export const needsSetupKey = () => !state.saved.accountId || state.isSetupKeyMissing;
export const isOnLinux = () => state.system === "linux" || state.system === "wayland";

export function showMessage(text: string) {
  messageLine.textContent = text;
  messageLine.dataset.error = "false";
}

export function showError(text: string) {
  messageLine.textContent = text;
  messageLine.dataset.error = "true";
  // The message can push the field that is being edited out of view.
  if (editor.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: "nearest" });
}

export function clearError() {
  if (messageLine.dataset.error === "true") showMessage("");
}

let focusedBefore: Element | null = null;

export function setBusy(freezeFields: boolean) {
  if (!state.isBusy) focusedBefore = freezeFields ? document.activeElement : null;
  state.isBusy = true;
  editor.disabled = freezeFields;
}

export function setIdle() {
  state.isBusy = false;
  editor.disabled = false;
  // A field loses the keyboard focus while it is disabled.
  if (focusedBefore instanceof HTMLElement) focusedBefore.focus();
}
