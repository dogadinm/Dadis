// Exercise the production React client against the local Rust Worker, with no external requests.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as tcpServer, connect } from "node:net";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import media from "./media.cjs";

const { sound, volume, waitForRemoteMic } = media;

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
      if (new URL(args[0]).hostname !== "127.0.0.1")
        throw new Error("Expected local Worker");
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

export async function testDadisClient(browser, { origin }, lobbyCode) {
  // A client has separate lobby and voice sockets. Identify each by its HTTP
  // request line so a simulated TCP failure only affects the requested channel.
  const sockets = new Map();
  const relay = tcpServer((socket) => {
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
      const url = new URL(requestLine.split(" ")[1], origin);
      sockets.set(socket, url);
    }
    socket.on("data", identify);
    const worker = connect(Number(new URL(origin).port), "127.0.0.1");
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
    relay.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const server = new URL("http://127.0.0.1:" + relay.address().port);
  let assets;
  const room = "Друзья";
  const friendsBuild = process.argv.includes("--friends");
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
    if (desktop && friendsBuild) {
      await page.waitForSelector("#new-group:enabled");
      assert.equal(await page.locator("#lobby-login, #server-url").count(), 0);
      assert.match(
        await page.textContent(".lobby-identity strong"),
        /^Гость \d{4}$/,
      );
      await page.click(".server-toggle");
      await page.fill("#nickname", name);
      await page.click("dialog[open] button[type=submit]");
      await page.waitForFunction(
        (value) =>
          document.querySelector(".lobby-identity strong")?.textContent ===
          value,
        name,
      );
      await page.reload();
      await page.waitForSelector("#new-group:enabled");
      assert.equal(await page.textContent(".lobby-identity strong"), name);
      await assertSilent(page);
      return page;
    }
    if (desktop) {
      await page.evaluate(syntheticAudio);
    } else {
      await page.addInitScript(syntheticAudio);
      await page.goto("http://127.0.0.1:" + web.address().port);
    }
    await page.fill("#name", name);
    await page.fill("#lobby-code", lobbyCode);
    await page.click("#lobby-login button[type=submit]");
    await page.waitForSelector("#new-group");
    await assertSilent(page);
    return page;
  }

  async function assertSilent(page) {
    assert.equal(await page.evaluate(() => window.captures), 0);
    assert.deepEqual(
      await page.evaluate(() =>
        window.signals.map((ws) => new URL(ws.url).pathname),
      ),
      ["/v1/lobby"],
    );
    assert.equal(await page.locator("audio").count(), 0);
  }

  const group = (page) =>
    page.locator("button.group-link").filter({ hasText: room });

  async function join(page) {
    await group(page).click();
    await page.waitForSelector("#call-panel, #status.error");
    assert.equal(
      await page.locator("#status.error").count(),
      0,
      await page.evaluate(() => document.querySelector("#status")?.textContent),
    );
    assert.equal(await page.textContent("#call-panel #room-title"), room);
  }

  async function silentAgain(page) {
    await page.waitForSelector("#call-panel", { state: "detached" });
    await page.waitForFunction(
      () =>
        !document.querySelector("audio") &&
        window.capture.readyState === "ended" &&
        window.signals.every(
          (ws) =>
            new URL(ws.url).pathname !== "/v1/voice" ||
            ws.readyState >= WebSocket.CLOSING,
        ),
    );
    await page.waitForSelector("#new-group");
  }

  async function interrupt(page, name, path) {
    const matches = [...sockets.entries()].filter(
      ([, url]) =>
        url?.pathname === path && url.searchParams.get("name") === name,
    );
    assert.equal(
      matches.length,
      1,
      "Expected exactly one open " + path + " socket for " + name,
    );
    const count = await page.evaluate(
      (path) =>
        window.signals.filter((ws) => new URL(ws.url).pathname === path).length,
      path,
    );
    matches[0][0].destroy();
    await page.waitForFunction(
      ({ path, count }) => {
        const channel = window.signals.filter(
          (ws) => new URL(ws.url).pathname === path,
        );
        return (
          channel.length > count && channel.at(-1).readyState === WebSocket.OPEN
        );
      },
      { path, count },
    );
  }

  // Read real WebRTC statistics after one simulated connection loss.
  async function checkDiagnostics(page) {
    await page.click(".server-toggle");
    await page.click("#diagnostics-tab");
    await page.waitForFunction(() => {
      const values = Object.fromEntries(
        [...document.querySelectorAll(".diagnostics-panel dl div")].map(
          (row) => [row.firstChild.textContent, row.lastChild.textContent],
        ),
      );
      return (
        parseFloat(values["Отправлено"]) > 0 &&
        parseFloat(values["Получено"]) > 0 &&
        /^\d+ мс$/.test(values["Задержка до сервера"]) &&
        /^\d+\.\d%$/.test(values["Потери пакетов"]) &&
        values["Маршрут"] !== "—" &&
        values["Переподключения"] === "1"
      );
    });
    const text = await page.textContent(".diagnostics-panel");
    assert.match(text, /failed: socket closed 1006/);
    assert.equal(text.includes(lobbyCode) || text.includes(room), false);
    if (process.env.DADIS_TEST_SCREENSHOTS) {
      await page.screenshot({
        path: process.env.DADIS_TEST_SCREENSHOTS + "/diagnostics.png",
      });
      await page.setViewportSize({ width: 410, height: 520 });
      await page.screenshot({
        path: process.env.DADIS_TEST_SCREENSHOTS + "/diagnostics-small.png",
      });
      await page.setViewportSize({ width: 850, height: 620 });
    }
    await page.click("dialog[open] .close");
  }

  async function run(desktop) {
    const a = await client("Alice");
    const b = await client("Bob", desktop);
    await a.click("#new-group");
    await a.fill("#group-name", room);
    await a.click("#group-dialog button[type=submit]");
    await Promise.all([group(a).waitFor(), group(b).waitFor()]);
    await Promise.all([assertSilent(a), assertSilent(b)]);
    if (process.env.DADIS_TEST_SCREENSHOTS)
      await b.screenshot({
        path: process.env.DADIS_TEST_SCREENSHOTS + "/lobby.png",
      });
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
    await c.click("#leave-btn");
    await silentAgain(c);
    await interrupt(c, "Charlie", "/v1/lobby");
    await c.waitForSelector("button.group-link:enabled");
    assert.equal(await c.evaluate(() => window.captures), 1);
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
    await interrupt(b, "Bob", "/v1/voice");
    await b.locator("#call-panel").getByText("На связи").waitFor();
    await Promise.all([sound(b), waitForRemoteMic(a, false), sound(a, false)]);
    assert.equal(await b.evaluate(() => window.captures), 1);
    await b.click("#mic-btn");
    await sound(a);
    await checkDiagnostics(b);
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
    // A participant in the silent lobby can delete an active group for everyone.
    await c.click("button.remove-group");
    await c.click("#group-dialog button[type=submit]");
    for (const page of [a, b, c]) {
      await group(page).waitFor({ state: "detached" });
      await silentAgain(page);
      const automatic = friendsBuild && page === desktop;
      if (!automatic) {
        await page.click("#exit-lobby");
        await page.waitForSelector("#lobby-login");
        assert.equal(await page.inputValue("#lobby-code"), "");
      }
      assert.equal(
        await page.evaluate(
          (code) =>
            JSON.stringify(localStorage).includes(code) ||
            JSON.stringify(sessionStorage).includes(code) ||
            window.signals.some((ws) => ws.url.includes(code)),
          lobbyCode,
        ),
        false,
      );
      if (!automatic)
        await page.waitForFunction(() =>
          window.signals.every((ws) => ws.readyState >= WebSocket.CLOSING),
        );
    }
    assert.deepEqual(errors, []);
    console.log(
      "OK. Three Dadis clients, silent lobby, group sync, muted join, voice activation, sensitivity, deafen, push-to-talk, lobby and voice recovery, active group deletion and logout.",
    );
  }
  try {
    assets = await buildClient(server.origin);
    await new Promise((resolve, reject) =>
      web.on("error", reject).listen(0, "127.0.0.1", resolve),
    );
    if (friendsBuild) {
      const { withDesktop } = await import("./desktop.cjs");
      execFileSync(
        process.execPath,
        ["node_modules/@tauri-apps/cli/tauri.js", "build", "--no-bundle"],
        {
          cwd: new URL("../../client/", import.meta.url),
          env: {
            ...process.env,
            VITE_DADIS_VOICE_BACKEND: "auto",
            VITE_DADIS_SERVER_URL: server.origin,
            DADIS_DESKTOP_LOBBY_KEY: lobbyCode,
          },
          stdio: "inherit",
          windowsHide: true,
        },
      );
      await withDesktop(server, run, async (page) => {
        page.setDefaultTimeout(15000);
        await page.addInitScript(syntheticAudio);
        await page.reload();
      });
    } else if (process.argv.includes("--desktop")) {
      const { withDesktop } = await import("./desktop.cjs");
      await withDesktop(server, run);
    } else {
      await run();
    }
  } finally {
    relay.close();
    for (const socket of sockets.keys()) socket.destroy();
    web.close();
  }
}
