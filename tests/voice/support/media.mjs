// What both call tests check on a page: the actual sound, its volume and the microphone state.
import assert from "node:assert/strict";

export const remote = "#participants li:has(.participant-button)";

export async function volume(page, expected) {
  await page.waitForFunction((level) => {
    const audio = [...document.querySelectorAll("audio")];
    return audio.length === 1 && !audio[0].paused && audio[0].volume === level;
  }, expected);
}

// What really goes to the speakers through Web Audio, compared with the received track.
export async function amplification(page) {
  return page.evaluate(async () => {
    const context = window.outputs.at(-1).context;
    const track = context.createMediaStreamSource(
      document.querySelector("audio").srcObject,
    );
    const levels = [track, window.outputs.at(-1).node].map((node) => {
      const analyser = context.createAnalyser();
      analyser.fftSize = 8192;
      node.connect(analyser);
      return () => {
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);
        return Math.hypot(...samples);
      };
    });
    let input = 0;
    let output = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      input += levels[0]();
      output += levels[1]();
    }
    track.disconnect();
    return output / input;
  });
}

// Measure samples decoded from the other browser's WebRTC track, not just DOM state.
export async function sound(page, audible = true) {
  await page.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 2,
  );
  await volume(page, 1);
  const matched = await page.evaluate(async (expectSound) => {
    const context = new AudioContext();
    try {
      await context.resume();
      const audio = document.querySelector("audio");
      const source = context.createMediaStreamSource(audio.srcObject);
      const analyser = context.createAnalyser();
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let quietFrames = 0;
      for (let i = 0; i < 160; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        analyser.getFloatTimeDomainData(samples);
        const signal = samples.some((sample) => Math.abs(sample) >= 0.001);
        if (expectSound && signal) return true;
        // Wait for buffered Opus packets to drain, then require sustained silence.
        quietFrames = signal ? 0 : quietFrames + 1;
        if (!expectSound && quietFrames >= 8) return true;
      }
      return false;
    } finally {
      await context.close();
    }
  }, audible);
  assert.ok(
    matched,
    audible
      ? "No audio samples on the remote track"
      : "Remote track did not go quiet",
  );
}

export async function leave(page) {
  await page.click("#leave-btn");
  await page.waitForSelector("#join-form:not([hidden])");
  await page.waitForFunction(() => !document.querySelector("audio"));
}

export async function waitForRemoteMic(page, enabled) {
  const label = enabled ? "Микрофон включён" : "Микрофон выключен";
  await page.locator(`${remote} [aria-label="${label}"]`).waitFor({
    state: enabled ? "attached" : "visible",
  });
}
