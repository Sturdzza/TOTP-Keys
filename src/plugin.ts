import streamDeck from "@elgato/streamdeck";
import { TotpAction } from "./actions/totp-action";
import type { GlobalSettings } from "./shared/settings";

// More detailed logs would contain setup keys and codes.
streamDeck.logger.setLevel("error");

const totpAction = new TotpAction();
streamDeck.actions.registerAction(totpAction);
streamDeck.system.onSystemDidWakeUp(() => totpAction.wake());
streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>(({ settings }) => totpAction.setTheme(settings));
void connect();
stopWithStreamDeck();

async function connect() {
  await streamDeck.connect();
  totpAction.setTheme(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
}

// A Stream Deck that crashed leaves its plugins running.
function stopWithStreamDeck() {
  const checkEveryMs = 5000;
  // A parent that ends within the first minute only started the plugin.
  const minChecks = 12;
  const parent = process.ppid;
  let checks = 0;
  const check = () => {
    try {
      // Signal 0 only asks whether the process exists.
      process.kill(parent, 0);
      checks++;
    } catch (error) {
      const isGone = (error as NodeJS.ErrnoException).code === "ESRCH";
      if (isGone && checks > minChecks) process.exit();
    }
  };
  setInterval(check, checkEveryMs).unref();
}
