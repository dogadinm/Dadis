import { invite } from "./invite.mjs";
import { readConfig } from "./config.mjs";

export function target(input) {
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".workers.dev") ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error("Укажите корневой HTTPS-адрес Worker на workers.dev.");
  }
  return url;
}

export function testRoom(key) {
  const room = "smoke-" + crypto.randomUUID();
  const token = invite(room, key, Math.floor(Date.now() / 1000) + 60);
  return { room, token };
}

export async function smoke(url, key) {
  const { room, token } = testRoom(key);
  const signal = AbortSignal.timeout(15000);
  const health = await fetch(new URL("/health", url), {
    signal,
    redirect: "error",
  });
  if (!health.ok || (await health.json()).protocol !== "dadis.v1")
    throw new Error("Health check failed");
  const sockets = [];
  try {
    const results = await Promise.all(
      ["Alice", "Bob"].map(
        (name) =>
          new Promise((resolve, reject) => {
            const wsUrl = new URL("/v1/voice", url);
            wsUrl.protocol = url.protocol === "https:" ? "wss:" : "ws:";
            wsUrl.search = new URLSearchParams({ room, name });
            const ws = new WebSocket(wsUrl, ["dadis.v1", token]);
            sockets.push(ws);
            let id;
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
            ws.onclose = ws.onerror = () =>
              reject(
                new Error("WebSocket failed. Check URL and DADIS_INVITE_KEY."),
              );
            ws.onmessage = (event) => {
              if (event.data === "pong") return resolve(id);
              const message = JSON.parse(event.data);
              if (message.type === "welcome") id = message.id;
              if (
                message.type === "members" &&
                message.members.length === 2 &&
                message.members.some((m) => m.id === id && m.name === name)
              )
                ws.send("ping");
            };
          }),
      ),
    );
    if (!results[0] || !results[1] || results[0] === results[1])
      throw new Error("Invalid participant IDs");
  } finally {
    for (const ws of sockets) ws.close();
  }
}

if (import.meta.main) {
  await smoke(target(process.argv[2]), readConfig().DADIS_INVITE_KEY);
  console.log(
    "OK. Два участника вошли по WebSocket и видят друг друга. Звук не проверялся.",
  );
}
