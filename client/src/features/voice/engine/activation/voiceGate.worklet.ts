import { VoiceGate } from "./VoiceGate";

// The worklet runs in its own global scope, outside the browser's Window.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof VoiceGateProcessor): void;

class VoiceGateProcessor extends AudioWorkletProcessor {
  private readonly gate: VoiceGate;
  private enabled = false;
  private stopped = false;

  constructor(options: { processorOptions: { thresholdDb: number } }) {
    super();
    this.gate = new VoiceGate(sampleRate, options.processorOptions.thresholdDb);
    this.port.onmessage = ({ data }) => {
      if (!data) {
        this.stopped = true;
        this.port.close();
        return;
      }
      this.enabled = data.enabled;
      this.gate.setThreshold(data.thresholdDb);
      this.port.postMessage(false);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.stopped) return false;
    if (this.enabled) {
      const before = this.gate.active;
      this.gate.process(inputs[0]?.[0], outputs[0][0]);
      if (before !== this.gate.active) this.port.postMessage(this.gate.active);
    }
    return true;
  }
}

registerProcessor("dadis-voice-gate", VoiceGateProcessor);
