import { invoke, isTauri } from "@tauri-apps/api/core";
import { normalizeServerUrl } from "../../shared/serverUrl";

export interface PinnedServer {
  // Selects the voice backend in main.tsx.
  kind: "cloudflare" | "vps";
  url: string;
  lobbyCode: string;
}

// Local launchers set their own host. Packaged clients always use the trusted build origin.
// client/src-tauri/build.rs embeds the server under the same condition. Change both together.
function isPinnedBuild() {
  const mode = import.meta.env.VITE_DADIS_VOICE_BACKEND?.trim();
  return (
    isTauri() &&
    !import.meta.env.DEV &&
    !import.meta.env.VITE_DADIS_LOCAL_HOST &&
    !import.meta.env.VITE_DADIS_LOCAL_PORT &&
    (!mode || mode === "auto")
  );
}

// Dadis.exe for friends knows its server and lobby code since the build. Other builds have none.
// The code arrives through local IPC, and only the pinned server may receive it.
export async function loadPinnedServer(): Promise<PinnedServer | undefined> {
  if (!isPinnedBuild()) return undefined;
  const url = normalizeServerUrl(await invoke<string>("worker_url"));
  const lobbyCode = await invoke<string>("lobby_key", { server: url }).catch(() => "");
  const kind = (await invoke<string>("server_kind")) === "vps" ? "vps" : "cloudflare";
  return { kind, url, lobbyCode };
}
