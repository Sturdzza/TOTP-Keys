import { defaultLook } from "../shared/key-art";
import { parseOptions, parseTheme } from "../shared/settings";
import { hideCode } from "./code-view";
import { send } from "./connection";
import { fillLook, fontNameField, readFields, refreshForm, selectedLook, showFittingRows, usesOtherFont } from "./form";
import { clearError, element, needsSetupKey, showError, showMessage, state } from "./page";

export const invalidOptions = "Check digits, period and delay. The code must fit within one period.";

// Saves every valid edit at once, so closing the page loses nothing.
export function saveEdit() {
  hideCode();
  showFittingRows();
  try {
    const { saved } = state;
    const options = parseOptions(readFields());
    // The message may still say that the key is locked.
    if (saved.locked && !options.locked) showMessage("");
    // Turning the lock off and on again must not bring an old one back.
    state.saved = { ...saved, locked: options.locked };
    refreshForm();
    checkFontName();
    if (!needsSetupKey()) send("setSettings", { ...options, accountId: saved.accountId });
  } catch {
    showError(invalidOptions);
  }
}

// Saves the colors and the font, for this key or for every key.
export function saveLook() {
  if (!element("shared-look").checked) {
    saveEdit();
    return;
  }
  checkFontName();
  state.theme = parseTheme({ theme: selectedLook() });
  refreshForm();
  send("setGlobalSettings", { theme: state.theme });
}

export function toggleSharedLook() {
  if (element("shared-look").checked) fillLook(state.theme);
  saveEdit();
}

export function resetLook() {
  fillLook(defaultLook);
  saveLook();
}

// The key uses Arial instead of a name that doesn't work.
function checkFontName() {
  if (usesOtherFont() && !fontNameField.validity.valid)
    showError("Use letters, numbers, spaces, dots and dashes in a font name.");
  else clearError();
}
