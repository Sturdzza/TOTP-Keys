import { defaultOptions, isAccountId, type KeySettings, parseOptions, type Settings } from "../shared/settings";
import { isLinux, isWayland } from "../system/system";

// Checks the settings that Stream Deck stored, and turns off what this computer can't do safely.
export function readKeySettings(stored: Settings): KeySettings {
  const settings: KeySettings = parseOptions(stored);
  if (isAccountId(stored.accountId)) settings.accountId = stored.accountId;
  if (isLinux()) {
    // OpenDeck shows every picture of a key in its window and keeps it on disk, so no picture may hold a code.
    settings.reveal = false;
    if (settings.face === "code") settings.face = defaultOptions.face;
  }
  if (isWayland()) {
    // Wayland doesn't tell which app is active, so a key can only copy.
    settings.copy = true;
    settings.enter = settings.holdEnter = settings.holdCopy = false;
  }
  return settings;
}
