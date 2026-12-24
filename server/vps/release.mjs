// Build a new version of Dadis for friends and publish it on the server: npm run release
// Every installed Dadis finds it there and updates itself.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { packageForFriends } from "../../scripts/package-friends.mjs";
import { readConfig } from "./config.mjs";
import { sshOptions } from "./ssh.mjs";

const client = new URL("../../client/", import.meta.url);
const folder = "/var/lib/dadis/updates";

const numbers = (version) => {
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error(`Версия ${version} должна состоять из трёх чисел: 1.2.3`);
  return version.split(".").map(Number);
};

// The app installs only a greater version, so the number must grow with every release.
export function nextVersion(current, published) {
  const now = numbers(current);
  if (!published) return current;
  const last = numbers(published);
  const difference = now.map((n, i) => n - last[i]).find((n) => n !== 0) ?? 0;
  return difference > 0 ? current : `${last[0]}.${last[1]}.${last[2] + 1}`;
}

// package.json is the only source of the version, the lock file repeats it.
function setVersion(version) {
  for (const name of ["package.json", "package-lock.json"]) {
    const file = new URL(name, client);
    const text = readFileSync(file, "utf8");
    const data = JSON.parse(text);
    data.version = version;
    if (data.packages) data.packages[""].version = version;
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const updated = JSON.stringify(data, null, 2).replaceAll("\n", eol) + eol;
    if (updated !== text) writeFileSync(file, updated);
  }
}

async function publishedVersion(config) {
  const response = await fetch(
    `https://${config.DADIS_HOST}/v1/updates/latest.json`,
    {
      headers: { Authorization: "Bearer l1." + config.DADIS_LOBBY_KEY },
      signal: AbortSignal.timeout(15_000),
    },
  ).catch((cause) => {
    throw new Error(`https://${config.DADIS_HOST} не отвечает.`, { cause });
  });
  if (response.status === 204) return undefined;
  if (!response.ok) {
    throw new Error(
      `Сервер ответил ${response.status}. Сначала обновите его: npm.cmd --prefix server/vps run deploy`,
    );
  }
  return (await response.json()).version;
}

export function describe(host, version, installer, signature) {
  return {
    version,
    pub_date: new Date().toISOString(),
    url: `https://${host}/v1/updates/files/${basename(installer)}`,
    signature,
  };
}

function upload(config, installer, latest) {
  const server = `${config.VPS_USER}@${config.VPS_ADDRESS}`;
  const run = (program, args) =>
    execFileSync(program, [...sshOptions(config), ...args], {
      stdio: "inherit",
    });
  const name = basename(installer);
  run("ssh", [server, "rm -rf dadis-update && mkdir -m 700 dadis-update"]);
  run("scp", ["-q", installer, latest, `${server}:dadis-update/`]);
  // The description comes last: it must never point to a file that is not there yet.
  run("ssh", [
    server,
    [
      `sudo install -d -m 755 ${folder}`,
      `sudo install -m 644 dadis-update/${name} ${folder}/`,
      `sudo install -m 644 dadis-update/latest.json ${folder}/latest.new`,
      `sudo mv ${folder}/latest.new ${folder}/latest.json`,
      `sudo find ${folder} -name '*.exe' ! -name ${name} -delete`,
      "rm -rf dadis-update",
    ].join(" && "),
  ]);
}

async function release() {
  const config = readConfig();
  const published = await publishedVersion(config);
  const { version: current } = JSON.parse(
    readFileSync(new URL("package.json", client), "utf8"),
  );
  const version = nextVersion(current, published);
  setVersion(version);
  const { installer, signature } = packageForFriends("vps");
  const latest = fileURLToPath(
    new URL("../../target/friends-vps/latest.json", import.meta.url),
  );
  const description = describe(
    config.DADIS_HOST,
    version,
    installer,
    signature,
  );
  writeFileSync(latest, JSON.stringify(description, null, 2) + "\n");
  upload(config, installer, latest);
  if ((await publishedVersion(config)) !== version)
    throw new Error("Файлы скопированы, но сервер отдаёт другую версию.");
  console.log(
    `Готово: Dadis ${version} опубликован. Друзья получат его при следующем запуске.`,
  );
  if (version !== current)
    console.log(
      "Номер версии в client/package.json увеличен, закоммитьте его.",
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await release();
