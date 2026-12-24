// TypeScript does not know yet that Web Audio can play on a selected device.
type RoutedContext = AudioContext & { setSinkId(id: string): Promise<void> };

// A loud voice would crackle at a double volume, so only its peaks are held back.
const limit = { threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.1 };
// The compressor of Web Audio also makes everything louder, by a fixed part of what it takes from
// the loudest sound. Undo that: https://webaudio.github.io/web-audio-api/#computing-the-makeup-gain
const makeup = 10 ** ((-limit.threshold * (1 - 1 / limit.ratio) * 0.6) / 20);

interface Graph {
  source: MediaStreamAudioSourceNode;
  gain: GainNode;
  limiter: DynamicsCompressorNode;
  trim: GainNode;
}

// An audio element cannot play louder than the original. Above that the sound of a person goes
// through an amplifier, while everyone else keeps the plain element.
export class VolumeBoost {
  private readonly graphs = new Map<HTMLMediaElement, Graph>();
  private context?: RoutedContext;
  private sink = "";

  // The amplifier starts and stops asynchronously. Then every volume must be applied again.
  constructor(private readonly onChange: () => void) {}

  // Sets the volume of the element. If the amplifier cannot run, the person stays audible at 100%.
  apply(element: HTMLMediaElement, volume: number, setPlain: (volume: number) => void) {
    const context = volume > 1 ? this.start() : undefined;
    if (context?.state !== "running") {
      this.release(element);
      setPlain(Math.min(1, volume));
      return;
    }
    // The element keeps playing silently: without it the browser stops decoding the track.
    setPlain(0);
    const graph = this.graphs.get(element) ?? this.connect(context, element);
    graph.gain.gain.setTargetAtTime(volume, context.currentTime, 0.02);
  }

  release(element: HTMLMediaElement) {
    const graph = this.graphs.get(element);
    if (!graph) return;
    graph.source.disconnect();
    graph.gain.disconnect();
    graph.limiter.disconnect();
    graph.trim.disconnect();
    this.graphs.delete(element);
  }

  async setOutput(id: string) {
    const previous = this.sink;
    this.sink = id;
    try {
      await this.context?.setSinkId(id);
    } catch (reason) {
      this.sink = previous;
      throw reason;
    }
  }

  // Playback may need a click of the user first.
  async resume() {
    if (this.context?.state === "suspended") await this.context.resume();
  }

  close() {
    for (const element of this.graphs.keys()) this.release(element);
    const context = this.context;
    this.context = undefined;
    if (!context) return;
    context.onstatechange = null;
    void context.close().catch(() => {});
  }

  private start() {
    if (this.context) {
      // Moving the slider is the action of the user that the browser may have waited for.
      void this.resume().catch(() => {});
      return this.context;
    }
    try {
      const options = { latencyHint: "interactive", sinkId: this.sink } as const;
      const context = new AudioContext(options) as RoutedContext;
      context.onstatechange = this.onChange;
      this.context = context;
      return context;
    } catch {
      return undefined;
    }
  }

  private connect(context: AudioContext, element: HTMLMediaElement) {
    const source = context.createMediaStreamSource(element.srcObject as MediaStream);
    const gain = context.createGain();
    const limiter = new DynamicsCompressorNode(context, limit);
    const trim = new GainNode(context, { gain: 1 / makeup });
    source.connect(gain).connect(limiter).connect(trim).connect(context.destination);
    const graph = { source, gain, limiter, trim };
    this.graphs.set(element, graph);
    return graph;
  }
}
