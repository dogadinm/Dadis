import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export const file = new URL("../../.env.cloudflare", import.meta.url);

export function readConfig() {
  const values = parseEnv(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const { REALTIME_SFU_APP_ID, REALTIME_SFU_APP_SECRET, DADIS_INVITE_KEY } =
    values;
  if (
    !/^[\w-]{1,128}$/.test(REALTIME_SFU_APP_ID || "") ||
    !/^\S+$/.test(REALTIME_SFU_APP_SECRET || "") ||
    !/^[a-f0-9]{64}$/.test(DADIS_INVITE_KEY || "") ||
    Object.keys(values).length !== 3
  ) {
    throw new Error(
      "Проверьте три переменные в server/.env.cloudflare и выполните npm run setup.",
    );
  }
  return values;
}
