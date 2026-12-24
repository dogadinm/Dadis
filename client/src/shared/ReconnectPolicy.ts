const delays = [500, 1500, 4000, 10_000];
const stableAfterMs = 30_000;

// How long to wait before restoring a lost connection. The lobby and the call follow the same rule.
export class ReconnectPolicy {
  private attempts = 0;
  private connectedAt?: number;

  connected() {
    this.connectedAt = Date.now();
  }

  // The longest pause repeats until the connection is back.
  nextDelay() {
    // Only a connection that was stable for a while earns the short pauses again.
    if (this.connectedAt !== undefined && Date.now() - this.connectedAt > stableAfterMs)
      this.attempts = 0;
    this.connectedAt = undefined;
    return delays[Math.min(this.attempts++, delays.length - 1)];
  }

  reset() {
    this.attempts = 0;
    this.connectedAt = undefined;
  }
}
