import assert from "node:assert/strict";
import { test } from "node:test";
import { Miniflare, Response } from "miniflare";
import { invite } from "../tools/invite.mjs";
import { smoke } from "../tools/smoke.mjs";
import { audioSdp, workerOptions } from "./local-worker.mjs";

const key = "a".repeat(64);
const expires = Math.floor(Date.now() / 1000) + 3600;
const pass = invite("friends", key, expires);

function server(
  t,
  {
    fail = false,
    configured = true,
    limit = 30,
    delaySubscription,
    goneTrack = () => undefined,
  } = {},
) {
  const calls = [];
  const logs = [];
  let session = 0;
  const mf = new Miniflare(
    workerOptions({
      limit,
      handleStructuredLogs: ({ message }) => logs.push(message),
      bindings: {
        DADIS_INVITE_KEY: configured ? key : "",
        REALTIME_SFU_APP_SECRET: "private-secret",
      },
      async outboundService(request) {
        const body = await request.text();
        const path = request.url.split("/sessions/")[1];
        const data = body && JSON.parse(body);
        calls.push({
          path,
          data,
          method: request.method,
          auth: request.headers.get("Authorization"),
        });
        if (path === "new")
          return Response.json({ sessionId: "private-" + ++session });
        if (path.endsWith("tracks/new")) {
          if (fail)
            return Response.json({
              tracks: [{ errorCode: "internal_reason" }],
            });
          const remote = data.tracks[0].location === "remote";
          if (remote && delaySubscription) await delaySubscription;
          const gone = remote && goneTrack(data.tracks[0].sessionId);
          if (gone) return gone;
          // Each receiving session adds one media section per subscription.
          const count = calls.filter((call) => call.path === path).length;
          const mid = remote ? String(count - 1) : data.tracks[0].mid;
          const sections = Array.from({ length: count }, (_, i) =>
            audioSdp.slice("v=0\r\n".length).replace("mid:0", "mid:" + i),
          );
          return Response.json({
            tracks: [{ mid }],
            sessionDescription: {
              type: remote ? "offer" : "answer",
              sdp: "v=0\r\n" + sections.join(""),
            },
          });
        }
        return Response.json({});
      },
    }),
  );
  t.after(() => mf.dispose());
  function connect(room = "friends", token = pass, name = "Player") {
    const query = new URLSearchParams({ room, name });
    return mf.dispatchFetch("https://dadis.test/v1/voice?" + query, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": "dadis.v1, " + token,
      },
    });
  }
  return { mf, connect, calls, logs };
}

async function client(response) {
  assert.equal(response.status, 101);
  assert.equal(response.headers.get("Sec-WebSocket-Protocol"), "dadis.v1");
  const ws = response.webSocket;
  const messages = [];
  ws.addEventListener("message", (event) => messages.push(event.data));
  ws.accept();
  async function next(type) {
    for (let i = 0; i < 200; i++) {
      if (messages.length) {
        const raw = messages.shift();
        assert.doesNotMatch(raw, /private-|internal_reason/);
        const value = JSON.parse(raw);
        assert.equal(value.type, type);
        return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("Missing " + type);
  }
  const { id } = await next("welcome");
  const initial = await next("members");
  return {
    id,
    next,
    initial,
    ws,
    send: (data) => ws.send(JSON.stringify(data)),
  };
}

test("unconfigured Worker fails closed", async (t) => {
  const { connect, mf } = server(t, { configured: false });
  assert.equal((await connect()).status, 503);
  assert.equal(
    (await mf.dispatchFetch("https://dadis.test/health")).status,
    503,
  );
});

test("requests that cannot open a WebSocket are refused first", async (t) => {
  const { mf } = server(t);
  async function request(path, options) {
    const url = "https://dadis.test" + path;
    const response = await mf.dispatchFetch(url, options);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return [response.status, (await response.json()).status];
  }
  assert.deepEqual(await request("/health", { method: "POST" }), [
    405,
    "method_not_allowed",
  ]);
  assert.deepEqual(await request("/v1/unknown"), [404, "not_found"]);
  assert.deepEqual(await request("/v1/voice"), [426, "websocket_required"]);
});

test("health, validation, expiry, scope and rate limiting", async (t) => {
  const { mf, connect, calls } = server(t, { limit: 3 });
  const result = await mf.dispatchFetch("https://dadis.test/health");
  assert.deepEqual(await result.json(), { status: "ok", protocol: "dadis.v1" });
  assert.equal((await connect("friends", pass, "😄".repeat(33))).status, 400);
  assert.equal((await connect("wrong")).status, 403);
  assert.equal(
    (await connect("friends", invite("friends", key, expires - 7200))).status,
    403,
  );
  assert.equal((await connect("friends", "invalid")).status, 403);
  assert.equal((await connect()).status, 429);
  assert.equal(calls.length, 0);
});

test("room-scoped publication, subscription, negotiation and cleanup", async (t) => {
  const { connect, calls } = server(t);
  const a = await client(await connect());
  const b = await client(await connect());
  const c = await client(
    await connect("другая", invite("другая", key, expires)),
  );
  assert.equal(c.initial.members.length, 1);
  assert.equal((await a.next("members")).members.length, 2);
  assert.notEqual(a.id, b.id);
  a.send({
    type: "publish",
    mid: "0",
    sdp: audioSdp.replace("audio", "video"),
  });
  assert.equal((await a.next("error")).code, "invalid_message");
  assert.equal(calls.length, 0);
  a.send({ type: "publish", mid: "0", sdp: audioSdp });
  await a.next("published");
  b.send({ type: "subscribe", id: a.id });
  assert.equal((await b.next("error")).code, "unavailable");
  a.send({ type: "ready" });
  await a.next("members");
  await b.next("members");
  a.send({ type: "mute", muted: false });
  await a.next("members");
  const roster = (await b.next("members")).members;
  assert.deepEqual(
    roster.find((m) => m.id === a.id),
    { id: a.id, name: "Player", muted: false, ready: true },
  );
  c.send({ type: "subscribe", id: a.id });
  assert.equal((await c.next("error")).code, "unavailable");
  b.send({ type: "subscribe", id: a.id, sessionId: "forged" });
  assert.equal((await b.next("offer")).mid, "0");
  b.send({ type: "subscribe", id: a.id });
  assert.equal((await b.next("error")).code, "answer_required");
  b.send({ type: "answer", sdp: audioSdp });
  await b.next("subscribed");
  assert.deepEqual(
    calls.map((c) => c.method + " " + c.path),
    [
      "POST new",
      "POST private-1/tracks/new",
      "POST new",
      "POST private-2/tracks/new",
      "PUT private-2/renegotiate",
    ],
  );
  assert.equal(calls[3].data.tracks[0].sessionId, "private-1");
  assert.ok(calls.every((c) => c.auth === "Bearer private-secret"));
  a.ws.close(1000);
  assert.equal((await b.next("members")).members.length, 1);
  b.ws.close(1000);
  c.ws.close(1000);
  for (let i = 0; i < 100 && calls.length < 7; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    calls
      .slice(5)
      .map((c) => c.path)
      .sort(),
    ["private-1/tracks/close", "private-2/tracks/close"],
  );
});

test("per-track SFU errors are private and abort the negotiation", async (t) => {
  const { connect } = server(t, { fail: true });
  const a = await client(await connect());
  a.send({ type: "publish", mid: "0", sdp: audioSdp });
  assert.equal((await a.next("error")).code, "media_error");
});

test("post-deploy smoke check works over two real WebSockets", async (t) => {
  const { mf, calls } = server(t);
  await smoke(await mf.ready, key);
  assert.equal(calls.length, 0);
});

async function publisher(connect) {
  const guest = await client(await connect());
  guest.send({ type: "publish", mid: "0", sdp: audioSdp });
  await guest.next("published");
  guest.send({ type: "ready" });
  await guest.next("members");
  return guest;
}

async function waitForCall(calls, path) {
  for (let i = 0; i < 200; i++) {
    const call = calls.find((entry) => entry.path === path);
    if (call) return call;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("Missing SFU call " + path);
}

test("two publishers share a listener's receiving session with distinct mids", async (t) => {
  const { connect, calls } = server(t);
  const a = await publisher(connect);
  const b = await publisher(connect);
  const listener = await client(await connect());
  assert.equal(listener.initial.members.length, 3);

  for (const [mid, source] of [
    [0, a],
    [1, b],
  ]) {
    listener.send({ type: "subscribe", id: source.id });
    const offer = await listener.next("offer");
    assert.equal(offer.id, source.id);
    assert.equal(offer.mid, String(mid));
    listener.send({ type: "answer", sdp: offer.sdp });
    await listener.next("subscribed");
    listener.send({ type: "answer", sdp: offer.sdp });
    assert.equal((await listener.next("error")).code, "unexpected_answer");
    listener.send({ type: "subscribe", id: source.id });
    assert.equal((await listener.next("error")).code, "already_subscribed");
  }

  assert.equal(calls.filter((call) => call.path === "new").length, 3);
  assert.deepEqual(
    calls
      .filter((call) => call.path === "private-3/tracks/new")
      .map((call) => call.data.tracks[0].sessionId),
    ["private-1", "private-2"],
  );
  assert.equal(
    calls.filter((call) => call.path === "private-3/renegotiate").length,
    2,
  );
  listener.ws.close(1000);
  const closed = await waitForCall(calls, "private-3/tracks/close");
  assert.equal(closed.data.force, true);
  assert.deepEqual(closed.data.tracks.map((track) => track.mid).sort(), [
    "0",
    "1",
  ]);
  a.ws.close(1000);
  b.ws.close(1000);
});

test("publisher departure while subscribing invalidates the late SFU offer", async (t) => {
  const pending = Promise.withResolvers();
  const { connect, calls } = server(t, { delaySubscription: pending.promise });
  const source = await publisher(connect);
  const listener = await client(await connect());
  listener.send({ type: "subscribe", id: source.id });
  try {
    await waitForCall(calls, "private-2/tracks/new");
    source.ws.close(1000);
    const roster = await listener.next("members");
    assert.deepEqual(
      roster.members.map((member) => member.id),
      [listener.id],
    );
  } finally {
    pending.resolve();
  }
  // An offer for a departed member would leave the receiver mid-negotiation.
  assert.equal((await listener.next("error")).code, "media_error");
});

test("a participant whose audio is gone does not end the call of others", async (t) => {
  const failures = [
    () => Response.json({ tracks: [{ errorCode: "not_found_track_error" }] }),
    () => Response.json({ errorCode: "session_error" }, { status: 410 }),
  ];
  for (const failure of failures) {
    const { connect } = server(t, {
      goneTrack: (session) => session === "private-1" && failure(),
    });
    const ghost = await publisher(connect);
    const friend = await publisher(connect);
    const listener = await client(await connect());
    listener.send({ type: "subscribe", id: ghost.id });
    assert.equal((await listener.next("error")).code, "unavailable");
    listener.send({ type: "subscribe", id: friend.id });
    assert.equal((await listener.next("offer")).id, friend.id);
    listener.send({ type: "answer", sdp: audioSdp });
    await listener.next("subscribed");
    // The receiving session must survive a later failure as well.
    listener.send({ type: "subscribe", id: ghost.id });
    assert.equal((await listener.next("error")).code, "unavailable");
    assert.equal(listener.ws.readyState, WebSocket.OPEN);
  }
});

test("a lost SFU reply forces fresh connections only for a session in use", async (t) => {
  const { connect } = server(t, {
    goneTrack: (session) =>
      session === "private-1" && new Response("broken", { status: 200 }),
  });
  const lost = await publisher(connect);
  const friend = await publisher(connect);
  const listener = await client(await connect());
  // The first receiving session is discarded, so another attempt starts clean.
  listener.send({ type: "subscribe", id: lost.id });
  assert.equal((await listener.next("error")).code, "unavailable");
  listener.send({ type: "subscribe", id: friend.id });
  await listener.next("offer");
  listener.send({ type: "answer", sdp: audioSdp });
  await listener.next("subscribed");
  listener.send({ type: "subscribe", id: lost.id });
  assert.equal((await listener.next("error")).code, "media_error");
});

test("diagnostics report the cause of a failure without private data", async (t) => {
  const { connect, logs } = server(t, { fail: true });
  assert.equal((await connect("friends", "invalid")).status, 403);
  const a = await client(await connect());
  a.send({ type: "publish", mid: "0", sdp: audioSdp });
  assert.equal((await a.next("error")).code, "media_error");
  for (let i = 0; i < 100 && !logs.some((log) => log.includes("left")); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  const text = logs.join("\n");
  for (const expected of [
    "invalid_invite",
    "joined",
    "sfu_failed",
    "internal_reason",
    a.id,
    "media_error",
  ])
    assert.ok(text.includes(expected), `Missing ${expected} in:\n${text}`);
  assert.doesNotMatch(text, /private-|m=audio|Player|friends|aaaaaaaa/);
  assert.equal(text.includes(pass), false);
});
