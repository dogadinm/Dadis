import { afterEach, expect, it, vi } from "vitest";
import { VolumeBoost } from "./VolumeBoost";

class Node {
  gain = { setTargetAtTime: vi.fn() };
  connect = vi.fn((next: Node) => next);
  disconnect = vi.fn();
}

function setup() {
  const contexts: FakeContext[] = [];
  const gains: Node[] = [];
  class FakeContext {
    state = "suspended";
    currentTime = 0;
    destination = new Node();
    onstatechange: (() => void) | null = null;
    setSinkId = vi.fn(async (id: string) => {
      if (id === "missing") throw new Error("no device");
    });
    close = vi.fn(async () => {});
    resume = vi.fn(async () => {});
    constructor(readonly options: { sinkId: string }) {
      contexts.push(this);
    }
    createMediaStreamSource = () => new Node();
    createGain = () => {
      const gain = new Node();
      gains.push(gain);
      return gain;
    };
    become(state: string) {
      this.state = state;
      this.onstatechange?.();
    }
  }
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("DynamicsCompressorNode", Node);
  vi.stubGlobal("GainNode", Node);
  const element = {} as HTMLMediaElement;
  const plain = vi.fn();
  let volume = 1;
  const boost = new VolumeBoost(() => boost.apply(element, volume, plain));
  const apply = (value: number) => {
    volume = value;
    boost.apply(element, value, plain);
  };
  return { boost, element, plain, apply, contexts, gains };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("amplifies only above the original volume and never plays a person twice", () => {
  const { apply, plain, contexts, gains } = setup();
  apply(0.4);
  expect(plain).toHaveBeenLastCalledWith(0.4);
  expect(contexts).toHaveLength(0);

  // Until the amplifier runs, the element plays as loud as it can.
  apply(1.5);
  expect(plain).toHaveBeenLastCalledWith(1);
  contexts[0].become("running");
  expect(plain).toHaveBeenLastCalledWith(0);
  apply(2);
  expect(gains).toHaveLength(1);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(2, 0, 0.02);

  contexts[0].become("suspended");
  expect(gains[0].disconnect).toHaveBeenCalled();
  expect(plain).toHaveBeenLastCalledWith(1);
  contexts[0].become("running");
  apply(1);
  expect(gains[1].disconnect).toHaveBeenCalled();
  expect(plain).toHaveBeenLastCalledWith(1);
});

it("follows the selected output and closes the amplifier", async () => {
  const { boost, apply, contexts, gains } = setup();
  await boost.setOutput("headset");
  apply(2);
  expect(contexts[0].options.sinkId).toBe("headset");
  await boost.resume();
  expect(contexts[0].resume).toHaveBeenCalled();
  contexts[0].become("running");
  await expect(boost.setOutput("missing")).rejects.toThrow();
  await boost.setOutput("speakers");
  expect(contexts[0].setSinkId).toHaveBeenLastCalledWith("speakers");

  boost.close();
  expect(gains[0].disconnect).toHaveBeenCalled();
  expect(contexts[0].close).toHaveBeenCalled();
  apply(2);
  expect(contexts[1].options.sinkId).toBe("speakers");
});

it("keeps the original volume without Web Audio", () => {
  const { apply, plain } = setup();
  vi.stubGlobal("AudioContext", undefined);
  apply(2);
  expect(plain).toHaveBeenLastCalledWith(1);
});
