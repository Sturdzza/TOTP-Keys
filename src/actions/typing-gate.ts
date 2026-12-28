const pauseMs = 350;

// Lets one key at a time type or copy. All keys share the same keyboard, so two codes could mix.
export class TypingGate {
  isBusy = false;
  private closedUntil = 0;

  tryEnter() {
    if (this.isBusy || performance.now() < this.closedUntil) return false;
    this.isBusy = true;
    return true;
  }

  leave() {
    this.isBusy = false;
    this.closedUntil = 0;
  }

  // Stays closed for a moment, so an extra tap does nothing.
  leaveWithPause() {
    this.isBusy = false;
    this.closedUntil = performance.now() + pauseMs;
  }
}
