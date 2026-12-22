const delays = [500, 1500, 4000];
const stableAfterMs = 30_000;

// When to restore a lost connection and when to give up. The lobby and the call share this policy:
// losing the lobby also ends the call, so patience in only one of them would have no effect.
export class ReconnectPolicy {
  private attempts = 0;
  private connectedAt?: number;

  connected() {
    this.connectedAt = Date.now();
  }

  // The pause before the next attempt, or undefined when there are no attempts left.
  nextDelay(): number | undefined {
    // Only a connection that was stable for a while earns a new set of attempts.
    if (this.connectedAt !== undefined && Date.now() - this.connectedAt > stableAfterMs)
      this.attempts = 0;
    this.connectedAt = undefined;
    return delays[this.attempts++];
  }

  reset() {
    this.attempts = 0;
    this.connectedAt = undefined;
  }
}
