// A TCP proxy in front of the local Worker that can break one connection of one client.
import assert from "node:assert/strict";
import { connect, createServer } from "node:net";

export async function startSocketProxy(workerOrigin) {
  // A client has separate lobby and voice sockets. Identify each by its HTTP
  // request line so a simulated TCP failure only affects the requested channel.
  const sockets = new Map();
  const server = createServer((socket) => {
    sockets.set(socket, null);
    let requestLine = "";
    function identify(chunk) {
      const end = chunk.indexOf(10);
      requestLine += chunk.toString(
        "latin1",
        0,
        end === -1 ? chunk.length : end,
      );
      if (end === -1) return;
      socket.off("data", identify);
      sockets.set(socket, new URL(requestLine.split(" ")[1], workerOrigin));
    }
    socket.on("data", identify);
    const worker = connect(Number(new URL(workerOrigin).port), "127.0.0.1");
    socket
      .on("close", () => {
        sockets.delete(socket);
        worker.destroy();
      })
      .on("error", () => socket.destroy());
    worker
      .on("close", () => socket.destroy())
      .on("error", () => worker.destroy());
    socket.pipe(worker).pipe(socket);
  });
  await new Promise((resolve, reject) =>
    server.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    breakConnection(path, name) {
      const matches = [...sockets].filter(
        ([, url]) =>
          url?.pathname === path && url.searchParams.get("name") === name,
      );
      assert.equal(
        matches.length,
        1,
        "Expected exactly one open " + path + " socket for " + name,
      );
      matches[0][0].destroy();
    },
    close() {
      server.close();
      for (const socket of sockets.keys()) socket.destroy();
    },
  };
}
