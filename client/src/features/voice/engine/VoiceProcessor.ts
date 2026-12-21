import type { AudioProcessorOptions, Track, TrackProcessor } from "livekit-client";
import workletUrl from "./voiceGate.worklet.ts?worker&url";

interface Graph {
  source: MediaStreamAudioSourceNode;
  gate: AudioWorkletNode;
  output: MediaStreamAudioDestinationNode;
}

function dispose({ source, gate, output }: Graph) {
  source.disconnect();
  gate.onprocessorerror = null;
  gate.port.onmessage = null;
  gate.port.postMessage(null);
  gate.port.close();
  gate.disconnect();
  output.stream.getTracks().forEach((track) => track.stop());
}

// LiveKit owns the raw input and AudioContext. This processor only owns its
// generated stream and graph. The raw microphone never connects to speakers.
export class VoiceProcessor implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  readonly name = "dadis-voice-gate";
  processedTrack?: MediaStreamTrack;
  private graph?: Graph;
  private revision = 0;
  private broken = false;
  private enabled = false;
  private transmitting = false;
  private thresholdDb: number;
  private readonly onChange: () => void;
  private readonly onFailure: () => void;

  constructor(thresholdDb: number, onChange: () => void, onFailure: () => void) {
    this.thresholdDb = thresholdDb;
    this.onChange = onChange;
    this.onFailure = onFailure;
  }

  get failed() {
    return this.broken;
  }

  get active() {
    return this.transmitting;
  }

  setThreshold(db: number) {
    if (this.thresholdDb === db) return;
    this.thresholdDb = db;
    this.configure();
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.configure();
  }

  private configure() {
    if (this.graph && this.processedTrack) this.processedTrack.enabled = this.enabled && !this.broken;
    this.graph?.gate.port.postMessage({ enabled: this.enabled, thresholdDb: this.thresholdDb });
    this.setActive(false);
  }

  private setActive(active: boolean) {
    if (active === this.transmitting) return;
    this.transmitting = active;
    this.onChange();
  }

  async init({ audioContext, track }: AudioProcessorOptions) {
    const revision = ++this.revision;
    await audioContext.audioWorklet.addModule(workletUrl);
    if (this.revision !== revision) throw new Error("Audio setup cancelled");

    const source = audioContext.createMediaStreamSource(new MediaStream([track]));
    const output = audioContext.createMediaStreamDestination();
    let gate: AudioWorkletNode;
    try {
      gate = new AudioWorkletNode(audioContext, this.name, {
        channelCount: 1,
        channelCountMode: "explicit",
        outputChannelCount: [1],
        processorOptions: { thresholdDb: this.thresholdDb },
      });
    } catch (reason) {
      output.stream.getTracks().forEach((track) => track.stop());
      throw reason;
    }
    const graph = { source, gate, output };
    try {
      output.channelCount = 1;
      const [processed] = output.stream.getAudioTracks();
      if (!processed || processed.readyState !== "live") throw new Error("No voice output");
      processed.enabled = false;
      gate.port.onmessage = ({ data }) => {
        if (this.graph === graph) this.setActive(this.enabled && !this.broken && data === true);
      };
      gate.onprocessorerror = () => {
        if (this.graph !== graph) return;
        this.broken = true;
        this.setEnabled(false);
        this.onFailure();
      };
      source.connect(gate).connect(output);
      this.broken = false;
      this.graph = graph;
      this.processedTrack = processed;
      this.configure();
    } catch (reason) {
      dispose(graph);
      throw reason;
    }
  }

  async restart(options: AudioProcessorOptions) {
    // Retain a stopped output reference during restart. LiveKit falls back to
    // raw audio when processedTrack is undefined, even after a failed restart.
    this.releaseGraph();
    this.broken = true;
    await this.init(options);
  }

  private releaseGraph() {
    this.revision++;
    if (this.processedTrack) this.processedTrack.enabled = false;
    if (this.graph) dispose(this.graph);
    this.graph = undefined;
    this.setActive(false);
  }

  async destroy() {
    this.enabled = false;
    this.releaseGraph();
  }
}
