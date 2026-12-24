// Create server/.env.vps: npm run setup -- <IP> <private key file> [host name]
// Run it again to change the address. The generated keys stay the same.
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { readConfig, readValues, saveValues } from "./config.mjs";

const [address, key, host] = process.argv.slice(2);
if (!address || !key) {
  console.error(
    "Укажите IP сервера и полный путь к закрытому ключу SSH:\n" +
      'npm.cmd --prefix server/vps run setup -- 203.0.113.10 "C:\\Users\\me\\Downloads\\ssh-key.key"',
  );
  process.exit(1);
}

const random = (bytes) => randomBytes(bytes).toString("base64url");
saveValues({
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
});
const { DADIS_HOST } = readConfig();
console.log(`Готово: server/.env.vps. Адрес сервера: https://${DADIS_HOST}`);
