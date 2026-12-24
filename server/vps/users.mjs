// Accounts on the server: npm run users, or npm run new-key -- "Name"
import { execFileSync } from "node:child_process";
import { readConfig } from "./config.mjs";
import { sshOptions } from "./ssh.mjs";

const [command, ...words] = process.argv.slice(2);
const name = words.join(" ").trim();
if (command === "new-key" && !name) {
  console.error(
    'Укажите имя: npm.cmd --prefix server/vps run new-key -- "Вася"',
  );
  process.exit(1);
}

const config = readConfig();
try {
  const answer = execFileSync(
    "ssh",
    [
      ...sshOptions(config),
      `${config.VPS_USER}@${config.VPS_ADDRESS}`,
      `sudo DADIS_DATA_DIR=/var/lib/dadis dadis-server ${command}`,
    ],
    // The name travels as input, so neither shell on the way can change or run it.
    {
      input: name + "\n",
      encoding: "utf8",
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  if (command === "new-key") {
    console.log(`Новый ключ для «${name}»:\n\n${answer.trim()}\n`);
    console.log("Старый ключ больше не работает, все его компьютеры вышли.");
  } else {
    console.log(answer.trim());
  }
} catch {
  // The server or ssh has already printed the reason.
  process.exitCode = 1;
}
