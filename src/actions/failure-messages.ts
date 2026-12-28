import { missingSetupKey } from "../services/account-requests";
import type { FailureReason } from "../system/process";

// The key has room for one word. Its settings page, when open, shows the whole text.
export const failureMessages: Record<FailureReason, { word: string; text: string }> = {
  focus: {
    word: "Canceled",
    text: "Stopped, because you switched apps or the computer is locked. Tap again."
  },
  own: {
    word: "Canceled",
    text: "Stream Deck itself is active. Click where the code should go, then tap again."
  },
  held: {
    word: "Let go",
    text: "Shift, Ctrl, Alt, Cmd or the Windows key was held down. Let go of it, then tap again."
  },
  starting: {
    word: "Not ready",
    text: "The computer was busy and missed this tap. Tap again."
  },
  access: {
    word: "Access",
    text: "macOS blocked typing. Copying needs no permission: set Tap to Copies the code. To type, allow Stream Deck in System Settings → Privacy & Security → System & App Protection Override (Accessibility on older versions)."
  },
  automation: {
    word: "Access",
    text: "macOS blocked typing. Copying needs no permission: set Tap to Copies the code. To type, turn on System Events for Stream Deck in System Settings → Privacy & Security → Automation."
  },
  blocked: {
    word: "Blocked",
    text: "Windows blocked PowerShell, which this plugin needs. On a work computer, ask its administrator."
  },
  install: {
    word: "Install",
    text: "A program is missing. Install secret-tool, xdotool and xclip. Wayland needs secret-tool and wl-clipboard."
  },
  expired: {
    word: "Expired",
    text: "The computer was too slow and the code expired. Tap again."
  },
  missing: {
    word: "Set up",
    text: missingSetupKey
  },
  failed: {
    word: "Error",
    text: "Something went wrong. Tap again, or restart Stream Deck."
  }
};
