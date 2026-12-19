// Run against an isolated local stack with scripts/dev.ps1 -TestVoice.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const url = new URL(process.argv[2] || "http://127.0.0.1:3000/");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
const room = "test-" + Date.now();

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
    devices.getUserMedia = async (options) => {
      if (window.denyMic) throw new DOMException("Test microphone denied", "NotAllowedError");
      return capture(options);
    };
  });
  await page.goto(url.href);
  await page.fill("#name", name);
  await page.fill("#room", room);
  return page;
}

async function join(page) {
  await page.click("#join-form button");
  await page.waitForSelector("#call-panel:not([hidden]), #status.error");
  if (await page.locator("#status.error").count()) throw new Error("Could not join the room");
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
  await b.waitForSelector("#participants li:has(input) .mic:not(:empty)");
  await a.click("#mic-btn");
  await b.waitForSelector("#participants li:has(input) .mic:empty", { state: "attached" });
  await a.locator('input[type="range"]').fill("35");
  await volume(a, 0.35);
  await a.click("#deaf-btn");
  await volume(a, 0);
  console.log("PASS: mute, unmute, individual volume and deafen");

  await leave(a);
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await join(a);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: audio restored after leaving while deafened");
  await leave(a);
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await a.evaluate(() => { window.denyMic = true; });
  await a.click("#join-form button");
  await a.waitForSelector("#status.error");
  await a.waitForSelector("#join-form button:enabled");
  await b.waitForFunction(() => document.querySelectorAll("#participants li").length === 1);
  await a.evaluate(() => { window.denyMic = false; });
  await join(a);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: microphone denied, then rejoined with working audio");

  const before = await a.evaluate(() => window.signals.length);
  assert.ok(before > 0);
  await a.context().setOffline(true);
  await a.evaluate(() => window.signals.forEach((socket) => socket.close()));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await a.context().setOffline(false);
  await a.waitForFunction((count) => window.signals.length > count &&
    window.signals.at(-1).readyState === WebSocket.OPEN, before);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: signaling reconnected and audio received after simulated outage");

  await leave(a);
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
