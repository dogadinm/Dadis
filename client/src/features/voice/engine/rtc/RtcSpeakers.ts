interface Meter {
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  speaking: boolean;
}

// One context per call, no extra audio output. A failed meter must never interrupt a call.
export class RtcSpeakers {
  private context?: AudioContext;
  private readonly meters = new Map<string, Meter>();
  private readonly samples = new Float32Array(512);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly onChange: () => void) {}

  speaking(id: string) {
    return this.meters.get(id)?.speaking ?? false;
  }

  watch(id: string, track?: MediaStreamTrack) {
    if (this.meters.get(id)?.track === track) return;
    this.forget(id);
    if (!track) return;

    try {
      const context = (this.context ??= new AudioContext());
      const source = context.createMediaStreamSource(new MediaStream([track]));
      const analyser = context.createAnalyser();
      analyser.fftSize = this.samples.length;
      source.connect(analyser);
      this.meters.set(id, { track, source, analyser, speaking: false });
      this.timer ??= setInterval(() => this.sample(), 120);
    } catch {
      this.forget(id);
    }
  }

  forget(id: string) {
    this.meters.get(id)?.source.disconnect();
    this.meters.delete(id);
    if (!this.meters.size) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  clear() {
    for (const id of this.meters.keys()) this.forget(id);
    void this.context?.close().catch(() => {});
    this.context = undefined;
  }

  private sample() {
    let changed = false;
    for (const meter of this.meters.values()) {
      meter.analyser.getFloatTimeDomainData(this.samples);
      // The indicator is independent of the microphone's configured transmission threshold.
      const speaking = meter.track.enabled && this.samples.some((value) => Math.abs(value) > 0.015);
      if (speaking !== meter.speaking) {
        meter.speaking = speaking;
        changed = true;
      }
    }
    if (changed) this.onChange();
  }
}
