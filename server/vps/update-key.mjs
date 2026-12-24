// The key that signs new versions of Dadis. The app installs only what is signed with it,
// so the key stays on this computer, in server/.env.vps, and never goes to the server.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readValues, saveValues } from "./config.mjs";

const client = fileURLToPath(new URL("../../client/", import.meta.url));

export function createKey() {
  const folder = mkdtempSync(path.join(tmpdir(), "dadis-key-"));
  try {
    const file = path.join(folder, "key");
    execFileSync(
      process.execPath,
      [
        "node_modules/@tauri-apps/cli/tauri.js",
        "signer",
        "generate",
        "--ci",
        "--write-keys",
        file,
      ],
      { cwd: client, stdio: ["ignore", "ignore", "inherit"] },
    );
    const read = (name) => readFileSync(name, "utf8").trim();
    return { secret: read(file), public: read(file + ".pub") };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// The same key for every version. Created with the first one.
export function updateKey() {
  const values = readValues();
  if (!values.DADIS_UPDATE_KEY || !values.DADIS_UPDATE_PUBLIC_KEY) {
    const key = createKey();
    values.DADIS_UPDATE_KEY = key.secret;
    values.DADIS_UPDATE_PUBLIC_KEY = key.public;
    saveValues(values);
    console.log(
      "Создан ключ подписи обновлений. Сохраните копию server/.env.vps в надёжном месте:\n" +
        "без него друзья не смогут обновиться сами.",
    );
  }
  return {
    secret: values.DADIS_UPDATE_KEY,
    public: values.DADIS_UPDATE_PUBLIC_KEY,
  };
}
