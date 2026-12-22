import { workerBundle } from "./bundle.mjs";
// Development-only WebRTC relay for testing the Worker without an SFU account.
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";
import { createRequire } from "node:module";
import { testAudio } from "../../../tests/voice/cloudflare.mjs";
const { chromium } = createRequire(
  new URL("../../../tests/voice/package.json", import.meta.url),
)("playwright-core");

async function relay({ id, operation, data }) {
  window.peers ??= new Map();
  if (id === "new") {
    const sessionId = "test-" + window.peers.size;
    window.peers.set(sessionId, new RTCPeerConnection());
    return { sessionId };
  }
  const pc = window.peers.get(id);
  if (operation === "tracks/close") {
    pc.close();
    return {};
  }
  if (operation === "renegotiate") {
    await pc.setRemoteDescription(data.sessionDescription);
    return {};
  }
  const track = data.tracks[0];
  if (track.location === "local") {
    await pc.setRemoteDescription(data.sessionDescription);
    await pc.setLocalDescription(await pc.createAnswer());
  } else {
    const sender = window.peers.get(track.sessionId);
    // Chromium needs an active audio sink to decode the incoming track.
    const input = new MediaStream([sender.getReceivers()[0].track]);
    const player = new Audio();
    player.srcObject = input;
    player.muted = true;
    sender.player = player;
    await player.play();
    const context = new AudioContext();
    sender.context = context;
    await context.resume();
    const output = context.createMediaStreamDestination();
    context.createMediaStreamSource(input).connect(output);
    pc.addTransceiver(output.stream.getAudioTracks()[0], {
      direction: "sendonly",
    });
    await pc.setLocalDescription(await pc.createOffer());
  }
  while (pc.iceGatheringState !== "complete")
    await new Promise((resolve) => setTimeout(resolve, 20));
  return {
    sessionDescription: pc.localDescription.toJSON(),
    tracks: [{ mid: pc.getTransceivers().at(-1).mid }],
  };
}

const key = "a".repeat(64);
const lobbyCode = "local-lobby-".repeat(2);
const browser = await chromium.launch({
  channel: process.env.DADIS_BROWSER || "chrome",
  args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    ...workerBundle,
    ratelimits: {
      JOIN_LIMIT: { namespace_id: "50125", simple: { limit: 30, period: 60 } },
    },
    bindings: {
      DADIS_INVITE_KEY: key,
      DADIS_LOBBY_KEY: lobbyCode,
      REALTIME_SFU_APP_ID: "test",
      REALTIME_SFU_APP_SECRET: "test",
    },
    async outboundService(request) {
      const [id, ...path] = request.url.split("/sessions/")[1].split("/");
      const body = await request.text();
      return Response.json(
        await page.evaluate(relay, {
          id,
          operation: path.join("/"),
          data: body && JSON.parse(body),
        }),
      );
    },
  }),
);
try {
  if (process.argv.includes("--client")) {
    const { testDadisClient } =
      await import("../../../tests/voice/cloudflare-client.mjs");
    await testDadisClient(browser, await mf.ready, lobbyCode);
  } else {
    await testAudio(browser, await mf.ready, key);
  }
  console.log(
    "OK. Two-way synthetic audio through local Worker and test WebRTC relay.",
  );
} finally {
  await mf.dispose();
  await browser.close();
}
