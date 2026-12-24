// The part of the LiveKit server API that the tests need. The keys belong to its --dev mode.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function sign(grants) {
  const exp = Math.floor(Date.now() / 1000) + 60;
  const token =
    encode({ alg: "HS256", typ: "JWT" }) +
    "." +
    encode({ iss: "devkey", exp, video: grants });
  const signature = createHmac("sha256", "secret").update(token);
  return token + "." + signature.digest("base64url");
}

async function call(method, grants, body) {
  const response = await fetch(
    "http://127.0.0.1:7880/twirp/livekit.RoomService/" + method,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + sign(grants),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  assert.equal(response.status, 200, method + " failed");
  return response.json();
}

// End the call of one person on the server, as a restart of LiveKit does.
export async function dropFromCall(name) {
  const { rooms } = await call("ListRooms", { roomList: true }, {});
  for (const { name: room } of rooms) {
    const grants = { roomAdmin: true, room };
    const { participants } = await call("ListParticipants", grants, { room });
    const person = participants.find((person) => person.name === name);
    if (!person) continue;
    const { identity } = person;
    await call("RemoveParticipant", grants, { room, identity });
    return;
  }
  assert.fail(name + " is not in a call");
}
