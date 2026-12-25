import type { CallSound } from "../../features/voice/CallSounds";

// Two short notes: up when a person comes, down when a person goes. One note for the microphone,
// higher when it is on.
const notes: Record<CallSound, readonly number[]> = {
  joined: [523.25, 783.99],
  left: [783.99, 523.25],
  muted: [329.63],
  unmuted: [659.26],
};
const spacing = 0.12;
const length = 0.25;
const loudness = 0.08;

// TypeScript does not know yet that Web Audio can play on a selected device.
type RoutedContext = AudioContext & { setSinkId(id: string): Promise<void> };

// The sound is only a hint, so a failure must never disturb the call.
export async function playCallSound(sound: CallSound, outputId: string) {
  let context: RoutedContext | undefined;
  try {
    context = new AudioContext() as RoutedContext;
    // Without the selected device the default one is better than silence.
    if (outputId) await context.setSinkId(outputId).catch(() => {});
    await play(context, notes[sound]);
  } catch {
    // This computer cannot play it now.
  } finally {
    await context?.close().catch(() => {});
  }
}

function play(context: AudioContext, frequencies: readonly number[]) {
  const begin = context.currentTime + 0.02;
  const played = frequencies.map((frequency, index) => {
    const start = begin + index * spacing;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.frequency.value = frequency;
    // Fade in and out, otherwise every note clicks.
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loudness, start + 0.015);
    gain.gain.linearRampToValueAtTime(0, start + length);
    tone.connect(gain).connect(context.destination);
    tone.start(start);
    tone.stop(start + length);
    return new Promise<void>((resolve) => {
      tone.onended = () => resolve();
    });
  });
  return Promise.all(played);
}
