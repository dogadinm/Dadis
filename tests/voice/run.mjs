// Tests of Dadis with a temporary local server and LiveKit:
// node run.mjs calls|lobby [--desktop]
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { testCalls } from "./calls.mjs";
import { testLobby } from "./lobby.mjs";
import { launchBrowser } from "./support/browser.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const lobbyCode = "local-lobby-".repeat(2);
const mediaPort = 7880;

const [name, ...options] = process.argv.slice(2);
const test = { calls: testCalls, lobby: testLobby }[name];
if (!test || options.some((option) => option !== "--desktop"))
  throw new Error("Usage: node run.mjs calls|lobby [--desktop]");

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function answers(url) {
  return fetch(url).then(
    ({ ok }) => ok,
    () => false,
  );
}

if (await answers(`http://127.0.0.1:${mediaPort}/`))
  throw new Error("Another LiveKit is running. Stop it and retry.");
execFileSync(
  "cargo",
  ["build", "--locked", "-p", "dadis-server", "--target-dir", "target"],
  { cwd: root, stdio: "inherit" },
);

const processes = [];
async function start(program, args, env, url) {
  const child = spawn(program, args, {
    cwd: data,
    env: { ...process.env, ...env },
    stdio: "ignore",
    windowsHide: true,
  });
  processes.push(child);
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    if (await answers(url)) return;
    await delay(200);
  }
  throw new Error(path.basename(program) + " did not start");
}

const target = path.join(root, "target");
const data = mkdtempSync(path.join(target, "server-test-"));
// Another port than the local server has, so its account in Windows stays.
const origin = `http://127.0.0.1:${await freePort()}`;
let browser;
try {
  await start(
    path.join(root, "tools/livekit/livekit-server.exe"),
    ["--dev", "--bind", "127.0.0.1", "--udp-port", "7882"],
    // As on the server, see server/vps/system/livekit.yaml.
    { LIVEKIT_CONFIG: "token_revocation: { enabled: true }" },
    `http://127.0.0.1:${mediaPort}/`,
  );
  await start(
    path.join(target, "debug/dadis-server.exe"),
    [],
    {
      DADIS_ENV: "development",
      LIVEKIT_URL: `ws://127.0.0.1:${mediaPort}`,
      LIVEKIT_API_KEY: "devkey",
      LIVEKIT_API_SECRET: "secret",
      DADIS_LOBBY_KEY: lobbyCode,
      DADIS_DATA_DIR: data,
      SERVER_ADDR: new URL(origin).host,
      WEB_DIR: "",
    },
    origin + "/health",
  );
  browser = await launchBrowser([
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ]);
  await test({
    browser,
    origin,
    lobbyCode,
    desktop: options.includes("--desktop"),
  });
} finally {
  await browser?.close();
  for (const child of processes) child.kill();
  await delay(300);
  await rm(data, { recursive: true, force: true, maxRetries: 5 });
}
