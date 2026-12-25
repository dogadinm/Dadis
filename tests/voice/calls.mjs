// Test calls in the groups. run.mjs starts the server and LiveKit for it.
import assert from "node:assert/strict";
import { withDesktop } from "./support/desktop.mjs";
import { dropFromCall } from "./support/livekit.mjs";
import {
  amplification,
  remote,
  sound,
  volume,
  waitForRemoteMic,
} from "./support/media.mjs";
import {
  createAccount,
  createGroup,
  groupButton,
  join,
  leave,
  screenshot,
  signIn,
} from "./support/people.mjs";
import { serveClient } from "./support/web-client.mjs";

const room = "Друзья";
const otherRoom = "Соседи";
// Of the browser client.
let url;

// `app` is the page inside Dadis.exe. Without one a browser page opens.
async function client(browser, name, app) {
  const page = app ?? (await browser.newPage());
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
  if (app) await page.reload();
  else await page.goto(url);
  const key = await createAccount(page, name);
  return { page, key };
}

// Wait for the two notes about a person or the user, up for joining and down for leaving.
async function heard(page, sound) {
  await page.waitForFunction(() => window.notes.length >= 2);
  const notes = await page.evaluate(() => window.notes.splice(0));
  assert.equal(notes.length, 2, "Expected one sound, got notes " + notes);
  assert.equal(notes[0] < notes[1] ? "joined" : "left", sound);
}

async function cancelPendingJoin(browser) {
  const { page } = await client(browser, "Cancel");
  try {
    await createGroup(page, room);
    await createGroup(page, otherRoom);
    // Hold a valid response until the user cancels the pending join.
    const token = "**/api/token*";
    const pending = Promise.withResolvers();
    await page.route(token, (route) => pending.resolve(route), { times: 1 });
    const [request] = await Promise.all([
      page.waitForRequest(token),
      groupButton(page, room).click(),
    ]);
    const route = await pending.promise;
    const response = await route.fetch({ timeout: 5000 });
    assert.ok(response.ok(), "Expected valid group credentials");
    // Require cancellation before the normal 10-second fetch timeout.
    await Promise.all([
      page.waitForEvent("requestfailed", {
        predicate: (r) => r === request,
        timeout: 5000,
      }),
      page.click("#cancel-join").then(() => route.fulfill({ response })),
    ]);

    await page.waitForSelector("#cancel-join", { state: "detached" });
    assert.ok(await groupButton(page, room).isEnabled());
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

async function switchGroups(page, peer) {
  await page.click("#mic-btn");
  await waitForRemoteMic(peer, false);
  const captures = await page.evaluate(() => window.captureRequests);
  await page.click(".server-toggle");
  await page.getByRole("button", { name: "Мята" }).click();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await sound(page);
  await waitForRemoteMic(peer, false);

  await groupButton(page, otherRoom).click();
  await page.waitForFunction(
    (name) =>
      document.querySelector("#call-panel #room-title")?.textContent === name,
    otherRoom,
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
  await page.waitForSelector("#account-entry");
  assert.equal(await page.locator(".app").getAttribute("data-accent"), "mint");
  console.log(
    "PASS: settings kept the call, another group kept the microphone muted",
  );
}

async function switchMicByKey(page, peer) {
  await openAudioSettings(page);
  await page.selectOption("#mute-key", "F9");
  await page.click("dialog[open] button[type=submit]");
  await page.waitForSelector("dialog[open]", { state: "detached" });
  await page.evaluate(() => {
    window.notes = [];
  });
  for (const enabled of [false, true]) {
    await page.keyboard.press("F9");
    await Promise.all([
      page.waitForSelector(`#mic-btn[aria-pressed="${enabled}"]`),
      waitForRemoteMic(peer, enabled),
    ]);
  }
  await page.waitForFunction(() => window.notes.length === 2);
  const [off, on] = await page.evaluate(() => window.notes);
  assert.ok(off < on, "Expected a lower sound for a muted microphone");
  console.log("PASS: switched the microphone with a key and heard the result");
}

async function joinMuted(browser, peer) {
  const { page: listener } = await client(browser, "Carol");
  try {
    const mic = listener.locator("#join-mic");
    assert.equal(await mic.getAttribute("aria-pressed"), "true");
    await mic.click();
    assert.equal(await mic.getAttribute("aria-pressed"), "false");
    await join(listener, room);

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
    await switchMicByKey(listener, peer);
    await switchGroups(listener, peer);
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

// The SDK does not restore a call that the server has ended. Dadis must join again by itself.
async function fallOut(page, name) {
  await Promise.all([
    page.getByText("Переподключение…").waitFor(),
    dropFromCall(name),
  ]);
  await page.getByText("На связи").waitFor();
}

async function returnToCall(page, peer, name) {
  await page.evaluate(() => {
    window.notes = [];
  });
  await fallOut(page, name);
  await page.waitForSelector('#mic-btn[aria-pressed="true"]:enabled');
  await Promise.all([sound(page), sound(peer), waitForRemoteMic(peer, true)]);
  const [first, second, third, fourth, ...more] = await page.evaluate(
    () => window.notes,
  );
  assert.ok(first > second && third < fourth, "Expected to leave and to join");
  assert.deepEqual(more, []);

  await page.click("#mic-btn");
  await waitForRemoteMic(peer, false);
  const captures = await page.evaluate(() => window.captureRequests);
  await fallOut(page, name);
  await Promise.all([sound(page), waitForRemoteMic(peer, false)]);
  assert.equal(await page.getAttribute("#mic-btn", "aria-pressed"), "false");
  // Without the microphone there is nothing to send, not even silence.
  assert.equal(await peer.locator("audio").count(), 0);
  assert.equal(
    await page.evaluate(() => window.captureRequests),
    captures,
    "A muted microphone was opened on return",
  );
  await page.click("#mic-btn");
  await Promise.all([sound(peer), waitForRemoteMic(peer, true)]);
  console.log(
    "PASS: returned to an ended call by itself, with an open and with a muted microphone",
  );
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
  const { page, key } = await client(browser, "Dana");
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
    const hint = page.getByText("Чтобы говорить, удерживайте F8");
    await hint.waitFor();
    await page.reload();
    // The browser forgets the account but not the settings.
    await signIn(page, key);
    await hint.waitFor();
    assert.equal(await page.locator("#join-mic").count(), 0);

    const captures = await page.evaluate(() => window.captureRequests);
    await join(page, room);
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

    // A player holds Shift to run, and may have left the settings open.
    await openAudioSettings(page);
    await page.keyboard.down("Shift");
    await page.keyboard.down("F8");
    await Promise.all([checkMic(true), sound(peer)]);
    await page.keyboard.up("F8");
    await page.keyboard.up("Shift");
    await checkMic(false);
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
  const { page } = await client(browser, "Eve");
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
    await join(page, room);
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
    await fallOut(page, "Eve");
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
  await join(page, room);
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

async function testPair(browser, app) {
  const { page: a } = await client(browser, "Alice");
  const { page: b } = await client(browser, "Bob", app);
  // Never open a physical microphone in Dadis.exe. The built-in tone of Chrome is so loud that
  // the limiter would hide the amplification.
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
  await join(a, room);
  await heard(a, "joined");
  await join(b, room);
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
    if (percent > 100) await screenshot(a, "volume");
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
  // Deafen also muted the microphone, and the lobby keeps that choice.
  assert.equal(
    await a.locator("#join-mic").getAttribute("aria-pressed"),
    "false",
  );
  await a.click("#join-mic");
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
  await groupButton(a, room).click();
  await a.waitForSelector("#status.error");
  assert.match(await a.locator("#status").innerText(), /доступ к микрофону/);
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  await a.evaluate(() => {
    window.denyMic = false;
  });
  await join(a, room);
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
  await returnToCall(b, a, "Bob");
  await a.evaluate(() => {
    window.notes = [];
  });

  await leave(a);
  await b.waitForFunction(
    () => document.querySelectorAll("#participants li").length === 1,
  );
  await heard(a, "left");
  await join(a, room);
  await heard(a, "joined");
  await sound(a);
  await leave(b);
  await heard(a, "left");
  await join(b, room);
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

export async function testCalls({ browser, origin, lobbyCode, desktop }) {
  const unexpected = [];
  const web = await serveClient(origin, lobbyCode, (file) =>
    unexpected.push(file),
  );
  url = web.url;
  try {
    await cancelPendingJoin(browser);
    if (desktop)
      await withDesktop(origin, lobbyCode, (app) => testPair(browser, app));
    else await testPair(browser);
    assert.deepEqual(unexpected, []);
  } finally {
    web.close();
  }
}
