import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export const file = new URL("../../.env.cloudflare", import.meta.url);

export function readValues() {
  return parseEnv(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

// The values that are safe to deploy or to sign invitations with.
export function readConfig({ requireLobby = false } = {}) {
  const values = readValues();
  const {
    REALTIME_SFU_APP_ID,
    REALTIME_SFU_APP_SECRET,
    DADIS_INVITE_KEY,
    DADIS_LOBBY_KEY,
  } = values;
  if (
    !/^[\w-]{1,128}$/.test(REALTIME_SFU_APP_ID || "") ||
    !/^\S+$/.test(REALTIME_SFU_APP_SECRET || "") ||
    !/^[a-f0-9]{64}$/.test(DADIS_INVITE_KEY || "") ||
    ((requireLobby || DADIS_LOBBY_KEY !== undefined) &&
      (!/^[A-Za-z0-9_-]{16,64}$/.test(DADIS_LOBBY_KEY ?? "") ||
        [REALTIME_SFU_APP_SECRET, DADIS_INVITE_KEY].includes(
          DADIS_LOBBY_KEY,
        ))) ||
    Object.keys(values).length !== (DADIS_LOBBY_KEY === undefined ? 3 : 4)
  ) {
    throw new Error(
      "Проверьте переменные в server/.env.cloudflare и выполните npm run setup.",
    );
  }
  return values;
}
