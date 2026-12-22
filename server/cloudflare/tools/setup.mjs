import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import { file, readConfig } from "./config.mjs";

if (process.argv.includes("--check")) {
  readConfig();
} else {
  if (!existsSync(file)) {
    writeFileSync(file, "REALTIME_SFU_APP_ID=\nREALTIME_SFU_APP_SECRET=\n", {
      flag: "wx",
      mode: 0o600,
    });
  }
  const values = parseEnv(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!Object.hasOwn(values, "DADIS_INVITE_KEY")) {
    appendFileSync(
      file,
      "\nDADIS_INVITE_KEY=" + randomBytes(32).toString("hex") + "\n",
    );
  }
  console.log(
    "Проверьте App ID и App Secret в server/.env.cloudflare. Сохраните файл в UTF-8.",
  );
}
