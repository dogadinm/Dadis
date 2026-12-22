import type { AudioDevices, DeviceList } from "../../features/settings/AudioDevices";

function measure(stream: MediaStream, context: AudioContext, onLevel: (level: number) => void) {
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  // Only the analyser receives mic samples. Never route the microphone to a speaker.
  context.createMediaStreamSource(stream).connect(analyser);
  return setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    onLevel(Math.min(1, Math.sqrt(sum / samples.length)));
  }, 50);
}

function chime(context: AudioContext, destination: AudioNode) {
  const tone = context.createOscillator();
  const gain = context.createGain();
  const start = context.currentTime;
  tone.frequency.value = 440;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(0.06, start + 0.02);
  gain.gain.linearRampToValueAtTime(0, start + 0.38);
  tone.connect(gain).connect(destination);
  return new Promise<void>((resolve) => {
    tone.onended = () => resolve();
    tone.start(start);
    tone.stop(start + 0.4);
  });
}

export class BrowserAudioDevices implements AudioDevices {
  readonly supportsOutput = typeof globalThis.HTMLMediaElement?.prototype.setSinkId === "function";

  async list(): Promise<DeviceList> {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const result: DeviceList = { inputs: [], outputs: [] };
    for (const { kind, deviceId: id, label } of devices) {
      if (!id || id === "default") continue;
      if (kind === "audioinput") result.inputs.push({ id, label });
      if (kind === "audiooutput") result.outputs.push({ id, label });
    }
    return result;
  }

  watch(onChange: () => void) {
    const devices = navigator.mediaDevices;
    devices?.addEventListener("devicechange", onChange);
    return () => devices?.removeEventListener("devicechange", onChange);
  }

  async monitor(
    inputId: string,
    signal: AbortSignal,
    onLevel: (level: number) => void,
    onEnded?: () => void,
  ) {
    signal.throwIfAborted();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: inputId ? { deviceId: { exact: inputId } } : true,
      video: false,
    });
    let context: AudioContext | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    function stop() {
      if (stopped) return;
      stopped = true;
      signal.removeEventListener("abort", stop);
      clearInterval(timer);
      for (const track of stream.getTracks()) {
        track.removeEventListener("ended", ended);
        track.stop();
      }
      void context?.close();
    }
    function ended() {
      stop();
      onLevel(0);
      onEnded?.();
    }
    try {
      // A permissions prompt can outlive the settings dialog.
      signal.throwIfAborted();
      signal.addEventListener("abort", stop, { once: true });
      const [track] = stream.getAudioTracks();
      if (!track || track.readyState === "ended")
        throw new DOMException("Input unavailable", "NotFoundError");
      track.addEventListener("ended", ended, { once: true });
      context = new AudioContext();
      await context.resume();
      signal.throwIfAborted();
      if (!stopped) timer = measure(stream, context, onLevel);
    } catch (error) {
      stop();
      throw error;
    }
  }

  async playTest(outputId: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const context = new AudioContext();
    let player: HTMLAudioElement | undefined;
    let stream: MediaStream | undefined;
    async function play() {
      await context.resume();
      signal.throwIfAborted();
      if (!outputId) return chime(context, context.destination);

      // Match the HTMLMediaElement output path used by remote audio in a call.
      player = new Audio();
      await player.setSinkId(outputId);
      signal.throwIfAborted();
      const destination = context.createMediaStreamDestination();
      stream = destination.stream;
      player.srcObject = stream;
      await player.play();
      signal.throwIfAborted();
      return chime(context, destination);
    }
    let cancel!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    });
    try {
      await Promise.race([play(), aborted]);
    } finally {
      signal.removeEventListener("abort", cancel);
      if (player) {
        player.pause();
        player.srcObject = null;
      }
      stream?.getTracks().forEach((track) => track.stop());
      await context.close();
    }
  }
}
