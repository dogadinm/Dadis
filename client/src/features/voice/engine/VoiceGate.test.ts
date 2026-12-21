import { describe, expect, it } from "vitest";
import { VoiceGate } from "./VoiceGate";

describe.each([44100, 48000])("VoiceGate at %i Hz", (rate) => {
  function run(gate: VoiceGate, ms: number, db: number) {
    const input = new Float32Array(Math.round((rate * ms) / 1000)).fill(10 ** (db / 20));
    const output = new Float32Array(input.length);
    for (let i = 0; i < input.length; i += 128) {
      gate.process(input.subarray(i, i + 128), output.subarray(i, i + 128));
    }
    return output;
  }

  it("rejects a brief impulse and sustained background noise", () => {
    const gate = new VoiceGate(rate, -38);
    // The click straddles a measurement boundary.
    run(gate, 4, -70);
    run(gate, 5, -12);
    expect(run(gate, 500, -45).every((x) => x === 0)).toBe(true);
    expect(gate.active).toBe(false);
  });

  it("keeps the onset, bridges pauses and fades to silence", () => {
    const gate = new VoiceGate(rate, -38);
    const start = run(gate, 60, -20);
    const first = start.findIndex((x) => x > 0);
    expect(first).toBe(Math.round(rate * 0.025));
    expect(start[first]).toBeCloseTo(0.1, 5);
    run(gate, 160, -65);
    expect(gate.active).toBe(true);
    run(gate, 50, -20);
    run(gate, 160, -65);
    expect(gate.active).toBe(true);
    run(gate, 120, -65);
    expect(gate.active).toBe(false);
    expect(run(gate, 100, -65).every((x) => x === 0)).toBe(true);
  });

  it("changes the trigger level without boosting the captured signal", () => {
    const gate = new VoiceGate(rate, -38);
    expect(run(gate, 120, -45).every((x) => x === 0)).toBe(true);
    gate.setThreshold(-50);
    expect(run(gate, 120, -45).at(-1)).toBeCloseTo(10 ** (-45 / 20), 6);
    gate.setThreshold(-20);
    expect(run(gate, 120, -45).every((x) => x === 0)).toBe(true);
  });

  it("discards buffered samples on manual mute and clears missing input", () => {
    const gate = new VoiceGate(rate, -38);
    run(gate, 50, -20);
    gate.reset();
    expect(run(gate, 50, -80).every((x) => x === 0)).toBe(true);
    run(gate, 50, -20);
    const output = new Float32Array(rate / 2);
    gate.process(undefined, output);
    expect(gate.active).toBe(false);
    expect(output.at(-1)).toBe(0);
  });
});
