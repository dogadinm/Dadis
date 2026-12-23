// Create server/.env.vps: npm run setup -- <IP> <private key file> [host name]
// Run it again to change the address. The generated keys stay the same.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { file, readConfig, readValues } from "./config.mjs";

const [address, key, host] = process.argv.slice(2);
if (!address || !key) {
  console.error(
    "Укажите IP сервера и полный путь к закрытому ключу SSH:\n" +
      'npm.cmd --prefix server/vps run setup -- 203.0.113.10 "C:\\Users\\me\\Downloads\\ssh-key.key"',
  );
  process.exit(1);
}

const random = (bytes) => randomBytes(bytes).toString("base64url");
const values = {
  VPS_USER: "ubuntu",
  LIVEKIT_API_KEY: "dadis-" + randomBytes(6).toString("hex"),
  LIVEKIT_API_SECRET: random(36),
  DADIS_LOBBY_KEY: random(18),
  ...readValues(),
  VPS_ADDRESS: address,
  VPS_KEY: resolve(key),
  // sslip.io resolves this name to the address inside it, so no own domain is needed.
  DADIS_HOST: (
    host ?? address.replaceAll(".", "-") + ".sslip.io"
  ).toLowerCase(),
};
// Single quotes keep the backslashes of a Windows path.
const lines = Object.entries(values).map(
  ([name, value]) => `${name}='${value}'`,
);
writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
const { DADIS_HOST } = readConfig();
console.log(`Готово: server/.env.vps. Адрес сервера: https://${DADIS_HOST}`);
