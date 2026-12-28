import type { PluginReply } from "../shared/page-messages";
import { defaultOptions, type GlobalSettings, parseTheme } from "../shared/settings";
import { addAccount, addFromClipboard, receive } from "./add-account";
import { hideCode, isCodeShown } from "./code-view";
import { waitForStreamDeck } from "./connection";
import { resetLook, saveEdit, saveLook, toggleSharedLook } from "./edits";
import { fillForm, refreshForm, refreshKeyPicture } from "./form";
import { removeLogo, useLogo } from "./logo";
import { counterField, element, setBusy, setupKeyField, showError, showMessage, state } from "./page";
import { loadKey, request, resolveRequest, saveCounter } from "./requests";

let isConnected = false;

fillForm(defaultOptions);
setBusy(true);
setInterval(refreshKeyPicture, 1000);
listenToFields();
listenToButtons();
listenToPage();
waitForStreamDeck(
  (isMultiAction) => {
    state.isMultiAction = isMultiAction;
  },
  { onReady: start, onReply: receiveReply, onClose: stop }
);

function start(settings: GlobalSettings) {
  isConnected = true;
  state.theme = parseTheme(settings);
  loadKey();
}

function stop() {
  setBusy(true);
  showError("Stream Deck closed this page. Select the key again.");
}

function receiveReply(reply: PluginReply) {
  if (reply.id) resolveRequest(reply);
  else if (reply.shown) {
    if (isConnected) loadKey();
  } else if (reply.counter !== undefined) updateCounter(reply.counter);
  else if (reply.settings) {
    state.saved = reply.settings;
    refreshForm();
  } else if (state.isBusy) return;
  else if (reply.error) showError(reply.error);
  else showMessage(reply.note ?? "");
}

// A tap used up a counter while the page was open.
function updateCounter(counter: number) {
  if (counterField.valueAsNumber !== state.storedCounter) {
    // A number that is being typed stays. Saving it is then refused, and shows the new one.
    state.storedCounter = Number.NaN;
    return;
  }
  state.storedCounter = counter;
  counterField.value = String(counter);
  // Otherwise the code of this tap could be typed into the field and saved as the counter.
  counterField.blur();
}

function listenToFields() {
  const onInput = (ids: string[], listener: () => void) => {
    for (const id of ids) element(id).addEventListener("input", listener);
  };
  const onEnter = (field: HTMLElement, listener: () => void) =>
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") listener();
    });
  onInput(["faces", "tap", "hold", "lock", "hotp", "digits", "algorithm", "period", "delay"], saveEdit);
  onInput(["background", "foreground", "accent", "warning", "font", "font-name"], saveLook);
  onInput(["shared-look"], toggleSharedLook);
  onInput(["setup-key"], () => showMessage(""));
  onEnter(setupKeyField, () => element("add").click());
  // Saved once the field is left. A change event would save every step of the arrow keys.
  counterField.addEventListener("blur", () => void saveCounter());
  onEnter(counterField, () => counterField.blur());
}

function listenToButtons() {
  const onClick = (id: string, listener: () => void) => element(id).addEventListener("click", listener);
  onClick("paste", () => void addFromClipboard());
  onClick("add", () => addAccount(setupKeyField.value.trim()));
  onClick("reset-look", resetLook);
  onClick("choose-logo", () => element("logo-file").click());
  onClick("remove-logo", removeLogo);
  onClick("show-code", () => {
    if (isCodeShown()) hideCode();
    else void request({ kind: "preview" });
  });
  onClick("remove-account", () => {
    hideCode();
    element("confirm-removal").hidden = false;
    element("confirm-removal").scrollIntoView({ block: "nearest" });
  });
  onClick("cancel-removal", () => {
    element("confirm-removal").hidden = true;
    element("remove-account").focus();
  });
  onClick("delete-account", () => void request({ kind: "delete" }));
  onClick("clear-key", () => void request({ kind: "detach" }));

  const logoFile = element("logo-file");
  logoFile.addEventListener("change", () => {
    const file = logoFile.files?.[0];
    // Choosing the same file again must count as a change.
    logoFile.value = "";
    if (file && !state.isBusy) void useLogo(file);
  });
}

function listenToPage() {
  document.addEventListener("paste", (event) => receive(event, event.clipboardData));
  document.addEventListener("drop", (event) => receive(event, event.dataTransfer));
  document.addEventListener("dragover", (event) => event.preventDefault());
  // The second click of a double-click lands on whatever moved there, which can be Delete.
  document.addEventListener("click", (event) => event.detail > 1 && event.stopPropagation(), true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hideCode();
  });
  window.addEventListener("pagehide", () => {
    hideCode();
    setupKeyField.value = "";
  });
}
