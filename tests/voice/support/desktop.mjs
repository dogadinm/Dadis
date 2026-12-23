// Exercise the packaged Windows app with an isolated, temporary WebView2 profile.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const root = path.resolve(import.meta.dirname, "../../..");
const target = path.join(root, "target");
const executable = path.join(target, "release", "Dadis.exe");

async function connect(app, profile) {
  const marker = path.join(profile, "EBWebView", "DevToolsActivePort");
  for (let i = 0; i < 120; i++) {
    if (app.exitCode !== null)
      throw new Error("Dadis exited during WebView2 startup");
    if (existsSync(marker)) {
      const [port, endpoint] = readFileSync(marker, "utf8").split(/\r?\n/);
      if (port && endpoint) {
        return chromium.connectOverCDP(`ws://127.0.0.1:${port}${endpoint}`, {
          timeout: 15000,
        });
      }
    }
    await delay(200);
  }
  throw new Error("WebView2 did not publish its test endpoint");
}

// Check that the app keeps the selected server, then select the tested one.
async function selectServer(page, origin) {
  page.setDefaultTimeout(15000);
  await page.waitForSelector("#name");
  if (!(await page.evaluate(() => window.isTauri && window.isSecureContext))) {
    throw new Error("Expected the packaged Dadis webview");
  }
  await page.click(".server-toggle");
  // A fresh profile already points to the local API, so persist a different origin.
  const alternate = new URL(await page.inputValue("#server-url"));
  alternate.port = alternate.port === "3001" ? "3002" : "3001";
  await page.fill("#server-url", "http://outside.test");
  await page.click("dialog button[type=submit]");
  await page.waitForSelector("dialog .error");
  await page.fill("#server-url", alternate.origin);
  await page.click("dialog button[type=submit]");
  await page.waitForSelector("dialog", { state: "hidden" });
  await page.reload();
  await page.click(".server-toggle");
  if ((await page.inputValue("#server-url")) !== alternate.origin) {
    throw new Error("Desktop API selection was not saved");
  }
  await page.fill("#server-url", origin);
  await page.click("dialog button[type=submit]");
  await page.waitForSelector("dialog", { state: "hidden" });

  // Never open a physical microphone. Send a tone through the real WebRTC session.
  await page.evaluate(() => {
    const context = new AudioContext();
    navigator.mediaDevices.getUserMedia = async () => {
      await context.resume();
      const tone = context.createOscillator();
      tone.frequency.value = 485;
      const gain = context.createGain();
      gain.gain.value = 0.18;
      const output = context.createMediaStreamDestination();
      tone.connect(gain).connect(output);
      tone.start();
      output.stream.oninactive = () => tone.stop();
      return output.stream;
    };
  });
}

// Dadis.exe with its server and lobby code embedded, as it is sent to friends.
export function buildFriendsApp(origin, lobbyCode, kind = "cloudflare") {
  execFileSync(
    process.execPath,
    ["node_modules/@tauri-apps/cli/tauri.js", "build", "--no-bundle"],
    {
      cwd: path.join(root, "client"),
      env: {
        ...process.env,
        VITE_DADIS_VOICE_BACKEND: "auto",
        VITE_DADIS_SERVER_URL: origin,
        DADIS_DESKTOP_LOBBY_KEY: lobbyCode,
        DADIS_SERVER_KIND: kind,
      },
      stdio: "inherit",
      windowsHide: true,
    },
  );
}

export async function withDesktop(origin, test, prepare = selectServer) {
  if (!existsSync(executable)) throw new Error("Build Dadis.exe first");
  const profile = mkdtempSync(path.join(target, "voice-test-"));
  const app = spawn(executable, [], {
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
        "--remote-debugging-port=0",
        "--use-fake-device-for-media-stream",
        "--mute-audio",
        "--autoplay-policy=no-user-gesture-required",
        process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS || "",
      ].join(" "),
    },
  });
  let desktop;
  try {
    await once(app, "spawn");
    desktop = await connect(app, profile);
    const context = desktop.contexts()[0];
    const page =
      context.pages()[0] ||
      (await context.waitForEvent("page", { timeout: 15000 }));
    // The window opens on about:blank. Reloading it there would cancel the app itself.
    await page.waitForURL("http://tauri.localhost/", { timeout: 15000 });
    await prepare(page, origin);
    console.log("PASS: Tauri window and saved settings");
    await test(page);
  } finally {
    await desktop?.close().catch(() => {});
    if (app.pid && app.exitCode === null) {
      const stopped = once(app, "exit");
      if (app.kill()) await stopped;
    }
    // Only delete the temporary profile created by this invocation under target.
    if (
      path.dirname(profile) === target &&
      path.basename(profile).startsWith("voice-test-")
    ) {
      // WebView2 subprocesses can hold profile files for a moment after the host exits.
      await delay(1200);
      await rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 150,
      });
    }
  }
}
