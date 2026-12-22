import assert from "node:assert/strict";
import { on, once } from "node:events";
import { test } from "node:test";
import { Miniflare, Response } from "miniflare";
import { invite } from "../tools/invite.mjs";
import { audioSdp, workerOptions } from "./local-worker.mjs";

const lobbyKey = "local-lobby-key_123";
const invitationKey = "a".repeat(64);
const token = "l1." + lobbyKey;

function server(t, key = lobbyKey, limit = 30) {
  const calls = [];
  const cleanup = Promise.withResolvers();
  function options(secret) {
    return workerOptions({
      limit,
      bindings: {
        DADIS_INVITE_KEY: invitationKey,
        ...(secret && { DADIS_LOBBY_KEY: secret }),
      },
      async outboundService(request) {
        const path = request.url.split("/sessions/")[1];
        calls.push(path);
        if (path === "new") return Response.json({ sessionId: "test-sender" });
        if (path === "test-sender/tracks/new")
          return Response.json({
            tracks: [{ mid: "0" }],
            sessionDescription: { type: "answer", sdp: audioSdp },
          });
        if (path === "test-sender/tracks/close") cleanup.resolve();
        return Response.json({});
      },
    });
  }
  const mf = new Miniflare(options(key));
  let stopped;
  const stop = () => (stopped ??= mf.dispose());
  t.after(stop);

  function upgrade(path, protocol, fields) {
    const url =
      "https://dadis.test/v1/" + path + "?" + new URLSearchParams(fields);
    return mf.dispatchFetch(url, {
      headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": protocol },
    });
  }
  const lobby = (auth = token, name = "Player") =>
    upgrade("lobby", "dadis.lobby.v1, " + auth, { name });
  const voice = (room, auth = token) =>
    upgrade("voice", "dadis.v1, " + auth, { room, name: "Player" });
  return {
    calls,
    cleanedUp: cleanup.promise,
    stop,
    lobby,
    voice,
    rotate: (next) => mf.setOptions(options(next)),
  };
}

// Listen before accepting so the initial snapshot and a fast close cannot be lost.
async function socket(request, protocol) {
  const response = await request;
  assert.equal(response.status, 101);
  assert.equal(response.headers.get("Sec-WebSocket-Protocol"), protocol);
  const ws = response.webSocket;
  const inbox = on(ws, "message", { close: ["close"] });
  const closed = once(ws, "close");
  ws.accept();
  async function next(type) {
    const result = await inbox.next();
    assert.ok(!result.done, "Socket closed while waiting for " + type);
    const raw = result.value[0].data;
    assert.equal(raw.includes(lobbyKey), false);
    if (type === "pong") return assert.equal(raw, "pong");
    const message = JSON.parse(raw);
    assert.equal(message.type, type);
    return message;
  }
  const send = (data) => ws.send(JSON.stringify(data));
  const ping = () => {
    ws.send("ping");
    return next("pong");
  };
  return { ws, next, send, ping, closed };
}

async function enter(request, expected = []) {
  const client = await socket(request, "dadis.lobby.v1");
  const groups = async () => (await client.next("groups")).groups;
  assert.deepEqual(await groups(), expected);
  return { ...client, groups };
}

async function join(request) {
  const client = await socket(request, "dadis.v1");
  const { id } = await client.next("welcome");
  const { members } = await client.next("members");
  return { ...client, id, members };
}

test("lobby access fails closed even when the legacy room API is configured", async (t) => {
  const { lobby, voice, rotate } = server(t, null);
  for (const badKey of [null, "short", "x".repeat(65)]) {
    if (badKey) await rotate(badKey);
    assert.equal((await lobby()).status, 503);
    assert.equal((await voice(crypto.randomUUID())).status, 503);
  }
});

test("the lobby refuses incorrect credentials, invalid names and excessive joins", async (t) => {
  const { lobby, calls } = server(t, lobbyKey, 3);
  const legacy = invite(
    "Friends",
    invitationKey,
    Math.floor(Date.now() / 1000) + 60,
  );
  assert.equal((await lobby(token, " ")).status, 400);
  assert.equal((await lobby(token, "😀".repeat(33))).status, 400);
  assert.equal((await lobby(legacy)).status, 403);
  assert.equal((await lobby("l1." + "x".repeat(lobbyKey.length))).status, 403);
  assert.equal((await lobby("l1.")).status, 403);
  assert.equal((await lobby()).status, 429);
  assert.deepEqual(calls, []);
});

test(
  "members share groups across reconnects and key rotation without starting audio",
  { timeout: 10000 },
  async (t) => {
    const { lobby, rotate, calls } = server(t);
    const a = await enter(lobby());
    const b = await enter(lobby(token, "Боб"));
    await b.ping();
    a.send({ type: "create", name: "  Друзья 🎮  " });
    const groups = await a.groups();
    assert.equal(groups.length, 1);
    const [{ id }] = groups;
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(groups, [{ id, name: "Друзья 🎮" }]);
    assert.deepEqual(await b.groups(), groups);
    const late = await enter(lobby(), groups);
    for (const client of [a, b, late]) client.ws.close(1000);

    // Reload the Worker to ensure the list was committed to Durable Object storage.
    const updatedKey = "replacement-key-321";
    await rotate(updatedKey);
    assert.equal((await lobby()).status, 403);
    const next = await enter(lobby("l1." + updatedKey), groups);
    next.send({ type: "delete", id });
    assert.deepEqual(await next.groups(), []);
    next.ws.close(1000);
    await rotate(lobbyKey);
    const empty = await enter(lobby());
    empty.ws.close(1000);
    assert.deepEqual(calls, []);
  },
);

test(
  "invalid lobby commands cannot alter the directory or trigger media operations",
  { timeout: 10000 },
  async (t) => {
    const { lobby, calls } = server(t);
    const a = await enter(lobby());
    const b = await enter(lobby());
    a.send({ type: "create", name: "Игры" });
    const groups = await a.groups();
    assert.deepEqual(await b.groups(), groups);
    for (const [command, code] of [
      [{ type: "publish", mid: "0", sdp: audioSdp }, "invalid_message"],
      [{ type: "create", name: "  " }, "invalid_name"],
      [{ type: "create", name: "a\nb" }, "invalid_name"],
      [{ type: "create", name: "😀".repeat(33) }, "invalid_name"],
      [{ type: "create", name: "  ИГРЫ " }, "duplicate"],
      [{ type: "delete", id: crypto.randomUUID() }, "missing"],
    ]) {
      b.send(command);
      assert.equal((await b.next("error")).code, code);
    }
    b.ws.send("{");
    assert.equal((await b.next("error")).code, "invalid_message");
    b.send({ type: "delete", id: groups[0].id });
    assert.deepEqual(await b.groups(), []);
    assert.deepEqual(await a.groups(), []);
    a.ws.close(1000);
    b.ws.close(1000);
    assert.deepEqual(calls, []);
  },
);

test(
  "a client that sends more than 60 messages in ten seconds is disconnected",
  { timeout: 10000 },
  async (t) => {
    const { lobby, stop } = server(t);
    const noisy = await enter(lobby());
    const quiet = await enter(lobby());
    for (let i = 0; i <= 60; i++) noisy.ws.send("{");
    for (let i = 0; i < 60; i++)
      assert.equal((await noisy.next("error")).code, "invalid_message");
    assert.equal((await noisy.next("error")).code, "rate_limited");
    quiet.send({ type: "create", name: "Игры" });
    assert.equal((await quiet.groups()).length, 1);
    quiet.ws.close(1000);
    await stop();
    const [closed] = await noisy.closed;
    assert.equal(closed.code, 1008);
  },
);

test(
  "concurrent creates retain both groups and the directory limit counts only existing groups",
  { timeout: 10000 },
  async (t) => {
    const { lobby } = server(t);
    const a = await enter(lobby());
    const b = await enter(lobby());
    a.send({ type: "create", name: "A" });
    b.send({ type: "create", name: "B" });
    await Promise.all([a.groups(), b.groups()]);
    const groups = await a.groups();
    assert.deepEqual(groups.map(({ name }) => name).sort(), ["A", "B"]);
    assert.deepEqual(await b.groups(), groups);
    b.ws.close(1000);
    for (let i = 3; i <= 32; i++) {
      a.send({ type: "create", name: "Group " + i });
      assert.equal((await a.groups()).length, i);
    }
    a.send({ type: "create", name: "Full" });
    assert.equal((await a.next("error")).code, "limit");
    a.send({ type: "delete", id: groups[0].id });
    assert.equal((await a.groups()).length, 31);
    a.send({ type: "create", name: "😀".repeat(32) });
    assert.equal((await a.groups()).length, 32);
    a.ws.close(1000);
  },
);

test(
  "deletion closes the group's voice sockets and tracks while isolating legacy rooms and other groups",
  { timeout: 10000 },
  async (t) => {
    const { lobby, voice, calls, cleanedUp, stop } = server(t);
    const owner = await enter(lobby());
    owner.send({ type: "create", name: "A" });
    const [a] = await owner.groups();
    owner.send({ type: "create", name: "B" });
    const b = (await owner.groups()).find((group) => group.name === "B");
    assert.equal((await voice(a.id, "l1.invalid")).status, 403);
    assert.equal((await voice(a.name)).status, 404);
    assert.equal((await voice(crypto.randomUUID())).status, 404);
    const legacy = invite(
      a.id,
      invitationKey,
      Math.floor(Date.now() / 1000) + 60,
    );
    const other = await join(voice(b.id));
    const old = await join(voice(a.id, legacy));
    const source = await join(voice(a.id));
    assert.equal(source.members.length, 1);
    const listener = await join(voice(a.id));
    assert.equal(listener.members.length, 2);
    await source.next("members");
    source.send({ type: "publish", mid: "0", sdp: audioSdp });
    await source.next("published");
    source.send({ type: "ready" });
    await listener.next("members");
    for (const outsider of [old, other]) {
      outsider.send({ type: "subscribe", id: source.id });
      assert.equal((await outsider.next("error")).code, "unavailable");
    }
    owner.send({ type: "delete", id: a.id });
    assert.deepEqual(await owner.groups(), [b]);
    assert.equal((await voice(a.id)).status, 404);
    // VoiceRoom schedules track cleanup after initiating the socket close.
    await cleanedUp;
    assert.deepEqual(calls, [
      "new",
      "test-sender/tracks/new",
      "test-sender/tracks/close",
    ]);
    owner.send({ type: "create", name: "A" });
    const restored = (await owner.groups()).find((group) => group.name === "A");
    assert.notEqual(restored.id, a.id);
    assert.equal((await voice(a.id)).status, 404);
    const fresh = await join(voice(restored.id));
    assert.equal(fresh.members.length, 1);
    for (const client of [old, other, fresh, owner]) {
      await client.ping();
      client.ws.close(1000);
    }
    // Miniflare proxies close frames but may only emit the client's close
    // event when the local TCP bridge shuts down. A socket that the room
    // failed to close would report 1006 here, not the group deletion code.
    await stop();
    for (const active of [source, listener]) {
      const [closed] = await active.closed;
      assert.equal(closed.code, 4004);
      assert.equal(closed.reason, "group_deleted");
    }
  },
);
