// People and deleted groups on the server. docs/vps.md describes the commands.
import { execFileSync } from "node:child_process";
import { readConfig } from "./config.mjs";
import { sshOptions } from "./ssh.mjs";

const [command, ...words] = process.argv.slice(2);
// A name of a person may come without quotes. The names of groups need them to stay apart.
const names = command === "new-key" ? [words.join(" ")] : words;
const examples = {
  "new-key": 'new-key -- "Вася"',
  "restore-group":
    'restore-group -- "Друзья" или с новым названием "Друзья" "Старые друзья"',
};
if (examples[command] && !names[0]?.trim()) {
  console.error(
    "Укажите имя: npm.cmd --prefix server/vps run " + examples[command],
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
    // Names travel as input, so neither shell on the way can change or run it.
    {
      input: names.map((name) => name.trim() + "\n").join(""),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  if (command === "new-key") {
    console.log(`Новый ключ для «${names[0].trim()}»:\n\n${answer.trim()}\n`);
    console.log("Старый ключ больше не работает, все его компьютеры вышли.");
  } else if (command === "restore-group") {
    console.log(`Группа «${answer.trim()}» появится у всех в течение минуты.`);
  } else {
    console.log(answer.trim());
  }
} catch {
  // The server or ssh has already printed the reason.
  process.exitCode = 1;
}
