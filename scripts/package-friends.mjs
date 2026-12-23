// Build Dadis.exe for friends: node scripts/package-friends.mjs cloudflare|vps
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import * as cloudflare from "../server/cloudflare/tools/config.mjs";
import * as vps from "../server/vps/config.mjs";

const root = new URL("../", import.meta.url);

// The server that the build connects to, and the values that must never get into it.
const servers = {
  cloudflare() {
    const address = readFileSync(new URL("client/worker.txt", root), "utf8");
    const config = cloudflare.readConfig({ requireLobby: true });
    return {
      origin: new URL(address.trim()).origin,
      code: config.DADIS_LOBBY_KEY,
      secrets: [config.DADIS_INVITE_KEY, config.REALTIME_SFU_APP_SECRET],
      // Keep the shareable binary separate from local and test builds in target/release.
      folder: "target/friends/",
    };
  },
  vps() {
    const config = vps.readConfig();
    return {
      origin: "https://" + config.DADIS_HOST,
      code: config.DADIS_LOBBY_KEY,
      secrets: [config.LIVEKIT_API_SECRET],
      folder: "target/friends-vps/",
    };
  },
};

const kind = process.argv[2];
if (!Object.hasOwn(servers, kind))
  throw new Error("Укажите cloudflare или vps.");
const { origin, code, secrets, folder } = servers[kind]();

// client/src-tauri/build.rs reads the same settings and embeds the address and the code.
execFileSync(
  process.execPath,
  ["node_modules/@tauri-apps/cli/tauri.js", "build", "--no-bundle"],
  {
    cwd: new URL("client/", root),
    env: { ...process.env, DADIS_SERVER_KIND: kind },
    stdio: "inherit",
  },
);

const source = new URL("target/release/Dadis.exe", root);
const exe = readFileSync(source);
const assets = new URL("client/dist/assets/", root);
const scripts = readdirSync(assets)
  .filter((name) => name.endsWith(".js"))
  .map((name) => readFileSync(new URL(name, assets)));

if (!exe.includes(code) || !exe.includes(origin)) {
  throw new Error(
    "Проверьте адрес сервера, ключ лобби и переменные сборки Dadis.",
  );
}
if (
  secrets.some((value) => exe.includes(value)) ||
  scripts.some((script) =>
    [origin, code, ...secrets].some((value) => script.includes(value)),
  )
) {
  throw new Error("В сборке обнаружены закрытые данные. Не отправляйте её.");
}

mkdirSync(new URL(folder, root), { recursive: true });
copyFileSync(source, new URL(folder + "Dadis.exe", root));
console.log(`Готово. Для друзей используйте ${folder}Dadis.exe`);
