// Run against an isolated local stack with scripts/dev.ps1 -TestVoice.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const url = new URL(process.argv[2] || "http://127.0.0.1:3000/");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
const room = "test-" + Date.now();
const submit = "#join-form button[type=submit]";
const remote = "#participants li:has(.participant-button)";

async function client(browser, name) {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    // Close only the test tab's signaling transport when simulating an outage.
    window.signals = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        if (new URL(args[0]).port === "7880") window.signals.push(this);
      }
    };
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    window.captureRequests = 0;
    devices.getUserMedia = async (options) => {
      window.captureRequests++;
      if (window.denyMic) throw new DOMException("Test microphone denied", "NotAllowedError");
      return capture(options);
    };
    const play = HTMLAudioElement.prototype.play;
    HTMLAudioElement.prototype.play = function () {
      if (window.blockPlayback) {
        return Promise.reject(new DOMException("Test autoplay denied", "NotAllowedError"));
      }
      return play.call(this);
    };
  });
  await page.goto(url.href);
  await page.fill("#name", name);
  await page.fill("#room", room);
  return page;
}

async function join(page) {
  await page.click(submit);
  await page.waitForSelector("#call-panel:not([hidden]), #status.error");
  if (await page.locator("#status.error").count()) throw new Error("Could not join the room");
}

async function cancelPendingJoin(browser) {
  const page = await client(browser, "Cancel");
  try {
    // Hold a valid response until the user cancels the pending join.
    const token = "**/api/token*";
    const pending = Promise.withResolvers();
    await page.route(token, (route) => pending.resolve(route), { times: 1 });
    const [request] = await Promise.all([page.waitForRequest(token), page.click(submit)]);
    const route = await pending.promise;
    const response = await route.fetch({ timeout: 5000 });
    assert.ok(response.ok(), "Expected valid room credentials");
    // Require cancellation before the normal 10-second fetch timeout.
    await Promise.all([
      page.waitForEvent("requestfailed", { predicate: (r) => r === request, timeout: 5000 }),
      page.click("#cancel-join").then(() => route.fulfill({ response })),
    ]);

    await page.waitForSelector(submit + ":enabled");
    assert.ok(await page.isEnabled("#name"));
    assert.ok(await page.isEnabled("#room"));
    assert.equal(await page.locator("#call-panel, #status.error").count(), 0);
    assert.equal(await page.evaluate(() => window.signals.length), 0, "Signaling started after cancel");
    assert.equal(await page.evaluate(() => window.captureRequests), 0, "Microphone requested after cancel");
    console.log("PASS: canceled pending token request without connecting or opening a microphone");
  } finally {
    await page.close();
  }
}

async function volume(page, expected) {
  await page.waitForFunction((level) => {
    const audio = [...document.querySelectorAll("audio")];
    return audio.length === 1 && !audio[0].paused && audio[0].volume === level;
  }, expected);
}

// Measure samples decoded from the other browser's WebRTC track, not just DOM state.
async function sound(page) {
  await page.waitForFunction(() => document.querySelectorAll("#participants li").length === 2);
  await volume(page, 1);
  const peak = await page.evaluate(async () => {
    const context = new AudioContext();
    try {
      await context.resume();
      const audio = document.querySelector("audio");
      const source = context.createMediaStreamSource(audio.srcObject);
      const analyser = context.createAnalyser();
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let max = 0;
      for (let i = 0; i < 160 && max < 0.001; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        analyser.getFloatTimeDomainData(samples);
        for (const sample of samples) max = Math.max(max, Math.abs(sample));
      }
      return max;
    } finally {
      await context.close();
    }
  });
  assert.ok(peak >= 0.001, "No audio samples on the remote track");
}

async function leave(page) {
  await page.click("#leave-btn");
  await page.waitForSelector("#join-form:not([hidden])");
  await page.waitForFunction(() => !document.querySelector("audio"));
}

async function waitForRemoteMic(page, enabled) {
  const label = enabled ? "Микрофон включён" : "Микрофон выключен";
  await page.locator(`${remote} [aria-label="${label}"]`).waitFor({
    state: enabled ? "attached" : "visible",
  });
}

async function switchRooms(page, peer) {
  const change = page.getByRole("button", { name: /Сменить комнату/ });
  const next = room + "-next";
  await page.click("#mic-btn");
  await waitForRemoteMic(peer, false);
  const captures = await page.evaluate(() => window.captureRequests);
  await page.click(".server-toggle");
  assert.ok(await page.isDisabled("#server-url"));
  await page.getByRole("button", { name: "Мята" }).click();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await change.click();
  await page.fill("#next-room", " " + room + " ");
  assert.ok(await page.getByRole("button", { name: "Перейти" }).isDisabled());
  await page.keyboard.press("Escape");
  await sound(page);
  await waitForRemoteMic(peer, false);

  await change.click();
  await page.fill("#next-room", next);
  await page.keyboard.press("Enter");
  await page.waitForFunction((name) =>
    document.querySelector("#call-panel #room-title")?.textContent === name, next);
  await peer.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  assert.equal(await page.locator("#participants li").count(), 1);
  assert.equal(await page.locator("#mic-btn").getAttribute("aria-pressed"), "false");
  assert.equal(await page.evaluate(() => window.captureRequests), captures);
  await leave(page);
  await page.reload();
  assert.equal(await page.inputValue("#room"), next);
  assert.equal(await page.locator(".app").getAttribute("data-accent"), "mint");
  console.log("PASS: settings and canceled switch kept the call, confirmed switch preserved mute");
}

async function joinMuted(browser, peer) {
  const listener = await client(browser, "Carol");
  try {
    const mic = listener.locator("#join-mic");
    assert.equal(await mic.getAttribute("aria-pressed"), "true");
    await mic.click();
    assert.equal(await mic.getAttribute("aria-pressed"), "false");
    await join(listener);

    await Promise.all([sound(listener), waitForRemoteMic(peer, false)]);
    assert.equal(await listener.locator("#mic-btn").getAttribute("aria-pressed"), "false");
    assert.equal(await listener.evaluate(() => window.captureRequests), 0, "Muted join requested capture");
    await listener.click("#mic-btn");
    await Promise.all([sound(peer), waitForRemoteMic(peer, true)]);
    assert.ok(await listener.evaluate(() => window.captureRequests > 0));
    console.log("PASS: received audio without opening the microphone, then enabled it and transmitted");
    await switchRooms(listener, peer);
  } finally {
    await listener.close();
  }
}

async function retryBlockedPlayback(page) {
  await page.evaluate(() => { window.blockPlayback = true; });
  await join(page);
  const retry = page.getByRole("button", { name: "Запустить звук" });
  await retry.waitFor();
  const count = await page.evaluate(() => window.captureRequests);
  assert.equal(await page.locator("#mic-btn").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => { window.blockPlayback = false; });
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.captureRequests), count);
}

async function test(browser, desktop) {
  const a = await client(browser, "Alice");
  const b = desktop || await client(browser, "Bob");
  if (desktop) {
    await b.fill("#name", "Bob");
    await b.fill("#room", room);
  }
  await join(a);
  await join(b);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: audio received in both directions");

  await a.click("#mic-btn");
  await waitForRemoteMic(b, false);
  await a.click("#mic-btn");
  await waitForRemoteMic(b, true);
  const participant = a.locator(remote);
  await participant.locator(".participant-button").click();
  const dialog = participant.locator("dialog");
  await dialog.getByRole("slider").fill("35");
  await a.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await volume(a, 0.35);
  await a.click("#deaf-btn");
  await volume(a, 0);
  console.log("PASS: mute, unmute, individual volume and deafen");

  await leave(a);
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await retryBlockedPlayback(a);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: rejoined after deafen, retried blocked playback without reopening the microphone");
  await leave(a);
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await a.evaluate(() => { window.denyMic = true; });
  await a.click(submit);
  await a.waitForSelector("#status.error");
  assert.match(await a.locator("#status").innerText(), /доступ к микрофону/);
  await a.waitForSelector(submit + ":enabled");
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await a.evaluate(() => { window.denyMic = false; });
  await join(a);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: microphone denied, then rejoined with working audio");

  const before = await a.evaluate(() => window.signals.length);
  assert.ok(before > 0);
  await a.context().setOffline(true);
  try {
    await a.evaluate(() => window.signals.forEach((socket) => socket.close()));
    await a.getByText("Переподключение…").waitFor({ timeout: 5000 });
  } finally {
    await a.context().setOffline(false);
  }
  await a.waitForFunction((count) => window.signals.length > count &&
    window.signals.at(-1).readyState === WebSocket.OPEN, before);
  await a.getByText("На связи").waitFor();
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: signaling reconnected and audio received after simulated outage");

  await leave(a);
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await joinMuted(browser, b);
  await leave(b);
  console.log("PASS: both clients disconnected cleanly");
}

async function main() {
  const browser = await chromium.launch({
    channel: process.env.DADIS_BROWSER || "chrome",
    headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
      "--mute-audio", "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    await cancelPendingJoin(browser);
    if (process.argv.includes("--desktop")) {
      const { withDesktop } = require("./desktop.cjs");
      await withDesktop(url, (page) => test(browser, page));
    } else {
      await test(browser);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.stack);
  process.exitCode = 1;
});
