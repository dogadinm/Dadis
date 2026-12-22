import { createHmac } from "node:crypto";
import { readConfig } from "./config.mjs";

export function invite(room, key, expires) {
  const signature = createHmac("sha256", key)
    .update(JSON.stringify([room, expires]))
    .digest("base64url");
  return `v1.${expires}.${signature}`;
}

if (import.meta.main) {
  const room = process.argv[2]?.trim();
  if (!room || [...room].length > 64 || /[\u0000-\u001f]/.test(room)) {
    throw new Error(
      'Укажите комнату из 1–64 символов. npm run invite -- "Друзья"',
    );
  }
  const expires = Math.floor(Date.now() / 1000) + 86400;
  console.log(
    "Комната",
    room,
    "• вход до",
    new Date(expires * 1000).toISOString(),
  );
  console.log(invite(room, readConfig().DADIS_INVITE_KEY, expires));
}
