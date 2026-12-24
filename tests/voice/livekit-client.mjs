// Test calls through LiveKit. Run with scripts/dev.ps1 -TestVoice, which starts a local stack.
import assert from "node:assert/strict";
import { launchBrowser } from "./support/browser.mjs";
import { withDesktop } from "./support/desktop.mjs";
import {
  amplification,
  leave,
  remote,
  sound,
  volume,
  waitForRemoteMic,
} from "./support/media.mjs";

const url = new URL(process.argv[2] || "http://127.0.0.1:3000/");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
const room = "test-" + Date.now();
const submit = "#join-form button[type=submit]";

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
    // Remember what is connected to the speakers, to measure amplified voices.
    window.outputs = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      if (target instanceof AudioDestinationNode)
        window.outputs.push({ context: this.context, node: this });
      return connect.call(this, target, ...args);
    };
    // Remember the notes that tell about people who join and leave.
    window.notes = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      if (this.frequency.value !== 440) window.notes.push(this.frequency.value);
      return start.call(this, ...args);
    };
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    window.captureRequests = 0;
    devices.getUserMedia = async (options) => {
      window.captureRequests++;
      if (window.denyMic)
        throw new DOMException("Test microphone denied", "NotAllowedError");
      if (window.delayMic) {
        await new Promise((resolve) => {
          window.grantMic = resolve;
        });
        window.delayMic = false;
      }
      const stream = await (window.syntheticCapture || capture)(options);
      window.lastCapture = stream;
      return stream;
    };
    const play = HTMLAudioElement.prototype.play;
    HTMLAudioElement.prototype.play = function () {
      if (window.blockPlayback) {
        return Promise.reject(
          new DOMException("Test autoplay denied", "NotAllowedError"),
        );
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
  const error = page.locator("#status.error");
  if (await error.count())
    throw new Error("Could not join the room: " + (await error.innerText()));
}

// Wait for the two notes about a person or the user, up for joining and down for leaving.
async function heard(page, sound) {
  await page.waitForFunction(() => window.notes.length >= 2);
  const notes = await page.evaluate(() => window.notes.splice(0));
  assert.equal(notes.length, 2, "Expected one sound, got notes " + notes);
  assert.equal(notes[0] < notes[1] ? "joined" : "left", sound);
}

async function cancelPendingJoin(browser) {
  const page = await client(browser, "Cancel");
  try {
    // Hold a valid response until the user cancels the pending join.
    const token = "**/api/token*";
    const pending = Promise.withResolvers();
    await page.route(token, (route) => pending.resolve(route), { times: 1 });
    const [request] = await Promise.all([
      page.waitForRequest(token),
      page.click(submit),
    ]);
    const route = await pending.promise;
    const response = await route.fetch({ timeout: 5000 });
    assert.ok(response.ok(), "Expected valid room credentials");
    // Require cancellation before the normal 10-second fetch timeout.
    await Promise.all([
      page.waitForEvent("requestfailed", {
        predicate: (r) => r === request,
        timeout: 5000,
      }),
      page.click("#cancel-join").then(() => route.fulfill({ response })),
    ]);

    await page.waitForSelector(submit + ":enabled");
    assert.ok(await page.isEnabled("#name"));
    assert.ok(await page.isEnabled("#room"));
    assert.equal(await page.locator("#call-panel, #status.error").count(), 0);
    assert.equal(
      await page.evaluate(() => window.signals.length),
      0,
      "Signaling started after cancel",
    );
    assert.equal(
      await page.evaluate(() => window.captureRequests),
      0,
      "Microphone requested after cancel",
    );
    console.log(
      "PASS: canceled pending token request without connecting or opening a microphone",
    );
  } finally {
    await page.close();
  }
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
  await page.waitForFunction(
    (name) =>
      document.querySelector("#call-panel #room-title")?.textContent === name,
    next,
  );
  await peer.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  assert.equal(await page.locator("#participants li").count(), 1);
  assert.equal(
    await page.locator("#mic-btn").getAttribute("aria-pressed"),
    "false",
  );
  assert.equal(await page.evaluate(() => window.captureRequests), captures);
  await leave(page);
  await page.reload();
  assert.equal(await page.inputValue("#room"), next);
  assert.equal(await page.locator(".app").getAttribute("data-accent"), "mint");
  console.log(
    "PASS: settings and canceled switch kept the call, confirmed switch preserved mute",
  );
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
    assert.equal(
      await listener.locator("#mic-btn").getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(
      await listener.evaluate(() => window.captureRequests),
      0,
      "Muted join requested capture",
    );
    await listener.click("#mic-btn");
    await Promise.all([sound(peer), waitForRemoteMic(peer, true)]);
    assert.ok(await listener.evaluate(() => window.captureRequests > 0));
    console.log(
      "PASS: received audio without opening the microphone, then enabled it and transmitted",
    );
    await switchRooms(listener, peer);
  } finally {
    await listener.close();
  }
}

async function reconnect(page) {
  const before = await page.evaluate(() => window.signals.length);
  assert.ok(before > 0);
  await page.context().setOffline(true);
  try {
    await page.evaluate(() =>
      window.signals.forEach((socket) => socket.close()),
    );
    // Chrome sometimes needs more than 5 seconds to close a socket while offline.
    await page.getByText("Переподключение…").waitFor();
  } finally {
    await page.context().setOffline(false);
  }
  await page.waitForFunction(
    (count) =>
      window.signals.length > count &&
      window.signals.at(-1).readyState === WebSocket.OPEN,
    before,
  );
  await page.getByText("На связи").waitFor();
}

async function openAudioSettings(page) {
  await page.click(".server-toggle");
  await page.click("#audio-tab");
}

async function selectFakeDevice(page, selector) {
  const option = page
    .locator(
      selector +
        ' option:not([value=""]):not([value="communications"]):enabled',
    )
    .first();
  await option.waitFor({ state: "attached" });
  const id = await option.evaluate((item) => item.value);
  await page.selectOption(selector, id);
  return id;
}

async function pushToTalk(browser, peer) {
  const page = await client(browser, "Dana");
  const save = "dialog[open] button[type=submit]";
  async function checkMic(enabled) {
    await Promise.all([
      page.waitForSelector(`#mic-btn[aria-pressed="${enabled}"]`),
      waitForRemoteMic(peer, enabled),
    ]);
  }
  try {
    await openAudioSettings(page);
    assert.equal(await page.evaluate(() => window.captureRequests), 0);
    await page.evaluate(() => {
      window.denyMic = true;
    });
    await page.click("#test-input");
    await page.locator(".audio-panel [role=alert]").waitFor();
    assert.match(
      await page.locator(".audio-panel [role=alert]").innerText(),
      /Разрешите доступ/,
    );
    await page.evaluate(() => {
      window.denyMic = false;
    });
    await page.click("#test-input");
    await page.waitForSelector('#test-input[aria-pressed="true"]');
    await page.waitForFunction(() => window.lastCapture?.active);
    await page.waitForFunction(
      () =>
        Number(
          document.querySelector("[role=meter]").getAttribute("aria-valuenow"),
        ) > -55,
    );
    await page.click("#test-input");
    await page.waitForFunction(() => !window.lastCapture.active);
    await page.click("#mode-ptt");
    assert.equal(await page.inputValue("#talk-key"), "F8");
    await page.click(save);
    await page.waitForSelector(".talk-preview");
    await page.reload();
    await page.waitForSelector(".talk-preview");
    await page.fill("#name", "Dana");
    await page.fill("#room", room);
    assert.equal(await page.locator("#join-mic").count(), 0);

    const captures = await page.evaluate(() => window.captureRequests);
    await join(page);
    await Promise.all([sound(page), checkMic(false)]);
    assert.equal(
      await page.evaluate(() => window.captureRequests),
      captures,
      "PTT opened the mic on join",
    );
    // A grant after key-up must stop the new track without publishing it.
    await page.evaluate(() => {
      window.delayMic = true;
      window.lastCapture = null;
    });
    await page.keyboard.down("F8");
    await page.waitForFunction(() => !!window.grantMic);
    await page.keyboard.up("F8");
    await page.evaluate(() => window.grantMic());
    await page.waitForFunction(() => window.lastCapture?.active === false);
    await checkMic(false);

    await page.keyboard.down("F8");
    await Promise.all([checkMic(true), sound(peer)]);
    await page.keyboard.up("F8");
    await checkMic(false);

    await openAudioSettings(page);
    const input = await selectFakeDevice(page, "#input-device");
    const output = await selectFakeDevice(page, "#output-device");
    await page.click(save);
    await page.waitForFunction(
      (id) => document.querySelector("audio")?.sinkId === id,
      output,
    );
    await checkMic(false);
    await sound(page);

    await page.hover("#mic-btn");
    await page.mouse.down();
    await Promise.all([checkMic(true), sound(peer)]);
    assert.equal(
      await page.evaluate(
        () => window.lastCapture.getAudioTracks()[0].getSettings().deviceId,
      ),
      input,
    );
    await page.mouse.up();
    await checkMic(false);

    const afterSwitch = await page.evaluate(() => window.captureRequests);
    await reconnect(page);
    await Promise.all([sound(page), checkMic(false)]);
    assert.equal(
      await page.evaluate(() => window.captureRequests),
      afterSwitch,
      "Reconnection reopened the microphone",
    );
    await page.keyboard.down("F8");
    await checkMic(true);
    await reconnect(page);
    await checkMic(false);
    await page.keyboard.up("F8");
    console.log(
      "PASS: late permission, muted recovery and release of held PTT on reconnect",
    );
    await leave(page);
    await peer.waitForFunction(
      () => document.querySelectorAll("#participants li").length === 1,
    );
    console.log(
      "PASS: microphone test, keyboard and pointer push-to-talk, device changes while muted",
    );
  } finally {
    await page.close();
  }
}

async function voiceActivation(browser, peer) {
  const page = await client(browser, "Eve");
  const save = "dialog[open] button[type=submit]";
  const setLevel = (level) =>
    page.evaluate((value) => {
      window.micGain.gain.value = value;
    }, level);
  async function checkGate(active) {
    await page.waitForSelector('#mic-btn[aria-pressed="true"]');
    await page.waitForSelector(`#voice-activity[data-active="${active}"]`);
    const local = page.locator("#participants li:has(.self)");
    assert.equal(
      await local.evaluate((row) => row.classList.contains("speaking")),
      active,
      "The local avatar must match the voice gate",
    );
    await sound(peer, active);
  }
  try {
    // A continuous sine at gain 0.006 is about -47 dBFS RMS, audible when the gate opens.
    await page.evaluate(() => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0.006;
      tone.connect(gain);
      tone.start();
      window.micGain = gain;
      window.syntheticCapture = async () => {
        await context.resume();
        const output = context.createMediaStreamDestination();
        gain.connect(output);
        output.stream.oninactive = () => gain.disconnect(output);
        return output.stream;
      };
    });
    await openAudioSettings(page);
    await page.click("#mode-voice");
    assert.equal(await page.inputValue("#voice-threshold"), "-38");
    await page.click(save);
    if ((await page.getAttribute("#join-mic", "aria-pressed")) === "true")
      await page.click("#join-mic");
    await join(page);
    await Promise.all([sound(page), waitForRemoteMic(peer, false)]);
    assert.equal(
      await page.evaluate(() => window.captureRequests),
      0,
      "Voice mode captured on muted join",
    );

    await page.click("#mic-btn");
    await checkGate(false);
    await setLevel(0.18);
    await checkGate(true);
    await setLevel(0);
    await checkGate(false);
    await setLevel(0.006);
    await checkGate(false);
    await reconnect(page);
    await checkGate(false);

    // Lower the threshold without changing the quiet tone or reopening the microphone.
    const captures = await page.evaluate(() => window.captureRequests);
    await openAudioSettings(page);
    await page.fill("#voice-threshold", "-55");
    await page.click(save);
    await checkGate(true);
    assert.equal(
      await page.evaluate(() => window.captureRequests),
      captures,
      "Threshold change reopened the mic",
    );

    await page.click("#mic-btn");
    await waitForRemoteMic(peer, false);
    await setLevel(0.18);
    await sound(peer, false);
    await page.waitForSelector('#mic-btn[aria-pressed="false"]');
    await page.click("#mic-btn");
    await checkGate(true);
    await page.click("#deaf-btn");
    await Promise.all([volume(page, 0), waitForRemoteMic(peer, false)]);
    await page.click("#deaf-btn");
    await Promise.all([volume(page, 1), sound(peer, false)]);
    await page.waitForSelector('#mic-btn[aria-pressed="false"]');
    await waitForRemoteMic(peer, false);
    await leave(page);
    await peer.waitForFunction(
      () => document.querySelectorAll("#participants li").length === 1,
    );
    console.log(
      "PASS: voice activation, live sensitivity, muted join, manual mute and playback recovery",
    );
  } finally {
    await page.close();
  }
}

async function retryBlockedPlayback(page) {
  await page.evaluate(() => {
    window.blockPlayback = true;
  });
  await join(page);
  const retry = page.getByRole("button", { name: "Запустить звук" });
  await retry.waitFor();
  const count = await page.evaluate(() => window.captureRequests);
  assert.equal(
    await page.locator("#mic-btn").getAttribute("aria-pressed"),
    "true",
  );
  await page.evaluate(() => {
    window.blockPlayback = false;
  });
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.captureRequests), count);
}

async function test(browser, desktop) {
  const a = await client(browser, "Alice");
  const b = desktop || (await client(browser, "Bob"));
  if (!desktop) {
    // The built-in tone of Chrome is so loud that the limiter would hide the amplification.
    await b.evaluate(() => {
      window.syntheticCapture = async () => {
        const context = new AudioContext();
        await context.resume();
        const tone = context.createOscillator();
        const gain = context.createGain();
        gain.gain.value = 0.18;
        const output = context.createMediaStreamDestination();
        tone.connect(gain).connect(output);
        tone.start();
        output.stream.oninactive = () => context.close();
        return output.stream;
      };
    });
  }
  if (desktop) {
    await b.fill("#name", "Bob");
    await b.fill("#room", room);
  }
  await join(a);
  await heard(a, "joined");
  await join(b);
  await heard(a, "joined");
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: audio received in both directions");

  await a.click("#mic-btn");
  await waitForRemoteMic(b, false);
  await a.click("#mic-btn");
  await waitForRemoteMic(b, true);
  const setVolume = async (percent) => {
    const participant = a.locator(remote);
    await participant.locator(".participant-button").click();
    const dialog = participant.locator("dialog");
    await dialog.getByRole("slider").fill(String(percent));
    if (process.env.DADIS_TEST_SCREENSHOTS && percent > 100)
      await a.screenshot({
        path: process.env.DADIS_TEST_SCREENSHOTS + "/volume.png",
      });
    await a.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  };
  await setVolume(200);
  await volume(a, 0);
  const gain = await amplification(a);
  assert.ok(gain > 1.8 && gain < 2.2, `Expected a double volume, got ${gain}`);
  await setVolume(35);
  await volume(a, 0.35);
  await a.click("#deaf-btn");
  await volume(a, 0);
  console.log("PASS: mute, unmute, individual volume and deafen");

  await leave(a);
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  await retryBlockedPlayback(a);
  await volume(a, 0.35);
  await setVolume(100);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: amplified to 200% and remembered the volume of a person");
  console.log(
    "PASS: rejoined after deafen, retried blocked playback without reopening the microphone",
  );
  await leave(a);
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  await a.evaluate(() => {
    window.denyMic = true;
  });
  await a.click(submit);
  await a.waitForSelector("#status.error");
  assert.match(await a.locator("#status").innerText(), /доступ к микрофону/);
  await a.waitForSelector(submit + ":enabled");
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  await a.evaluate(() => {
    window.denyMic = false;
  });
  await join(a);
  await Promise.all([sound(a), sound(b)]);
  console.log("PASS: microphone denied, then rejoined with working audio");

  await a.evaluate(() => {
    window.notes = [];
  });
  await reconnect(a);
  await Promise.all([sound(a), sound(b)]);
  await a.waitForTimeout(1000);
  assert.deepEqual(await a.evaluate(() => window.notes), []);
  console.log(
    "PASS: signaling reconnected and audio received after simulated outage",
  );

  await leave(a);
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  await heard(a, "left");
  await join(a);
  await heard(a, "joined");
  await sound(a);
  await leave(b);
  await heard(a, "left");
  await join(b);
  await heard(a, "joined");
  await leave(a);
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  console.log(
    "PASS: heard the user and another person join and leave, but no reconnect",
  );
  await joinMuted(browser, b);
  await pushToTalk(browser, b);
  await voiceActivation(browser, b);
  await leave(b);
  console.log("PASS: both clients disconnected cleanly");
}

const browser = await launchBrowser([
  "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream",
]);
try {
  await cancelPendingJoin(browser);
  if (process.argv.includes("--desktop")) {
    await withDesktop(url.origin, (page) => test(browser, page));
  } else {
    await test(browser);
  }
} finally {
  await browser.close();
}
