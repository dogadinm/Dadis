// Settings of the rented server. They live in server/.env.vps, which Git ignores.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { parseEnv } from "node:util";

export const file = new URL("../.env.vps", import.meta.url);

export function readValues() {
  if (!existsSync(file)) return {};
  return parseEnv(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

export function saveValues(values) {
  // Single quotes keep the backslashes of a Windows path.
  const lines = Object.entries(values).map(
    ([name, value]) => `${name}='${value}'\n`,
  );
  writeFileSync(file, lines.join(""), { mode: 0o600 });
}

const hostname = /^(?=.{4,253}$)([a-z\d]([a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,}$/;

// Every value also ends up in a configuration file on the server, so accept only plain ones.
export function readConfig() {
  const values = readValues();
  const valid =
    isIPv4(values.VPS_ADDRESS ?? "") &&
    /^[a-z][a-z\d-]*$/.test(values.VPS_USER ?? "") &&
    existsSync(values.VPS_KEY ?? "") &&
    hostname.test(values.DADIS_HOST ?? "") &&
    /^[\w-]{8,64}$/.test(values.LIVEKIT_API_KEY ?? "") &&
    /^[\w-]{32,128}$/.test(values.LIVEKIT_API_SECRET ?? "") &&
    /^[\w-]{16,64}$/.test(values.DADIS_LOBBY_KEY ?? "") &&
    values.DADIS_LOBBY_KEY !== values.LIVEKIT_API_SECRET;
  if (!valid) {
    throw new Error(
      "Проверьте server/.env.vps или повторите npm --prefix server/vps run setup.",
    );
  }
  return values;
}
