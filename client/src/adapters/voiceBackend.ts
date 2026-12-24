import type { Account } from "../features/account/Account";
import type { Lobby } from "../features/lobby/Lobby";
import { isLocalHost, normalizeServerUrl } from "../shared/serverUrl";
import type { CreateVoiceEngine, RoomAccessProvider } from "../voice";

export interface VoiceBackend {
  // Shows the invitation field in the form for a room. A backend with a lobby has no such form,
  // so today only the tests turn it on.
  requiresInvitation: boolean;
  // Without accounts people enter a name and the lobby code each time.
  createAccount?(server: string): Account;
  createLobby?(server: string): Lobby;
  createAccess(server: string): RoomAccessProvider;
  createEngine: CreateVoiceEngine;
}

type Backends = Record<"cloudflare" | "livekit", VoiceBackend> & Record<string, VoiceBackend>;

// Resolve access and media together. A failed remote join must never switch providers.
export function voiceBackendSelector(backends: Backends, override?: string) {
  const configured = override?.trim() || "auto";
  if (configured !== "auto" && !Object.hasOwn(backends, configured)) {
    throw new Error("Unknown VITE_DADIS_VOICE_BACKEND");
  }
  return (server: string): VoiceBackend => {
    const { hostname } = new URL(normalizeServerUrl(server));
    const key = configured === "auto" ? (isLocalHost(hostname) ? "livekit" : "cloudflare") : configured;
    return backends[key];
  };
}
