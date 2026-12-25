// Exercise the production React client with accounts, the lobby and groups, with no external
// requests. run.mjs starts the server and LiveKit for it.
import assert from "node:assert/strict";
import { withDesktop } from "./support/desktop.mjs";
import { sound, volume, waitForRemoteMic } from "./support/media.mjs";
import {
  createAccount,
  createGroup,
  deleteGroup,
  groupButton,
  join,
  leave,
  message,
  openChat,
  screenshot,
  seesInCall,
  seesInLobby,
  signIn,
  signOut,
  write,
} from "./support/people.mjs";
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

export async function testLobby({ browser, origin, lobbyCode, desktop }) {
  const proxy = await startSocketProxy(origin);
  let web;
  const room = "Друзья";
  const errors = [];
  // The account key that each page has shown.
  const keys = new Map();

  // `app` is the page inside Dadis.exe. Without one a browser page opens.
  async function client(name, app) {
    const page =
      app ??
      (await browser.newPage({
        viewport: { width: 1100, height: 700 },
      }));
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(syntheticAudio);
    if (app) await page.reload();
    else await page.goto(web.url);
    keys.set(page, await createAccount(page, app ? "New" : name));
    if (app) {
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
        document.querySelector(".own-identity strong")?.textContent === value,
      name,
    );
    await assertSilent(page);
    return page;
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
    assert.equal(await page.textContent(".own-identity strong"), name);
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

  // The window with a chat above or below the call, and the smallest one.
  async function screenshotSizes(page, file) {
    await page.setViewportSize({ width: 850, height: 620 });
    await screenshot(page, file + "-medium");
    await page.setViewportSize({ width: 410, height: 520 });
    await screenshot(page, file + "-small");
    await page.setViewportSize({ width: 1100, height: 700 });
  }

  // Read real WebRTC statistics of the connections inside the LiveKit SDK.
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
        values["Переподключения"] === "0"
      );
    });
    const text = await page.textContent(".diagnostics-panel");
    assert.match(text, /Звонок: connected/);
    assert.equal(text.includes(lobbyCode) || text.includes(room), false);
    if (process.env.DADIS_TEST_SCREENSHOTS) {
      await screenshot(page, "diagnostics");
      await page.setViewportSize({ width: 410, height: 520 });
      await screenshot(page, "diagnostics-small");
      await page.setViewportSize({ width: 1100, height: 700 });
    }
    await page.click("dialog[open] .close");
  }

  async function call(path, code, body, method = body ? "POST" : "GET") {
    const response = await fetch(origin + path, {
      method,
      headers: {
        Authorization: "Bearer " + code,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    assert.ok(response.ok, `${method} ${path}: ${response.status}`);
    return response.status === 200 ? response.json() : undefined;
  }

  // The code of a computer of a new person without a window.
  async function newcomer(name) {
    const { device } = await call("/v1/account", "l1." + lobbyCode, { name });
    return "u1." + device;
  }

  // A changed client does not leave by itself, and it keeps its old token.
  async function checkLostAccess(group) {
    const code = await newcomer("Mallory");
    const { url, token } = await call("/api/token?room=" + group, code);
    const enter = async () => {
      const socket = new WebSocket(
        `${url}/rtc?protocol=15&access_token=${token}`,
      );
      const entered = await new Promise((resolve) => {
        socket.onmessage = () => resolve(true);
        socket.onclose = socket.onerror = () => resolve(false);
      });
      return entered ? socket : undefined;
    };
    const socket = await enter();
    assert.ok(socket);
    const closed = new Promise((resolve) => (socket.onclose = resolve));
    await call("/v1/session", code, undefined, "DELETE");
    const limit = AbortSignal.timeout(5000);
    await Promise.race([
      closed,
      new Promise((_, reject) => {
        limit.onabort = () => reject(new Error("The guest stayed in the call"));
      }),
    ]);
    assert.equal(await enter(), undefined, "The guest came back");
  }

  // Everything that happened before somebody came. Returns the ID of the group.
  async function writeHistory(count) {
    const code = await newcomer("Dana");
    // The first message of the lobby is the list of groups.
    const lobby = new WebSocket(origin.replace("http", "ws") + "/v1/lobby", [
      "dadis.lobby.v1",
      code,
    ]);
    const { data } = await new Promise((resolve, reject) => {
      lobby.onmessage = resolve;
      lobby.onerror = reject;
    });
    lobby.close();
    const [group] = JSON.parse(data).groups;
    for (let i = 1; i <= count; i++)
      await call(`/v1/groups/${group.id}/messages`, code, {
        id: crypto.randomUUID(),
        text: `История ${i}.`,
      });
    return group.id;
  }

  // `a` is in a call, `c` only reads and writes.
  async function checkChat(a, c) {
    const rows = (page) => page.locator(".chat-row").count();
    await openChat(c, room);
    await message(c, "История 55.").waitFor();
    assert.equal(await rows(c), 50);
    const scroller = c.locator(".chat-scroller");
    assert.ok(await message(c, "История 55.").isVisible());
    assert.equal(await scroller.evaluate((list) => list.scrollTop), 0);
    await scroller.evaluate((list) => list.scrollTo(0, -list.scrollHeight));
    await message(c, "История 1.").waitFor();
    assert.equal(await rows(c), 55);

    await openChat(a, room);
    await write(a, "Привет! Смотри https://dadis.example.test/a");
    await message(c, "Привет!").waitFor();
    assert.equal(
      await c.getAttribute(".chat-text a", "href"),
      "https://dadis.example.test/a",
    );
    await write(c, "Уже иду");
    await message(a, "Уже иду").waitFor();
    // Writing returns to the newest messages.
    assert.equal(await scroller.evaluate((list) => list.scrollTop), 0);
    await screenshot(a, "chat-in-call");
    await screenshot(c, "chat");
    if (process.env.DADIS_TEST_SCREENSHOTS) {
      await screenshotSizes(a, "chat-in-call");
      await screenshotSizes(c, "chat");
    }

    // The call goes on next to the chat.
    await a.waitForSelector("#call-panel");
    await a.click("#mic-btn");
    await a.waitForSelector('#mic-btn[aria-pressed="false"]');
    await a.click("#mic-btn");
    await a.waitForSelector('#mic-btn[aria-pressed="true"]');

    // What was written without a connection appears after it returns.
    proxy.breakConnection("/v1/lobby", "Charlie");
    await write(a, "Пока тебя не было");
    await message(c, "Пока тебя не было").waitFor();

    const unwanted = message(a, "Привет!");
    await unwanted.hover();
    await unwanted.locator(".chat-remove").click();
    await unwanted.locator(".chat-remove").click();
    await Promise.all(
      [a, c].map((page) =>
        message(page, "Привет!").waitFor({ state: "detached" }),
      ),
    );
    await Promise.all(
      [a, c].map(async (page) => {
        await page.click("#close-chat");
        await page.waitForSelector(".chat-panel", { state: "detached" });
      }),
    );
    await a.waitForSelector(".show-chat");
  }

  async function run(app) {
    const a = await client("Alice");
    const b = await client("Bob", app);
    await createGroup(a, room);
    await groupButton(b, room).waitFor();
    await Promise.all([assertSilent(a), assertSilent(b)]);
    await Promise.all(
      [a, b].map((page) => seesInLobby(page, ["Alice", "Bob"])),
    );
    await screenshot(b, "lobby");
    const group = await writeHistory(55);
    await join(a, room);
    await checkLostAccess(group);
    await b.click(".server-toggle");
    await b.click("#audio-tab");
    await b.click("#mode-voice");
    await b.click("dialog[open] button[type=submit]");
    await b.click("#join-mic");
    await join(b, room);
    await sound(b);
    assert.equal(await b.evaluate(() => window.captures), 0);
    await b.click("#mic-btn");
    await sound(a);
    const c = await client("Charlie");
    // Nothing is captured or played, but the people in the call are already visible.
    await seesInCall(c, room, ["Alice", "Bob"]);
    // The computers without a window have closed their connections.
    await seesInLobby(c, ["Charlie"]);
    await assertSilent(c);
    await screenshot(c, "people-in-call");
    if (process.env.DADIS_TEST_SCREENSHOTS)
      await screenshotSizes(c, "people-in-call");
    await checkKeys(c, "Charlie");
    await c.evaluate(() => (window.signals = window.signals.slice(-1)));
    await join(c, room);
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
    await Promise.all(
      [a, b, c].map((page) =>
        seesInCall(page, room, ["Alice", "Bob", "Charlie"]),
      ),
    );
    await seesInLobby(a, []);
    await leave(c);
    await silentAgain(c);
    await seesInCall(c, room, ["Alice", "Bob"]);
    await seesInLobby(a, ["Charlie"]);
    await interrupt(c, "Charlie", "/v1/lobby");
    await seesInCall(c, room, ["Alice", "Bob"]);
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
    // calls.mjs covers a lost connection to LiveKit.
    await b.click("#mic-btn");
    await sound(a);
    await checkDiagnostics(b);
    await checkChat(a, c);
    await sound(b);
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
    await deleteGroup(c, room);
    for (const page of [a, b, c]) {
      await groupButton(page, room).waitFor({ state: "detached" });
      await silentAgain(page);
      await signOut(page);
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
      await page.waitForFunction(() =>
        window.signals.every((ws) => ws.readyState >= WebSocket.CLOSING),
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      "OK. Three Dadis clients, silent lobby, group sync, people in a call, removal without access, muted join, voice activation, sensitivity, deafen, push-to-talk, lobby and voice recovery, chat with history, active group deletion and logout.",
    );
  }
  try {
    web = await serveClient(proxy.origin, lobbyCode, (file) =>
      errors.push("Unexpected request " + file),
    );
    if (desktop) await withDesktop(proxy.origin, lobbyCode, run);
    else await run();
  } finally {
    proxy.close();
    web?.close();
  }
}
