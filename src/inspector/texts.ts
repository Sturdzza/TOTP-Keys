import { keyName } from "../shared/key-art";
import type { PageRequest, PluginReply } from "../shared/page-messages";
import type { Options } from "../shared/settings";
import { isOnLinux, needsSetupKey, state } from "./page";

// The line under the name of the key.
export function hintText(options: Options) {
  if (needsSetupKey())
    return "Paste the setup key. Websites show it next to the QR code, often under “Can't scan it?”.";
  if (options.locked) return "Locked. Tap the key twice to unlock it.";
  const verb = options.copy ? "copy" : "type";
  const hold = state.isMultiAction ? "" : holdHint(options);
  return hold ? `Tap to ${verb} a code. ${hold}` : `Tap to ${verb} a one-time code.`;
}

// Says nothing if a hold does the same as a tap.
function holdHint({ reveal, holdEnter, holdCopy, copy, enter }: Options) {
  if (reveal) return "Hold to show it.";
  if (holdEnter && !enter) return copy ? "Hold to type it and press Enter." : "Hold to also press Enter.";
  if (holdCopy && !copy) return "Hold to copy it.";
  return "";
}

// What to say after a request worked.
export function successText(kind: PageRequest["kind"], reply: PluginReply) {
  if (kind === "delete") return "Deleted from this computer.";
  if (kind === "counter") return "Counter saved.";
  const usedCounter = reply.code !== undefined && reply.counter !== undefined;
  return usedCounter ? "This code is now used up. Your next tap makes a new one." : "";
}

// Says what to do next, because the first tap often lands while Stream Deck itself is active.
export function accountAddedText(wasMissing: boolean, account?: string) {
  const { saved, system, isMultiAction } = state;
  const name = keyName(saved);
  const keepsName = wasMissing || !!saved.title;
  const needsCounterCheck = wasMissing && saved.hotp;
  const needsPermission = system === "darwin" && (!saved.copy || saved.holdEnter);

  const added = account ? `Account added: ${account}` : "Account added";
  // The key keeps its name, so a link for the wrong account has to stand out.
  const place = keepsName && account && name ? `, on the key named ${name}` : "";
  const rename = isOnLinux() ? "Right-click the key and choose Edit to name it" : "Type a name in Title above";
  const next = name || isMultiAction ? "Now" : `${rename}, then`;
  return [
    `${added}${place}. ${next} click where the code should go and tap the key.`,
    needsPermission && "macOS asks for permission to type. Copying needs none.",
    // The number in a setup link is the one that the account started with.
    needsCounterCheck && "Check Next counter below first, or codes may be rejected."
  ]
    .filter(Boolean)
    .join(" ");
}
