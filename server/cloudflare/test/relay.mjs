// Development-only WebRTC relay for testing the Worker without an SFU account.
import { Miniflare, Response } from "miniflare";
import { testAudio } from "../../../tests/voice/cloudflare-audio.mjs";
import { testDadisClient } from "../../../tests/voice/cloudflare-client.mjs";
import { launchBrowser } from "../../../tests/voice/support/browser.mjs";
import { workerOptions } from "./local-worker.mjs";

// Runs in a browser page and answers like the SFU API.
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
const browser = await launchBrowser();
const page = await browser.newPage();
const mf = new Miniflare(
  workerOptions({
    bindings: { DADIS_INVITE_KEY: key, DADIS_LOBBY_KEY: lobbyCode },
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
