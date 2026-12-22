import { normalizeThresholdDb } from "../../../../shared/activation";
import { VoiceError } from "../../../../voice";
import { VoiceProcessor } from "../activation/VoiceProcessor";

interface Capture {
  inputId: string;
  raw: MediaStreamTrack;
  processor?: VoiceProcessor;
  context?: AudioContext;
}

async function requestInput(inputId: string): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(inputId && { deviceId: { exact: inputId } }),
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
  const [raw] = stream.getAudioTracks();
  if (!raw) {
    stream.getTracks().forEach((track) => track.stop());
    throw new VoiceError("microphone");
  }
  // Keep the new track silent until the sender accepts this exact capture.
  raw.enabled = false;
  return { inputId, raw };
}

function setEnabled(capture: Capture, enabled: boolean) {
  capture.raw.enabled = enabled;
  capture.processor?.setEnabled(enabled);
}

function release(capture?: Capture) {
  if (!capture) return;
  capture.raw.onended = null;
  capture.raw.enabled = false;
  capture.raw.stop();
  void capture.processor?.destroy();
  void capture.context?.close().catch(() => {});
}

export class RtcMicrophone {
  private readonly replace: (track: MediaStreamTrack | null) => Promise<void>;
  private readonly onChange: () => void;
  private readonly onError: (error: VoiceError) => void;
  private inputId = "";
  private threshold: number | null = null;
  private current?: Capture;
  private pending?: Capture;
  private revision = 0;
  private tail = Promise.resolve();
  private requested = false;
  private closed = false;

  constructor(
    replace: (track: MediaStreamTrack | null) => Promise<void>,
    onChange: () => void,
    onError: (error: VoiceError) => void,
  ) {
    this.replace = replace;
    this.onChange = onChange;
    this.onError = onError;
  }

  get track() {
    const capture = this.current;
    return capture?.processor ? capture.processor.processedTrack : capture?.raw;
  }

  get enabled() {
    return this.track?.enabled === true;
  }

  get voiceActive() {
    if (this.threshold === null) return undefined;
    return this.enabled && this.current?.processor?.active === true;
  }

  async setInput(id: string) {
    if (this.closed || id === this.inputId) return;
    const previous = this.inputId;
    this.inputId = id;
    if (!this.requested) {
      this.dropCurrent();
      return;
    }
    try {
      await this.start();
    } catch (reason) {
      this.inputId = previous;
      throw new VoiceError("devices", reason);
    }
  }

  async setVoiceActivation(db: number | null) {
    if (this.closed) return;
    const previous = this.threshold;
    this.threshold = db === null ? null : normalizeThresholdDb(db);
    if (this.threshold !== null && previous !== null) {
      this.current?.processor?.setThreshold(this.threshold);
      this.pending?.processor?.setThreshold(this.threshold);
      return;
    }
    if (previous === this.threshold) return;
    // Silence any raw sender before starting a gate. Leaving gated mode
    // requires an explicit unmute before raw capture can start again.
    const restart = this.requested && this.threshold !== null;
    this.cancel();
    this.dropCurrent();
    this.onChange();
    if (!restart) return;
    try {
      await this.setMicEnabled(true);
    } catch (reason) {
      // The settings dialog keeps the previous mode when applying a change fails.
      this.threshold = previous;
      this.onChange();
      throw reason;
    }
  }

  async setTalkHeld(held: boolean) {
    if (this.threshold === null) await this.setMicEnabled(held);
  }

  async setMicEnabled(on: boolean) {
    if (this.closed) return;
    if (!on) {
      this.cancel();
      if (this.current) setEnabled(this.current, false);
      this.onChange();
      return;
    }
    this.requested = true;
    await this.start();
  }

  close() {
    this.closed = true;
    this.cancel();
    this.dropCurrent();
  }

  private cancel() {
    this.requested = false;
    this.revision++;
    release(this.pending);
    this.pending = undefined;
  }

  private dropCurrent() {
    const old = this.current;
    this.current = undefined;
    release(old);
  }

  private start() {
    // Sender replacements are ordered, but a release bypasses the queue.
    const revision = ++this.revision;
    const operation = this.tail.then(() => this.enable(revision));
    this.tail = operation.catch(() => {});
    return operation;
  }

  private async enable(revision: number) {
    if (this.revision !== revision) return;
    if (this.current?.inputId === this.inputId) {
      setEnabled(this.current, true);
      this.onChange();
      return;
    }
    try {
      const capture = await requestInput(this.inputId);
      this.pending = capture;
      if (this.revision !== revision) return;
      if (this.threshold !== null) await this.attachGate(capture, this.threshold);
      if (this.revision !== revision) return;
      const { raw, processor } = capture;
      const outgoing = processor ? processor.processedTrack : raw;
      if (!outgoing || outgoing.readyState !== "live") throw new VoiceError("microphone");
      await this.replace(outgoing);
      this.dropCurrent();
      if (this.revision !== revision) return;
      if (processor?.failed) throw new VoiceError("activation");
      if (raw.readyState !== "live") throw new VoiceError("microphone");
      this.current = capture;
      this.pending = undefined;
      this.requested = true;
      raw.onended = () => this.fail(capture, "microphone");
      setEnabled(capture, true);
      this.onChange();
    } catch (cause) {
      if (this.revision !== revision) return;
      this.requested = this.enabled;
      this.onChange();
      throw cause instanceof VoiceError ? cause : new VoiceError("microphone", cause);
    } finally {
      release(this.pending);
      this.pending = undefined;
    }
  }

  private async attachGate(capture: Capture, db: number) {
    try {
      const context = new AudioContext();
      capture.context = context;
      const processor = new VoiceProcessor(
        db,
        () => {
          if (this.current === capture) this.onChange();
        },
        () => this.fail(capture, "activation"),
      );
      capture.processor = processor;
      await Promise.all([
        processor.init({ audioContext: context, track: capture.raw }),
        context.state === "suspended" && context.resume(),
      ]);
      if (processor.processedTrack?.readyState !== "live" || processor.failed)
        throw new Error("Missing processed audio");
    } catch (cause) {
      throw new VoiceError("activation", cause);
    }
  }

  private fail(capture: Capture, kind: "activation" | "microphone") {
    if (capture !== this.current) return;
    this.requested = false;
    this.dropCurrent();
    this.onChange();
    this.onError(new VoiceError(kind));
  }
}
