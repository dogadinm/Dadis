import { invoke, isTauri } from "@tauri-apps/api/core";
import { normalizeServerUrl } from "../../shared/serverUrl";

export interface DadisServer {
  readonly url: string;
  // Allows to create an account. It travels only in headers.
  readonly lobbyCode: string;
}

// Same as in .env.example. Every server for friends has its own secret code.
const localLobbyCode = "local-lobby-code";

// Every build knows its only server. Dadis.exe gets it from the shell, where client/src-tauri/build.rs
// has embedded it. The browser and the development window use the server on this computer.
export async function findServer(): Promise<DadisServer> {
  if (isTauri() && !import.meta.env.DEV) {
    const url = normalizeServerUrl(await invoke<string>("server_url"));
    const lobbyCode = await invoke<string>("lobby_key", { server: url }).catch(() => "");
    return { url, lobbyCode };
  }
  const configured = import.meta.env.VITE_DADIS_SERVER_URL?.trim();
  const url = configured || (import.meta.env.DEV ? "http://127.0.0.1:3000" : window.location.origin);
  return {
    url: normalizeServerUrl(url),
    lobbyCode: import.meta.env.VITE_DADIS_LOBBY_CODE?.trim() || localLobbyCode,
  };
}
