// Exercise the packaged Windows app with an isolated, temporary WebView2 profile.
import { execFileSync, spawn, spawnSync } from "node:child_process";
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

// Dadis.exe with its server and lobby code embedded, as it is sent to friends.
function buildApp(origin, lobbyCode) {
  execFileSync(
    process.execPath,
    ["node_modules/@tauri-apps/cli/tauri.js", "build", "--no-bundle"],
    {
      cwd: path.join(root, "client"),
      env: {
        ...process.env,
        VITE_DADIS_SERVER_URL: origin,
        DADIS_DESKTOP_LOBBY_KEY: lobbyCode,
      },
      stdio: "inherit",
      windowsHide: true,
    },
  );
}

export async function withDesktop(origin, lobbyCode, test) {
  buildApp(origin, lobbyCode);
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
    if (!(await page.evaluate(() => window.isTauri && window.isSecureContext)))
      throw new Error("Expected the packaged Dadis webview");
    await test(page);
  } finally {
    await desktop?.close().catch(() => {});
    if (app.pid && app.exitCode === null) {
      const stopped = once(app, "exit");
      if (app.kill()) await stopped;
    }
    // After a failure the account of the tested app would stay in the Credential Manager.
    if (process.platform === "win32")
      spawnSync("cmdkey", [`/delete:Dadis:${origin}`]);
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
