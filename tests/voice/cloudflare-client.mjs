// Exercise the production React client against the local Rust Worker, with no external requests.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as tcpServer, connect } from "node:net";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { testRoom } from "../../server/cloudflare/tools/smoke.mjs";
import media from "./media.cjs";

const { sound, volume, leave, waitForRemoteMic } = media;

async function buildClient(origin) {
  const root = new URL("../../client/", import.meta.url);
  const require = createRequire(new URL("package.json", root));
  const { build } = await import(pathToFileURL(require.resolve("vite")));
  const result = await build({
    root: fileURLToPath(root),
    envDir: false,
    logLevel: "warn",
    define: {
      "import.meta.env.VITE_DADIS_VOICE_BACKEND": JSON.stringify("cloudflare"),
      "import.meta.env.VITE_DADIS_SERVER_URL": JSON.stringify(origin),
    },
    build: { write: false },
  });
  const assets = new Map();
  for (const { output } of [result].flat()) {
    for (const file of output) {
      assets.set(
        "/" + file.fileName,
        file.type === "chunk" ? file.code : file.source,
      );
    }
  }
  assets.set("/dadis.svg", await readFile(new URL("public/dadis.svg", root)));
  return assets;
}

function syntheticAudio() {
  window.signals = [];
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args);
      window.signals.push(this);
    }
  };
  window.captures = 0;
  navigator.mediaDevices.getUserMedia = async () => {
    window.captures++;
    const context = new AudioContext();
    const tone = context.createOscillator();
    const gain = context.createGain();
    const output = context.createMediaStreamDestination();
    gain.gain.value = 0.18;
    window.gain = gain;
    tone.connect(gain).connect(output);
    tone.start();
    await context.resume();
    window.capture = output.stream.getAudioTracks()[0];
    output.stream.oninactive = () => context.close();
    return output.stream;
  };
}

export async function testDadisClient(browser, { origin }, key) {
  // Drop the second client's TCP connection mid-call to exercise a real network loss.
  const sockets = [];
  const relay = tcpServer((socket) => {
    sockets.push(socket);
    const worker = connect(Number(new URL(origin).port), "127.0.0.1");
    socket
      .on("close", () => worker.destroy())
      .on("error", () => socket.destroy());
    worker
      .on("close", () => socket.destroy())
      .on("error", () => worker.destroy());
    socket.pipe(worker).pipe(socket);
  });
  await new Promise((resolve, reject) =>
    relay.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const server = new URL("http://127.0.0.1:" + relay.address().port);
  let assets;
  const { room, token } = testRoom(key);
  const errors = [];
  const mime = {
    js: "text/javascript",
    css: "text/css",
    html: "text/html",
    woff2: "font/woff2",
    svg: "image/svg+xml",
  };
  const web = createServer((request, response) => {
    const file = request.url === "/" ? "/index.html" : request.url;
    if (!assets.has(file) || file.includes("/livekit-")) {
      errors.push("Unexpected request " + file);
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": mime[file.split(".").pop()] });
    response.end(assets.get(file));
  });
  async function client(name, desktop) {
    const page =
      desktop ??
      (await browser.newPage({
        viewport: { width: 850, height: 620 },
      }));
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    if (desktop) {
      await page.evaluate(syntheticAudio);
    } else {
      await page.addInitScript(syntheticAudio);
      await page.goto("http://127.0.0.1:" + web.address().port);
    }
    await page.fill("#name", name);
    await page.fill("#room", room);
    await page.fill("#invitation", token);
    return page;
  }
  async function join(page) {
    await page.click("#join-form button[type=submit]");
    await page.waitForSelector("#call-panel, #status.error");
    assert.equal(
      await page.locator("#status.error").count(),
      0,
      await page.evaluate(() =>
        [
          document.querySelector("#status")?.textContent,
          window.signals.length,
          window.captures,
        ].join(" "),
      ),
    );
    assert.equal(
      await page.evaluate(
        (code) =>
          JSON.stringify(localStorage).includes(code) ||
          window.signals.some((ws) => ws.url.includes(code)),
        token,
      ),
      false,
    );
  }
  async function run(desktop) {
    const a = await client("Alice");
    const b = await client("Bob", desktop);
    await join(a);
    await b.click(".server-toggle");
    await b.click("#audio-tab");
    await b.click("#mode-voice");
    await b.click("dialog[open] button[type=submit]");
    await b.click("#join-mic");
    await join(b);
    await sound(b);
    assert.equal(await b.evaluate(() => window.captures), 0);
    await b.click("#mic-btn");
    await sound(a);
    const c = await client("Charlie");
    await join(c);
    await Promise.all(
      [a, b, c].map((page) =>
        page.waitForFunction(
          () =>
            document.querySelectorAll("audio").length === 2 &&
            document.querySelectorAll(
              "#participants li.speaking .participant-button",
            ).length === 2,
        ),
      ),
    );
    await leave(c);
    await Promise.all([sound(a), sound(b)]);
    await b.evaluate(() => {
      window.gain.gain.value = 0.006;
    });
    await b.waitForSelector('#voice-activity[data-active="false"]');
    await sound(a, false);
    await b.click(".server-toggle");
    await b.click("#audio-tab");
    await b.fill("#voice-threshold", "-55");
    await b.click("dialog[open] button[type=submit]");
    await sound(a);
    await b.click("#deaf-btn");
    await Promise.all([
      waitForRemoteMic(a, false),
      volume(b, 0),
      sound(a, false),
    ]);
    await b.click("#deaf-btn");
    await volume(b, 1);
    sockets[1].destroy();
    await b.waitForFunction(
      () =>
        window.signals.length > 1 &&
        window.signals.at(-1).readyState === WebSocket.OPEN,
    );
    await b.getByText("На связи").waitFor();
    await Promise.all([sound(b), waitForRemoteMic(a, false), sound(a, false)]);
    assert.equal(await b.evaluate(() => window.captures), 1);
    await b.click("#mic-btn");
    await sound(a);
    await b.click(".server-toggle");
    await b.click("#audio-tab");
    await b.click("#mode-ptt");
    await b.click("dialog[open] button[type=submit]");
    await waitForRemoteMic(a, false);
    await sound(a, false);
    await b.hover("#mic-btn");
    await b.mouse.down();
    await Promise.all([waitForRemoteMic(a, true), sound(a)]);
    await b.mouse.up();
    await Promise.all([waitForRemoteMic(a, false), sound(a, false)]);
    await leave(b);
    assert.equal(await b.inputValue("#invitation"), "");
    await a.waitForFunction(
      () =>
        !document.querySelector("audio") &&
        document.querySelectorAll("#participants li").length === 1,
    );
    await leave(a);
    for (const page of [a, b, c]) {
      assert.equal(
        await page.evaluate(() => window.capture.readyState),
        "ended",
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      "OK. Three Dadis clients, invitation, muted join, voice activation, sensitivity, deafen, push-to-talk, reconnect and cleanup.",
    );
  }
  try {
    assets = await buildClient(server.origin);
    await new Promise((resolve, reject) =>
      web.on("error", reject).listen(0, "127.0.0.1", resolve),
    );
    if (process.argv.includes("--desktop")) {
      const { withDesktop } = await import("./desktop.cjs");
      await withDesktop(server, run);
    } else {
      await run();
    }
  } finally {
    relay.close();
    for (const socket of sockets) socket.destroy();
    web.close();
  }
}
