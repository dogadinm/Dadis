import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { readConfig } from "../server/cloudflare/tools/config.mjs";

// Keep the shareable binary separate from local and test builds in target/release.
const root = new URL("../", import.meta.url);
const source = new URL("target/release/Dadis.exe", root);
const exe = readFileSync(source);
const origin = new URL(readFileSync(new URL("client/worker.txt", root), "utf8").trim()).origin;
const config = readConfig({ requireLobby: true });
const code = config.DADIS_LOBBY_KEY;
const privateValues = [config.DADIS_INVITE_KEY, config.REALTIME_SFU_APP_SECRET];
const assets = new URL("client/dist/assets/", root);
const scripts = readdirSync(assets)
  .filter((name) => name.endsWith(".js"))
  .map((name) => readFileSync(new URL(name, assets)));

if (!exe.includes(code) || !exe.includes(origin)) {
  throw new Error(
    "Проверьте адрес Worker, ключ лобби и переменные сборки Dadis.",
  );
}
if (
  privateValues.some((value) => exe.includes(value)) ||
  scripts.some((script) =>
    [origin, code, ...privateValues].some((value) => script.includes(value)),
  )
) {
  throw new Error("В сборке обнаружены закрытые данные. Не отправляйте её.");
}

const folder = new URL("target/friends/", root);
mkdirSync(folder, { recursive: true });
copyFileSync(source, new URL("Dadis.exe", folder));
console.log("Готово. Для друзей используйте target/friends/Dadis.exe");
