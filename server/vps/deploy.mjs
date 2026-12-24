// Build Dadis for Linux on this computer, copy it to the server and start it.
// Safe to repeat: groups, accounts and the certificate stay on the server.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readConfig } from "./config.mjs";
import { sshOptions } from "./ssh.mjs";
import { compilerEnv } from "./zig.mjs";

const root = new URL("../../", import.meta.url);
const target = "x86_64-unknown-linux-musl";

export async function buildServer() {
  const options = { cwd: root, stdio: "inherit", windowsHide: true };
  execFileSync("rustup", ["target", "add", target], options);
  execFileSync(
    "cargo",
    [
      "build",
      "--release",
      "--locked",
      "-p",
      "dadis-server",
      "--target",
      target,
    ],
    {
      ...options,
      // The linker that comes with Rust. A Linux toolchain is not needed.
      env: {
        ...process.env,
        ...(await compilerEnv()),
        CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER: "rust-lld",
      },
    },
  );
}

// Everything that install.sh expects next to itself.
export function prepare(config, folder) {
  mkdirSync(folder, { recursive: true });
  const write = (name, text) => writeFileSync(new URL(name, folder), text);
  const templates = new URL("system/", import.meta.url);
  for (const name of readdirSync(templates)) {
    const text = readFileSync(new URL(name, templates), "utf8");
    // Git may check these files out with Windows line endings.
    write(
      name,
      text
        .replaceAll("\r\n", "\n")
        .replaceAll("{{DADIS_HOST}}", config.DADIS_HOST),
    );
  }
  write(
    "server.env",
    [
      "LIVEKIT_URL=wss://" + config.DADIS_HOST,
      "LIVEKIT_API_KEY=" + config.LIVEKIT_API_KEY,
      "LIVEKIT_API_SECRET=" + config.LIVEKIT_API_SECRET,
      "DADIS_LOBBY_KEY=" + config.DADIS_LOBBY_KEY,
      "",
    ].join("\n"),
  );
  write(
    "livekit.env",
    `LIVEKIT_KEYS="${config.LIVEKIT_API_KEY}: ${config.LIVEKIT_API_SECRET}"\n`,
  );
  const binary = new URL(`target/${target}/release/dadis-server`, root);
  copyFileSync(binary, new URL("dadis-server", folder));
}

async function healthy(host) {
  // The first start also waits for a certificate.
  for (let i = 0; i < 30; i++) {
    try {
      const signal = AbortSignal.timeout(5000);
      const response = await fetch(`https://${host}/health`, { signal });
      if (response.ok) return true;
    } catch {
      // Not ready yet.
    }
    await delay(3000);
  }
  return false;
}

async function deploy() {
  const config = readConfig();
  await buildServer();
  const folder = new URL("target/vps/", root);
  const server = `${config.VPS_USER}@${config.VPS_ADDRESS}`;
  const options = sshOptions(config);
  const run = (program, args) =>
    execFileSync(program, [...options, ...args], { stdio: "inherit" });
  try {
    prepare(config, folder);
    run("ssh", [server, "rm -rf dadis-deploy && mkdir -m 700 dadis-deploy"]);
    const files = readdirSync(folder).map((name) =>
      fileURLToPath(new URL(name, folder)),
    );
    run("scp", ["-q", ...files, `${server}:dadis-deploy/`]);
    run("ssh", [
      server,
      "sudo bash dadis-deploy/install.sh; code=$?; rm -rf dadis-deploy; exit $code",
    ]);
  } finally {
    // The folder contains the keys of the server.
    rmSync(folder, { recursive: true, force: true });
  }
  if (!(await healthy(config.DADIS_HOST))) {
    throw new Error(
      `Сервер установлен, но https://${config.DADIS_HOST}/health не отвечает. ` +
        "Проверьте порты 80 и 443 в Security List и журнал: sudo journalctl -u caddy -n 50",
    );
  }
  console.log(`Готово: https://${config.DADIS_HOST}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await deploy();
