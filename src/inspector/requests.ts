import type { PageRequest, PluginReply } from "../shared/page-messages";
import { hideCode, showCode } from "./code-view";
import { send } from "./connection";
import { fillForm } from "./form";
import {
  counterField,
  element,
  isOnLinux,
  needsSetupKey,
  setBusy,
  setIdle,
  setupKeyField,
  showError,
  showMessage,
  state
} from "./page";
import { accountAddedText, successText } from "./texts";

const inspectTimeoutMs = 25_000;
// Other requests can need a read, a write and an undo, each of up to 20 seconds.
const requestTimeoutMs = 65_000;
const retryMs = 1500;

type Pending = { id: string; resolve: (reply: PluginReply) => void; repeat?: () => void };
let pending: Pending | undefined;
let counterSave: Promise<PluginReply | undefined> | undefined;

// Asks the plugin for something and shows the answer. Returns nothing if it failed.
export async function request(question: PageRequest, account?: string): Promise<PluginReply | undefined> {
  // The click that ends the editing of the counter waits for that save, and does nothing if it fails.
  if (counterSave && !(await counterSave)) return;
  const { kind } = question;
  if (state.isBusy && kind !== "inspect") return;
  // A counter is saved when its field is left. Freezing or moving the page would then lose the click that left it.
  const isQuiet = kind === "counter";
  const wasMissing = state.isSetupKeyMissing;
  let isLoaded = kind !== "inspect";
  setBusy(!isQuiet);
  if (!isQuiet) hideCode();
  if (!isQuiet && kind !== "inspect") showMessage("Working…");
  try {
    const reply = await ask(question);
    applyReply(reply);
    if (reply.settings) isLoaded = true;
    if (reply.error) {
      showError(reply.error);
      return;
    }
    if (reply.missing)
      showError("This computer doesn't have the setup key for this account. Add it again and the key works as before.");
    else if (kind === "enroll") showAdded(wasMissing, account);
    else showMessage(successText(kind, reply));
    if (reply.code && reply.expires && !document.hidden) showCode(reply.code, reply.expires);
    return reply;
  } catch {
    // A late change may still succeed, so the page loads again before more edits.
    isLoaded = false;
    setupKeyField.value = "";
    showError("The plugin isn't answering. Trying again… If this stays, select the key again.");
  } finally {
    pending = undefined;
    if (isLoaded) {
      setIdle();
      // After a failure, the next paste goes straight into the field.
      if (kind === "enroll" && needsSetupKey()) setupKeyField.focus();
    } else setTimeout(loadKey, retryMs);
  }
}

// Asks for the key's settings, or repeats the question that is still open.
export function loadKey() {
  if (pending) pending.repeat?.();
  else void request({ kind: "inspect" });
}

export function resolveRequest(reply: PluginReply) {
  if (reply.id === pending?.id) pending?.resolve(reply);
}

export async function saveCounter() {
  const counter = counterField.valueAsNumber;
  if (needsSetupKey() || state.isBusy || counter === state.storedCounter) return;
  counterField.disabled = true;
  counterSave = request({ kind: "counter", counter, from: state.storedCounter });
  await counterSave;
  counterSave = undefined;
  counterField.disabled = false;
}

function ask(question: PageRequest) {
  return new Promise<PluginReply>((resolve, reject) => {
    const id = crypto.randomUUID();
    const isInspect = question.kind === "inspect";
    const sendQuestion = () => send("sendToPlugin", { ...question, id });
    // The plugin ignores a page that isn't shown yet, so the first question may get lost.
    pending = { id, resolve, repeat: isInspect ? sendQuestion : undefined };
    setTimeout(reject, isInspect ? inspectTimeoutMs : requestTimeoutMs);
    sendQuestion();
  });
}

function applyReply({ system, settings, missing, counter }: PluginReply) {
  if (system) {
    state.system = system;
    // OpenDeck would show the code in its window and keep it on disk.
    if (isOnLinux()) for (const choice of document.querySelectorAll("[data-shows-code]")) choice.remove();
  }
  if (settings) fillForm(settings, missing);
  if (counter !== undefined) {
    state.storedCounter = counter;
    counterField.value = String(counter);
  }
}

function showAdded(wasMissing: boolean, account?: string) {
  // The user has to check the counter there.
  if (wasMissing && state.saved.hotp) element<HTMLDetailsElement>("advanced").open = true;
  showMessage(accountAddedText(wasMissing, account));
}
