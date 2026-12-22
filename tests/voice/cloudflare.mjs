// Test a deployed Worker using two isolated Chromium pages and generated tones.
import { chromium } from "playwright-core";
import { readConfig } from "../../server/cloudflare/tools/config.mjs";
import { target, testRoom } from "../../server/cloudflare/tools/smoke.mjs";

async function participant({ url, token, frequency, local }) {
  const ws = new WebSocket(url, ["dadis.v1", token]);
  const options = {
    iceServers: local ? [] : [{ urls: "stun:stun.cloudflare.com:3478" }],
  };
  const tx = new RTCPeerConnection(options);
  const rx = new RTCPeerConnection(options);
  const context = new AudioContext();
  const stream = context.createMediaStreamDestination();
  const tone = context.createOscillator();
  tone.frequency.value = frequency;
  tone.connect(stream);
  tone.start();
  const send = (message) => ws.send(JSON.stringify(message));
  const deadline = AbortSignal.timeout(45000);

  async function waitFor(test, stage = "connection") {
    while (!(await test())) {
      if (deadline.aborted)
        throw new Error(
          "Timeout at " +
            stage +
            " (tx=" +
            tx.connectionState +
            ", rx=" +
            rx.connectionState +
            ")",
        );
      if (
        ws.readyState > 1 ||
        [tx, rx].some((pc) => pc.connectionState === "failed")
      ) {
        throw new Error("Connection failed");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function localSDP(pc, description) {
    await pc.setLocalDescription(description);
    await waitFor(() => pc.iceGatheringState === "complete");
    return pc.localDescription.sdp;
  }

  let id,
    members = [];
  const inbox = [];
  ws.onmessage = ({ data }) => {
    const event = JSON.parse(data);
    if (event.type === "members") members = event.members;
    else inbox.push(event);
  };
  async function next(type) {
    await waitFor(() => inbox.length, type);
    const message = inbox.shift();
    if (message.type !== type)
      throw new Error(
        "Expected " + type + ", received " + (message.code || message.type),
      );
    return message;
  }

  try {
    await context.resume();
    id = (await next("welcome")).id;
    const transceiver = tx.addTransceiver(stream.stream.getAudioTracks()[0], {
      direction: "sendonly",
    });
    const offer = await localSDP(tx, await tx.createOffer());
    send({ type: "publish", mid: transceiver.mid, sdp: offer });
    await tx.setRemoteDescription({
      type: "answer",
      sdp: (await next("published")).sdp,
    });
    await waitFor(() => tx.connectionState === "connected");
    send({ type: "ready" });
    send({ type: "mute", muted: false });
    await waitFor(
      () => members.some((m) => m.id !== id && m.ready && !m.muted),
      "other participant",
    );
    const other = members.find((m) => m.id !== id);
    send({ type: "subscribe", id: other.id });
    const remote = await next("offer");
    const player = new Audio();
    rx.ontrack = (event) => {
      if (event.transceiver.mid === remote.mid)
        player.srcObject = new MediaStream([event.track]);
    };
    await rx.setRemoteDescription({ type: "offer", sdp: remote.sdp });
    send({ type: "answer", sdp: await localSDP(rx, await rx.createAnswer()) });
    await next("subscribed");
    await waitFor(() => player.srcObject && rx.connectionState === "connected");
    await player.play();
    await waitFor(
      async () =>
        [...(await rx.getStats()).values()].some(
          (report) =>
            report.type === "inbound-rtp" &&
            report.kind === "audio" &&
            report.packetsReceived >= 20 &&
            report.totalAudioEnergy > 0,
        ),
      "audio packets",
    );
    // Keep transmitting until the other page has also verified reception.
    return id;
  } catch (error) {
    ws.close();
    tx.close();
    rx.close();
    await context.close();
    throw error;
  }
}

export async function testAudio(browser, base, key) {
  const { room, token } = testRoom(key);
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    const ids = await Promise.race([
      new Promise((_, reject) => {
        AbortSignal.timeout(55000).addEventListener(
          "abort",
          () => reject(new Error("Audio test timed out")),
          { once: true },
        );
      }),
      Promise.all(
        pages.map((page, i) => {
          const url = new URL("/v1/voice", base);
          const local = url.protocol === "http:";
          url.protocol = local ? "ws:" : "wss:";
          url.search = new URLSearchParams({ room, name: "test-" + i });
          return page.evaluate(participant, {
            url: url.href,
            token,
            frequency: 440 + i * 220,
            local,
          });
        }),
      ),
    ]);
    if (ids[0] === ids[1]) throw new Error("Duplicate participant");
  } finally {
    await Promise.all(pages.map((page) => page.close()));
  }
}

if (import.meta.main) {
  const url = target(process.argv[2]);
  const key = readConfig().DADIS_INVITE_KEY;
  const browser = await chromium.launch({
    channel: process.env.DADIS_BROWSER || "chrome",
    args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    await testAudio(browser, url, key);
    console.log("OK. Два клиента получили звук через Cloudflare SFU.");
  } finally {
    await browser.close();
  }
}
