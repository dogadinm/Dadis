import { readConfig } from "./config.mjs";

// Show only the shareable lobby code when the owner explicitly requests it.
console.log(readConfig().DADIS_LOBBY_KEY);
