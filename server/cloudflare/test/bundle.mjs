import { readdirSync } from "node:fs";

// Load the exact JS entry and the hashed Wasm sidecar emitted by Wrangler.
const dir = ".wrangler/check";
export const workerBundle = {
  modules: [
    { type: "ESModule", path: dir + "/index.js" },
    ...readdirSync(dir)
      .filter((name) => name.endsWith(".wasm"))
      .map((name) => ({ type: "CompiledWasm", path: dir + "/" + name })),
  ],
  compatibilityDate: "2026-06-01",
  durableObjects: {
    ROOMS: { className: "VoiceRoom", useSQLite: true },
    LOBBY: { className: "Lobby", useSQLite: true },
  },
};
