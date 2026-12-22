// Runs the Worker built by "npm run check" on this computer. Tests replace the SFU.
import { readdirSync } from "node:fs";
import { convertV4MiniflareOptions } from "miniflare";

const dir = ".wrangler/check";

export function workerOptions({ limit = 30, bindings, ...options }) {
  return convertV4MiniflareOptions({
    cf: false,
    // Load the exact JS entry and the hashed Wasm sidecar emitted by Wrangler.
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
    ratelimits: {
      JOIN_LIMIT: { namespace_id: "50125", simple: { limit, period: 60 } },
    },
    bindings: {
      REALTIME_SFU_APP_ID: "test",
      REALTIME_SFU_APP_SECRET: "test",
      ...bindings,
    },
    ...options,
  });
}

// The shortest description of one audio track that the Worker accepts.
export const audioSdp = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\n";
