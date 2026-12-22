// Mono gate for the audio rendering thread. All timing is in samples, independent
// of the render quantum, page visibility and main-thread timers.
export class VoiceGate {
  private readonly delay: Float32Array;
  private readonly windowSize: number;
  private readonly releaseSamples: number;
  private readonly fadeStep: number;
  private position = 0;
  private power = 0;
  private count = 0;
  private above = 0;
  private remaining = 0;
  private gain = 0;
  private thresholdPower = 0;

  constructor(sampleRate: number, thresholdDb: number) {
    // Look back far enough to retain the first syllable while rejecting short clicks.
    this.delay = new Float32Array(Math.round(sampleRate * 0.025));
    this.windowSize = Math.round(sampleRate * 0.006);
    this.releaseSamples = Math.round(sampleRate * 0.25);
    this.fadeStep = 1 / Math.round(sampleRate * 0.003);
    this.setThreshold(thresholdDb);
  }

  get active() {
    return this.remaining > 0 || this.gain > 0;
  }

  setThreshold(db: number) {
    this.thresholdPower = 10 ** (db / 10) * this.windowSize;
    this.reset();
  }

  reset() {
    this.delay.fill(0);
    this.position = this.power = this.count = this.above = this.remaining = this.gain = 0;
  }

  process(input: Float32Array | undefined, output: Float32Array) {
    for (let i = 0; i < output.length; i++) {
      const sample = input?.[i] ?? 0;
      this.power += sample * sample;
      if (++this.count === this.windowSize) {
        this.above = this.power >= this.thresholdPower ? this.above + 1 : 0;
        // Three consecutive 6 ms windows to open. Once open, a single window
        // refreshes the hold so quiet endings and natural speech pauses survive.
        if (this.above >= 3 || (this.remaining > 0 && this.above > 0)) {
          this.remaining = this.releaseSamples;
        }
        this.count = this.power = 0;
      }
      if (this.remaining > 0) {
        this.remaining--;
        this.gain = Math.min(1, this.gain + this.fadeStep);
      } else {
        this.gain = Math.max(0, this.gain - this.fadeStep);
      }
      output[i] = this.delay[this.position] * this.gain;
      this.delay[this.position] = sample;
      if (++this.position === this.delay.length) this.position = 0;
    }
  }
}
