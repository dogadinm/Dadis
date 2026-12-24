// Exercise the production React client against a local server, with no external requests:
// the Rust Worker, or the native server with LiveKit when started by vps-client.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { buildFriendsApp, withDesktop } from "./support/desktop.mjs";
import { sound, volume, waitForRemoteMic } from "./support/media.mjs";
import { startSocketProxy } from "./support/socket-proxy.mjs";
import { serveClient } from "./support/web-client.mjs";

function syntheticAudio() {
  window.signals = [];
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      if (new URL(args[0]).hostname !== "127.0.0.1")
        throw new Error("Expected local server");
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

export async function testDadisClient(
  browser,
  { origin },
  lobbyCode,
  { kind = "cloudflare" } = {},
) {
  const proxy = await startSocketProxy(origin);
  let web;
  const room = "Друзья";
  const friendsBuild = process.argv.includes("--friends");
  const errors = [];
  // Only the own server has accounts. Every page remembers the key that it has shown.
  const accounts = kind === "vps";
  const keys = new Map();

  async function client(name, desktop) {
    const page =
      desktop ??
      (await browser.newPage({
        viewport: { width: 850, height: 620 },
      }));
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    if (accounts) {
      if (desktop && !friendsBuild) await page.evaluate(syntheticAudio);
      if (!desktop) {
        await page.addInitScript(syntheticAudio);
        await page.goto(web.url);
      }
      const automatic = desktop && friendsBuild;
      await createAccount(page, automatic ? "New" : name, automatic);
      if (automatic) {
        await page.click(".server-toggle");
        await page.fill("#nickname", name);
        await page.click("dialog[open] button[type=submit]");
        await page.waitForSelector("dialog[open]", { state: "detached" });
        // Windows remembers the account, and the server its new name.
        await page.reload();
        await page.waitForSelector("#new-group:enabled");
      }
      await page.waitForFunction(
        (value) =>
          document.querySelector(".lobby-identity strong")?.textContent ===
          value,
        name,
      );
      await assertSilent(page);
      return page;
    }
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
      await page.goto(web.url);
    }
    await page.fill("#name", name);
    await page.fill("#lobby-code", lobbyCode);
    await page.click("#lobby-login button[type=submit]");
    await page.waitForSelector("#new-group");
    await assertSilent(page);
    return page;
  }

  async function screenshot(page, file) {
    const folder = process.env.DADIS_TEST_SCREENSHOTS;
    if (folder) await page.screenshot({ path: `${folder}/${file}.png` });
  }

  async function createAccount(page, name, automatic) {
    await page.fill("#account-name", name);
    await screenshot(page, "account");
    assert.equal(await page.locator("#lobby-code").count(), automatic ? 0 : 1);
    if (!automatic) await page.fill("#lobby-code", lobbyCode);
    await page.click("#account-entry button[type=submit]");
    const key = await page.textContent("#new-key .account-key");
    assert.match(key, /^DADIS(-[2-9A-Z]{4}){5}$/);
    keys.set(page, key);
    await screenshot(page, "account-key");
    await page.click("#new-key button[type=submit]");
    await page.waitForSelector("#new-group:enabled");
  }

  async function signOut(page) {
    await page.click(".server-toggle");
    // The second click confirms.
    for (let i = 0; i < 2; i++)
      await page
        .locator(".account-actions")
        .getByRole("button", { name: "Выйти" })
        .click();
    await page.waitForSelector("#account-entry");
  }

  async function signIn(page, key) {
    await page.click("#account-switch");
    await page.fill("#account-key", key.toLowerCase());
    await screenshot(page, "account-sign-in");
    if (await page.locator("#lobby-code").count())
      await page.fill("#lobby-code", lobbyCode);
    await page.click("#account-entry button[type=submit]");
  }

  // The old key must stop working, and the new one must open the same account.
  async function checkKeys(page, name) {
    await page.click(".server-toggle");
    for (let i = 0; i < 2; i++)
      await page
        .locator(".account-actions")
        .getByRole("button", { name: "Заменить" })
        .click();
    const old = keys.get(page);
    await page.waitForFunction((old) => {
      const shown = document.querySelector("dialog .account-key").textContent;
      return shown.startsWith("DADIS-") && shown !== old;
    }, old);
    keys.set(page, await page.textContent("dialog .account-key"));
    await screenshot(page, "account-settings");
    await page.click("dialog[open] .close");
    await signOut(page);
    await signIn(page, old);
    await page.waitForSelector("#account-entry .error");
    await page.click("#account-switch");
    await signIn(page, keys.get(page));
    await page.waitForSelector("#new-group:enabled");
    assert.equal(await page.textContent(".lobby-identity strong"), name);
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
            new URL(ws.url).pathname === "/v1/lobby" ||
            ws.readyState >= WebSocket.CLOSING,
        ),
    );
    await page.waitForSelector("#new-group");
  }

  async function interrupt(page, name, path) {
    const count = await page.evaluate(
      (path) =>
        window.signals.filter((ws) => new URL(ws.url).pathname === path).length,
      path,
    );
    proxy.breakConnection(path, name);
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
    if (accounts) {
      await checkKeys(c, "Charlie");
      await c.evaluate(() => (window.signals = window.signals.slice(-1)));
    }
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
    // livekit-client.mjs covers a lost connection to LiveKit.
    if (kind === "cloudflare") {
      await interrupt(b, "Bob", "/v1/voice");
      await b.locator("#call-panel").getByText("На связи").waitFor();
      await Promise.all([
        sound(b),
        waitForRemoteMic(a, false),
        sound(a, false),
      ]);
      assert.equal(await b.evaluate(() => window.captures), 1);
    }
    await b.click("#mic-btn");
    await sound(a);
    // Traffic is measured only for the engine that talks to Cloudflare.
    if (kind === "cloudflare") await checkDiagnostics(b);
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
      const automatic = !accounts && friendsBuild && page === desktop;
      if (accounts) {
        await signOut(page);
      } else if (!automatic) {
        await page.click("#exit-lobby");
        await page.waitForSelector("#lobby-login");
        assert.equal(await page.inputValue("#lobby-code"), "");
      }
      assert.equal(
        await page.evaluate(
          (codes) =>
            codes.some(
              (code) =>
                JSON.stringify(localStorage).includes(code) ||
                JSON.stringify(sessionStorage).includes(code) ||
                window.signals.some((ws) => ws.url.includes(code)),
            ),
          [lobbyCode, ...keys.values()],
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
    web = await serveClient(proxy.origin, kind, (file) =>
      errors.push("Unexpected request " + file),
    );
    if (friendsBuild) {
      buildFriendsApp(proxy.origin, lobbyCode, kind);
      await withDesktop(proxy.origin, run, async (page) => {
        page.setDefaultTimeout(15000);
        await page.addInitScript(syntheticAudio);
        await page.reload();
      });
    } else if (process.argv.includes("--desktop")) {
      await withDesktop(proxy.origin, run);
    } else {
      await run();
    }
  } finally {
    // After a failure the entry of the tested app would stay in the Credential Manager.
    if (accounts && process.platform === "win32")
      spawnSync("cmdkey", [`/delete:Dadis:${proxy.origin}`]);
    proxy.close();
    web?.close();
  }
}
