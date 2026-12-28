import streamDeck, {
  action,
  type DidReceiveSettingsEvent,
  type KeyAction,
  type KeyDownEvent,
  type KeyUpEvent,
  type PropertyInspectorDidAppearEvent,
  type SendToPluginEvent,
  SingletonAction,
  Target,
  type TitleParametersDidChangeEvent,
  type WillAppearEvent,
  type WillDisappearEvent
} from "@elgato/streamdeck";
import { answerPage } from "../services/account-requests";
import { prepareActiveApp } from "../services/active-app";
import { watchComputerLock } from "../services/computer-lock";
import { desktop, prepareCopying, prepareTyping } from "../services/desktop";
import { readKeySettings } from "../services/key-settings";
import { prepareSecretStore, SystemSecretStore } from "../services/secret-store";
import { cleanName } from "../shared/clean-name";
import { defaultLook, type Look } from "../shared/key-art";
import type { PageRequest, PluginReply } from "../shared/page-messages";
import { type GlobalSettings, type KeySettings, parseTheme, type Settings } from "../shared/settings";
import { containsSecret } from "../shared/setup-key";
import { ProcessFailure } from "../system/process";
import { isLinux, system } from "../system/system";
import { failureMessages } from "./failure-messages";
import { type Screen, TotpKey } from "./totp-key";
import { TypingGate } from "./typing-gate";

type TitleEvent = TitleParametersDidChangeEvent<Settings>;
type Entry = {
  key: TotpKey;
  action: KeyAction<Settings>;
  settings: KeySettings;
  // The settings page is changing its account.
  isBusy: boolean;
  // Its title looked like a setup key.
  hasRefusedTitle?: boolean;
};

// OpenDeck fills in its title field again with every new picture, which could drop a letter that is being typed.
const titlePauseMs = 700;

// Stream Deck may be gone or busy. A picture or a message is never worth stopping for.
const ignoreFailure = (work: Promise<unknown>) => void work.catch(() => {});

// Connects Stream Deck's events with the keys.
@action({ UUID: "com.sturdza.totp.type" })
export class TotpAction extends SingletonAction<Settings> {
  private readonly keys = new Map<string, Entry>();
  private readonly gate = new TypingGate();
  private readonly store = new SystemSecretStore();
  // Titles that arrived while their key was being changed.
  private readonly waitingTitles = new Map<string, TitleEvent>();
  private theme: Look = defaultLook;

  // Keys use the new theme when they redraw within a second, so dragging a color can't flood the device.
  setTheme(settings: GlobalSettings) {
    this.theme = parseTheme(settings);
  }

  // The computer slept, so no visible code may stay.
  wake() {
    for (const { key } of this.keys.values()) key.forget();
  }

  override onWillAppear(event: WillAppearEvent<Settings>) {
    if (event.action.isKey()) this.addKey(event.action, event.payload.settings);
  }

  // Keys stay when their Stream Deck disconnects, because the app may not announce them again.
  override onWillDisappear(event: WillDisappearEvent<Settings>) {
    this.removeKey(event.action.id);
    this.updateHelpers();
  }

  override onDidReceiveSettings(event: DidReceiveSettingsEvent<Settings>) {
    if (event.action.isKey()) this.addKey(event.action, event.payload.settings);
  }

  override onKeyDown(event: KeyDownEvent<Settings>) {
    const entry = this.keys.get(event.action.id);
    if (!entry || entry.isBusy) ignoreFailure(event.action.showAlert());
    else if (entry.action.isInMultiAction()) void entry.key.runStep();
    else void entry.key.down();
  }

  override async onKeyUp(event: KeyUpEvent<Settings>) {
    await this.keys.get(event.action.id)?.key.up();
  }

  // Stream Deck's own Title field names the key.
  override async onTitleParametersDidChange(event: TitleEvent) {
    const { id } = event.action;
    if (isLinux()) {
      // Wait until the user stops typing.
      this.waitingTitles.set(id, event);
      await new Promise((resolve) => setTimeout(resolve, titlePauseMs));
      if (this.waitingTitles.get(id) !== event) return;
    }
    // Only the newest title counts, or a deleted one could come back.
    this.waitingTitles.delete(id);
    const entry = this.keys.get(id);
    if (!entry) return;
    if (entry.isBusy) this.waitingTitles.set(id, event);
    else await this.changeTitle(entry, event.payload.title);
  }

  // OpenDeck loads the pages of all keys at once and keeps them. Each asks for its settings when it is shown.
  override async onPropertyInspectorDidAppear(event: PropertyInspectorDidAppearEvent<Settings>) {
    await this.tellPage(event.action.id, { shown: true });
  }

  override async onSendToPlugin(event: SendToPluginEvent<PageRequest & { id: string }, Settings>) {
    const { action, payload: request } = event;
    if (!request || typeof request.id !== "string" || !action.isKey() || !isPageOpen(action.id)) return;
    const answer = (reply: PluginReply) => this.tellPage(action.id, { ...reply, id: request.id });
    const entry = this.keys.get(action.id);
    if (!entry)
      await answer({ error: "This key's settings don't work with this version. Delete the key and add it again." });
    else if (entry.isBusy) await answer({ error: "This key is busy. Try again in a moment." });
    else await this.handleRequest(entry, request, answer);
  }

  private async handleRequest(entry: Entry, request: PageRequest, answer: (reply: PluginReply) => Promise<void>) {
    const { id } = entry.action;
    const { accountId } = entry.settings;
    // Reading for the settings page changes nothing, so taps still work.
    const isReadOnly = request.kind === "inspect";
    const changesAccount = request.kind === "enroll" || request.kind === "delete";
    entry.isBusy = !isReadOnly;
    try {
      if (request.kind === "delete" && accountId) this.forgetCodes(accountId);
      else if (!isReadOnly && request.kind !== "preview") entry.key.cancel();
      const reply = await answerPage(this.store, entry.settings, request, (settings) => this.save(entry, settings));
      // The title may have changed while a slow password store answered.
      if (isReadOnly) reply.settings = this.keys.get(id)?.settings;
      await answer(reply);
    } catch (error) {
      await answer({ error: describeStoreFailure(error) });
    } finally {
      // Copies of this key may still show codes of a deleted setup key, or wait for one that is back.
      if (accountId && changesAccount) this.forgetCodes(accountId);
      // A page can ask twice, so an old question may end while a change is still running.
      if (!isReadOnly) entry.isBusy = false;
      const title = this.waitingTitles.get(id);
      if (title) await this.onTitleParametersDidChange(title);
    }
  }

  private async save(entry: Entry, settings: Settings) {
    const isCurrent = () => this.keys.get(entry.action.id) === entry;
    if (!isCurrent()) throw new Error("Key changed");
    await entry.action.setSettings(settings);
    if (isCurrent()) this.addKey(entry.action, settings);
  }

  private async changeTitle(entry: Entry, text: string) {
    const { id } = entry.action;
    // A title of only spaces hides the name.
    const title = cleanName(text) || (text ? " " : "");
    // The page may still ask to delete a title that was refused.
    if (entry.hasRefusedTitle) await this.tellPage(id, { note: "" });
    entry.hasRefusedTitle = containsSecret(title);
    if (title === (entry.settings.title ?? "")) return;
    if (!entry.hasRefusedTitle) {
      await this.changeSettings(entry, { title });
      return;
    }
    ignoreFailure(entry.action.showAlert());
    await this.tellPage(id, {
      error:
        "That looks like a setup key. Delete it from Title, because exported profiles contain titles. Paste it below. If it is a name, put dots between the words."
    });
  }

  private async changeSettings(entry: Entry, changes: Settings) {
    const settings = { ...entry.settings, ...changes };
    // Use them at once, because the key may disappear or change again while they are saved.
    this.addKey(entry.action, settings);
    await entry.action.setSettings(settings);
    await this.tellPage(entry.action.id, { settings });
  }

  // Adds a key, or replaces it after its settings changed.
  private addKey(action: KeyAction<Settings>, stored: Settings) {
    this.removeKey(action.id);
    try {
      const settings = readKeySettings(stored);
      // A Multi Action step has no picture, so it never prepares visible codes.
      const shown: KeySettings = action.isInMultiAction() ? { ...settings, face: "minimal" } : settings;
      const key = new TotpKey(shown, this.createScreen(action, settings), this.store, desktop, this.gate);
      this.keys.set(action.id, { key, action, settings, isBusy: false });
    } catch {
      ignoreFailure(action.showAlert());
    }
    this.updateHelpers();
  }

  private removeKey(id: string) {
    this.keys.get(id)?.key.close();
    this.keys.delete(id);
  }

  private createScreen(action: KeyAction<Settings>, { accountId }: KeySettings): Screen {
    const isStep = action.isInMultiAction();
    // Only OpenDeck shows a picture for a step.
    const hasPicture = !isStep || isLinux();
    // OpenDeck draws its warning sign over the word on the key.
    const alertHidesWord = isLinux() && !!accountId && !isStep;
    return {
      show: (svg, onlyOnDevice) => {
        if (!hasPicture) return;
        const image = svg && `data:image/svg+xml,${encodeURIComponent(svg)}`;
        const target = onlyOnDevice ? Target.Hardware : Target.HardwareAndSoftware;
        ignoreFailure(action.setImage(image, { target }));
      },
      report: (text) => ignoreFailure(this.tellPage(action.id, { note: text })),
      reportProblem: (text) => {
        if (!alertHidesWord) ignoreFailure(action.showAlert());
        ignoreFailure(this.tellPage(action.id, { error: text }));
      },
      counterChanged: (counter) => {
        // The open page may belong to a copy of this key.
        const openId = streamDeck.ui.action?.id ?? "";
        if (this.keys.get(openId)?.settings.accountId === accountId) ignoreFailure(this.tellPage(openId, { counter }));
      },
      setLocked: (locked) => {
        const entry = this.keys.get(action.id);
        if (entry) ignoreFailure(this.changeSettings(entry, { locked }));
      },
      theme: () => this.theme
    };
  }

  // Starts the helpers that the keys need, so no tap has to wait for them.
  private updateHelpers() {
    const keys = Array.from(this.keys.values())
      .filter(({ action, settings }) => settings.accountId && !action.isInMultiAction())
      .map(({ settings }) => settings);
    watchComputerLock(keys.some(({ face, hotp }) => face === "code" && !hotp));
    if (keys.length === 0) return;
    prepareActiveApp();
    prepareSecretStore(keys.some(({ hotp }) => hotp));
    if (keys.some(({ copy, holdCopy }) => copy || holdCopy)) prepareCopying();
    if (keys.some(({ copy, holdEnter }) => !copy || holdEnter)) prepareTyping();
  }

  private forgetCodes(accountId: string) {
    for (const { key, settings } of this.keys.values()) if (settings.accountId === accountId) key.forget();
  }

  // Only the key's own settings page may hear about it.
  private async tellPage(id: string, reply: PluginReply) {
    if (isPageOpen(id)) await streamDeck.ui.sendToPropertyInspector(reply);
  }
}

const isPageOpen = (id: string) => streamDeck.ui.action?.id === id;

function describeStoreFailure(error: unknown) {
  const reason = error instanceof ProcessFailure ? error.reason : "failed";
  if (reason === "blocked" || reason === "install") return failureMessages[reason].text;
  return `Could not reach ${system().vaultName}. Unlock the computer and try again.`;
}
