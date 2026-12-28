import { type Code, exclusive, makeCode, restoreCounter, usesCounter } from "../services/account-records";
import type { Desktop } from "../services/desktop";
import type { SecretStore } from "../services/secret-store";
import { keyArt, type Look } from "../shared/key-art";
import { type KeySettings, typingTimeMs } from "../shared/settings";
import { type FailureReason, ProcessFailure } from "../system/process";
import { failureMessages } from "./failure-messages";
import type { TypingGate } from "./typing-gate";
import { VisibleCodes } from "./visible-codes";

export const holdMs = 500;
// A second tap this soon after the first locks a key. Every tap on such a key waits this long.
export const doubleTapMs = 350;
// How long after a press the active app may still be read. Later, the user could be in another one.
const maxAppReadMs = 250;
// How late a hold may be noticed.
const maxHoldDelayMs = 100;
// After this time the user no longer expects the code.
const maxDeliveryDelayMs = 6000;
// Hides a code even when Stream Deck never says that the key was released.
const maxRevealMs = 10_000;
// The time to type a code at full speed, and for the website to read it.
const minTimeLeftMs = 5000;
const websiteTimeMs = 800;
const nextCodeDelayMs = 50;
// These failures happen before the first digit, so nobody saw the code.
const nothingTypedReasons: FailureReason[] = ["access", "automation", "install"];

// What a key needs from Stream Deck.
export type Screen = {
  show(image: string | undefined, onlyOnDevice: boolean): void;
  // Says how a press ended.
  report(text: string): void;
  reportProblem(text: string): void;
  counterChanged(next: number): void;
  // Two taps locked or unlocked the key. The new settings then make a new key.
  setLocked(locked: boolean): void;
  theme(): Look;
};

type Press = {
  startedAt: number;
  controller: AbortController;
  activeApp: Promise<string | ProcessFailure>;
  isHeld: boolean;
  // It is clear what the press does, so letting go changes nothing any more.
  isDecided: boolean;
  // When typing or copying starts. A second tap can't stop it any more then.
  deliversAt: number;
  timer?: ReturnType<typeof setTimeout>;
};
type PreparedCode = Code & { app: string; record: string; start: number };

const asFailure = (error: unknown) => (error instanceof ProcessFailure ? error : new ProcessFailure());

// One key on a Stream Deck: what it shows, and what a tap, a hold and two taps do.
export class TotpKey {
  // Empty on a key without an account, which never starts a press.
  private readonly accountId: string;
  private readonly visibleCodes: VisibleCodes;

  private press?: Press;
  private lastTapAt = -Infinity;
  private status?: { word: string; until: number };
  // The codes that a hold shows: the current one and the next.
  private revealed: Code[] = [];
  private lastImage?: string;
  // The device shows something that the Stream Deck app must not show.
  private showsPrivateImage = false;
  private redrawTimer?: ReturnType<typeof setTimeout>;
  private isClosed = false;

  constructor(
    private readonly settings: KeySettings,
    private readonly screen: Screen,
    private readonly store: SecretStore,
    private readonly desktop: Desktop,
    private readonly gate: TypingGate
  ) {
    this.accountId = settings.accountId ?? "";
    this.visibleCodes = new VisibleCodes(
      settings,
      () => store.getSecret(this.accountId),
      () => this.redraw()
    );
    this.redraw();
  }

  // The key was pressed.
  async down() {
    if (this.isClosed) return;
    const isDoubleTap = this.isSecondTap();
    if (this.settings.lock && this.accountId && isDoubleTap) {
      this.toggleLock();
      return;
    }
    if (this.press) return;
    if (!this.accountId) {
      this.screen.reportProblem("This key has no account yet.");
      return;
    }
    if (this.settings.locked) {
      this.showStatus("Tap twice");
      this.screen.report("This key is locked. Tap it twice to unlock it.");
      return;
    }
    if (!this.gate.tryEnter()) {
      // A tap right after this key's own code changes nothing.
      if (this.gate.isBusy || !this.status) this.showStatus("Busy");
      return;
    }

    const press = this.startPress();
    // Without a hold action, the press itself counts as the tap.
    if (this.settings.reveal || this.holdDelivers) press.timer = setTimeout(() => void this.hold(press), holdMs);
    else await this.tap(press);
  }

  // The key was released.
  async up() {
    const { press } = this;
    if (!press || press.isDecided) return;
    clearTimeout(press.timer);
    const wasHeld = press.isHeld || Date.now() - press.startedAt >= holdMs;
    if (!wasHeld) await this.tap(press);
    else if (this.holdDelivers) await this.hold(press);
    else this.cancel();
  }

  // A step of a Multi Action. It has no hold and no lock, and types into the app that is active when it starts.
  async runStep() {
    if (this.isClosed || this.press) return;
    if (!this.accountId || !this.gate.tryEnter()) {
      this.screen.reportProblem(
        "This step was skipped, because its key has no account or another code was being typed."
      );
      return;
    }
    const controller = new AbortController();
    this.press = {
      startedAt: Date.now(),
      controller,
      activeApp: this.desktop.findActiveApp(controller.signal).catch(asFailure),
      isHeld: false,
      isDecided: true,
      deliversAt: Infinity
    };
    await this.deliver(this.press);
  }

  // Stops the current press and hides its code.
  cancel() {
    this.endPress();
    this.clearPicture();
    this.redraw();
  }

  // Also forgets the codes of the Code face, after the account changed or the computer slept.
  forget() {
    this.visibleCodes.clear();
    this.cancel();
  }

  // The key left the Stream Deck, or new settings replace it.
  close() {
    this.visibleCodes.close();
    // A code that is already being typed finishes. Half a code helps nobody, and it still can't reach another app.
    if (!this.press?.isDecided) this.endPress();
    this.clearPicture();
    if (this.showsPrivateImage) this.redraw();
    this.isClosed = true;
    clearTimeout(this.redrawTimer);
  }

  private get holdDelivers() {
    return this.settings.holdEnter || this.settings.holdCopy;
  }

  private isSecondTap() {
    const now = performance.now();
    const gap = now - this.lastTapAt;
    this.lastTapAt = now;
    // While a code still waits, the second tap may be slower. Just before typing starts, it is too late.
    if (this.press) return gap < holdMs && Date.now() < this.press.deliversAt - 250;
    return gap < (this.settings.locked ? holdMs : doubleTapMs);
  }

  private toggleLock() {
    const { locked } = this.settings;
    this.cancel();
    // A third quick tap does nothing. The gate may belong to another key that is typing.
    if (!this.gate.isBusy) this.gate.leaveWithPause();
    this.screen.report(locked ? "Key unlocked." : "Key locked. Tap it twice to unlock it.");
    this.screen.setLocked(!locked);
  }

  private startPress(): Press {
    const controller = new AbortController();
    const startedAt = Date.now();
    const activeApp = this.desktop.captureActiveApp(controller.signal).then((app) => {
      const elapsed = Date.now() - startedAt;
      const isInTime = elapsed >= 0 && elapsed <= maxAppReadMs;
      return app && isInTime ? app : new ProcessFailure("starting");
    }, asFailure);
    const press = { startedAt, controller, activeApp, isHeld: false, isDecided: false, deliversAt: Infinity };
    this.press = press;
    this.status = undefined;
    this.redraw();
    return press;
  }

  private async tap(press: Press) {
    press.isDecided = true;
    // On a key that two taps can lock, the second one may still come.
    const wait = this.settings.lock ? doubleTapMs - (Date.now() - press.startedAt) : 0;
    if (wait > 0) press.timer = setTimeout(() => void this.deliver(press), Math.min(wait, doubleTapMs));
    else await this.deliver(press);
  }

  private async hold(press: Press) {
    if (press !== this.press || press.isDecided) return;
    press.isHeld = true;
    if (!this.holdDelivers) {
      await this.reveal(press);
      return;
    }
    press.isDecided = true;
    await this.deliver(press);
  }

  // Shows the code on the key until it is released.
  private async reveal(press: Press) {
    press.controller.abort();
    press.timer = setTimeout(() => this.cancel(), maxRevealMs);
    try {
      const codes = await exclusive(this.accountId, async () => {
        const [app, record] = await Promise.all([press.activeApp, this.store.getSecret(this.accountId)]);
        if (this.press !== press) return;
        // Reading the active app fails while the computer is locked.
        if (app instanceof ProcessFailure) throw app;
        if (!record) throw new ProcessFailure("missing");
        const code = await this.makeCode(record);
        if (usesCounter(record)) return [code];
        // Held past the end of a period, the key goes on with the next code.
        return [code, await this.makeCode(record, code.expires)];
      });
      if (!codes || this.press !== press) return;
      this.revealed = codes;
      this.redraw();
    } catch (error) {
      if (this.press === press) this.showFailure(error);
    }
  }

  // Types or copies a code.
  private async deliver(press: Press) {
    const { copy, enter } = this.deliveryFor(press);
    let prepared: PreparedCode | undefined;
    try {
      // The computer was busy, and nobody can tell a tap from a hold. A wrong Enter is worse than a missed press.
      if (press.isHeld && Date.now() - press.startedAt > holdMs + maxHoldDelayMs) throw new ProcessFailure("starting");
      prepared = await exclusive(this.accountId, () => this.prepareCode(press, copy, enter));
      if (!prepared || this.press !== press) return;

      const { app, code, start, expires } = prepared;
      const { signal } = press.controller;
      const delay = this.settings.typeDelayMs;
      if (copy) await this.desktop.copyCode({ code, start, expires }, signal);
      else await this.desktop.typeCode({ app, code, delay, start, expires, enter }, signal);
      if (this.press !== press) return;
      this.showStatus(copy ? "Copied" : "Typed", 950);
      this.screen.report(copy ? "Code copied." : "Code typed.");
    } catch (error) {
      if (prepared?.counter !== undefined && nothingTypedReasons.includes(asFailure(error).reason))
        await this.restoreCounter(prepared.record);
      if (this.press === press) this.showFailure(error);
    } finally {
      if (this.press === press) {
        this.press = undefined;
        this.gate.leaveWithPause();
      }
    }
  }

  private deliveryFor(press: Press) {
    if (!press.isHeld) return this.settings;
    const enter = this.settings.holdEnter;
    return { copy: !enter, enter };
  }

  // Checks everything that can stop a press, and then makes its code. Returns nothing if the press was canceled.
  private async prepareCode(press: Press, copy: boolean, enter: boolean): Promise<PreparedCode | undefined> {
    const [app, record] = await Promise.all([copy ? "" : press.activeApp, this.store.getSecret(this.accountId)]);
    if (this.press !== press) return;
    if (app instanceof ProcessFailure) throw app;
    if (app === "own") throw new ProcessFailure("own");
    if (!record) throw new ProcessFailure("missing");
    const isCounted = usesCounter(record);
    if (copy && isCounted) {
      // Copying needs no active app, but a locked computer must not use up a counter.
      const active = await press.activeApp;
      if (active instanceof ProcessFailure) throw active;
    }

    this.checkDeliveryDelay(press);
    const start = isCounted ? Date.now() : this.chooseStart(enter);
    press.deliversAt = start;
    const code = await this.makeCode(record, start);
    // Saving a counter can be slow.
    this.checkDeliveryDelay(press);
    return { ...code, app, record, start };
  }

  // Starts now, or waits for the next code if this one is about to expire.
  private chooseStart(enter: boolean) {
    const now = Date.now();
    const period = this.settings.period * 1000;
    const timeLeft = period - (now % period);
    const timeNeeded = Math.max(minTimeLeftMs, typingTimeMs({ ...this.settings, enter }) + websiteTimeMs);
    if (timeLeft > Math.min(timeNeeded, period - 1)) return now;
    const start = now + timeLeft + nextCodeDelayMs;
    this.showStatus("Wait", start - now);
    return start;
  }

  private checkDeliveryDelay(press: Press) {
    if (Date.now() - press.startedAt > maxDeliveryDelayMs) throw new ProcessFailure("expired");
  }

  private async makeCode(record: string, timestamp?: number) {
    const code = await makeCode(this.store, this.accountId, record, this.settings, timestamp);
    if (code.counter !== undefined) this.screen.counterChanged(code.counter);
    return code;
  }

  private async restoreCounter(usedRecord: string) {
    const counter = await restoreCounter(this.store, this.accountId, usedRecord).catch(() => undefined);
    if (counter !== undefined) this.screen.counterChanged(counter);
  }

  private endPress() {
    if (!this.press) return;
    clearTimeout(this.press.timer);
    this.press.controller.abort();
    this.press = undefined;
    this.gate.leave();
  }

  private clearPicture() {
    this.revealed = [];
    this.status = undefined;
  }

  private showStatus(word: string, durationMs = 1400) {
    this.status = { word, until: Date.now() + durationMs };
    this.redraw();
  }

  private showFailure(error: unknown) {
    const { word, text } = failureMessages[asFailure(error).reason];
    this.showStatus(word);
    this.screen.reportProblem(text);
  }

  // Draws the key now, and again with every second.
  private redraw() {
    if (this.isClosed) return;
    clearTimeout(this.redrawTimer);
    if (!this.accountId) {
      this.screen.show(undefined, false);
      return;
    }
    const now = Date.now();
    this.dropExpired(now);
    const period = this.settings.period * 1000;
    const seconds = Math.ceil((period - (now % period)) / 1000);
    const code = this.codeToShow(now);
    const status = this.statusText(now);
    this.show(keyArt({ ...this.screen.theme(), ...this.settings, seconds, code, status }), !!code);

    const nextSecond = 1000 - (now % 1000);
    const statusEnd = this.status ? this.status.until - now : Infinity;
    this.redrawTimer = setTimeout(() => this.redraw(), Math.min(nextSecond, statusEnd));
  }

  private show(image: string, hasCode: boolean) {
    if (image === this.lastImage) return;
    this.lastImage = image;
    // The Stream Deck app never gets a code. For the Code face it keeps showing the padlock, so it gets no words either.
    this.showsPrivateImage = hasCode || (this.settings.face === "code" && !!this.status);
    this.screen.show(image, this.showsPrivateImage);
  }

  private dropExpired(now: number) {
    this.revealed = this.revealed.filter(({ expires }) => now < expires);
    if (!this.status) return;
    // No word stays longer than ten seconds, even if the clock is set back.
    const timeLeft = this.status.until - now;
    if (timeLeft <= 0 || timeLeft > 10_000) this.status = undefined;
  }

  private codeToShow(now: number) {
    if (this.revealed.length > 0) return this.revealed[0].code;
    const { face, hotp, locked } = this.settings;
    if (this.status || face !== "code" || hotp || locked) return;
    if (this.desktop.isUnlocked()) return this.visibleCodes.codeAt(now);
    this.visibleCodes.clear();
  }

  private statusText(now: number) {
    if (!this.status) return;
    const { word, until } = this.status;
    return word === "Wait" ? `Wait ${Math.ceil((until - now) / 1000)}` : word;
  }
}
