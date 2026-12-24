// Build Dadis for friends: node scripts/package-friends.mjs cloudflare|vps
// Cloudflare gets a single Dadis.exe. An own server gets an installer that can update itself.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as cloudflare from "../server/cloudflare/tools/config.mjs";
import * as vps from "../server/vps/config.mjs";
import { updateKey } from "../server/vps/update-key.mjs";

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
    const key = updateKey();
    return {
      origin: "https://" + config.DADIS_HOST,
      code: config.DADIS_LOBBY_KEY,
      secrets: [config.LIVEKIT_API_SECRET, key.secret],
      folder: "target/friends-vps/",
      key,
    };
  },
};

// Settings of Tauri for an app that updates itself, on top of tauri.conf.json.
export function installerSettings(origin, publicKey) {
  return {
    bundle: { active: true, targets: ["nsis"], createUpdaterArtifacts: true },
    plugins: {
      updater: {
        endpoints: [origin + "/v1/updates/latest.json"],
        pubkey: publicKey,
      },
    },
  };
}

// The installer signed for the given version, as Tauri has just built it.
export function builtInstaller(version, product = "Dadis") {
  const file = fileURLToPath(
    new URL(
      `target/release/bundle/nsis/${product}_${version}_x64-setup.exe`,
      root,
    ),
  );
  return { installer: file, signature: readFileSync(file + ".sig", "utf8") };
}

export function packageForFriends(kind) {
  if (!Object.hasOwn(servers, kind))
    throw new Error("Укажите cloudflare или vps.");
  const { origin, code, secrets, folder, key } = servers[kind]();

  // client/src-tauri/build.rs reads the same settings and embeds the address and the code.
  const settings = key && JSON.stringify(installerSettings(origin, key.public));
  execFileSync(
    process.execPath,
    [
      "node_modules/@tauri-apps/cli/tauri.js",
      "build",
      ...(settings ? ["--ci", "--config", settings] : ["--no-bundle"]),
    ],
    {
      cwd: new URL("client/", root),
      env: {
        ...process.env,
        DADIS_SERVER_KIND: kind,
        ...(key && {
          TAURI_SIGNING_PRIVATE_KEY: key.secret,
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
        }),
      },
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
  if (!key) {
    copyFileSync(source, new URL(folder + "Dadis.exe", root));
    console.log(`Готово. Для друзей используйте ${folder}Dadis.exe`);
    return;
  }
  const { version } = JSON.parse(
    readFileSync(new URL("client/package.json", root), "utf8"),
  );
  const built = builtInstaller(version);
  copyFileSync(built.installer, new URL(folder + "Dadis-setup.exe", root));
  console.log(
    `Готово. Новым друзьям отправьте ${folder}Dadis-setup.exe, версия ${version}.`,
  );
  return built;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  packageForFriends(process.argv[2]);
