import { readConfig } from "./config.mjs";

// Show only the shareable lobby code when the owner explicitly requests it.
const { DADIS_LOBBY_KEY } = readConfig({ requireLobby: true });
console.log(DADIS_LOBBY_KEY);
