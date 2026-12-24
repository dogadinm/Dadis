import { isLocalHost, normalizeServerUrl } from "../../shared/serverUrl";
import { trimJoinValue, validateJoin } from "../../shared/validation";
import { VoiceError, type RoomAccess, type RoomAccessProvider } from "../../voice";

const TOKEN_TIMEOUT_MS = 10_000;

function responseError(status: number) {
  if (status === 400 || status === 422) return new VoiceError("invalidInput", undefined, status);
  if (status === 401 || status === 403) return new VoiceError("accessDenied", undefined, status);
  return new VoiceError("server", undefined, status);
}

function parseCredentials(data: unknown, endpoint: URL) {
  if (
    !data ||
    typeof data !== "object" ||
    !("token" in data) ||
    typeof data.token !== "string" ||
    !data.token.trim() ||
    !("url" in data) ||
    typeof data.url !== "string"
  ) {
    throw new VoiceError("invalidResponse");
  }
  let media: URL;
  try {
    media = new URL(data.url);
  } catch {
    throw new VoiceError("invalidResponse");
  }
  const local = isLocalHost(endpoint.hostname) && isLocalHost(media.hostname);
  const allowed = media.protocol === "wss:" || (local && media.protocol === "ws:");
  if (!allowed || media.username || media.password || media.search || media.hash) {
    throw new VoiceError("invalidResponse");
  }
  return { token: data.token, url: data.url };
}

export class LiveKitVoiceAccess implements RoomAccessProvider {
  private readonly server: string;

  constructor(server: string) {
    this.server = normalizeServerUrl(server);
  }

  // A server with a lobby expects the access code of the account. The local server for development ignores it.
  async request(
    room: string,
    name: string,
    signal: AbortSignal,
    accessCode?: string,
  ): Promise<RoomAccess> {
    signal.throwIfAborted();
    const input = { room: trimJoinValue(room), name: trimJoinValue(name) };
    const issue = validateJoin(input.room, input.name);
    if (issue) throw new VoiceError(issue);

    const endpoint = new URL("/api/token", this.server);
    endpoint.search = new URLSearchParams(input).toString();
    const request = AbortSignal.any([signal, AbortSignal.timeout(TOKEN_TIMEOUT_MS)]);
    try {
      const response = await fetch(endpoint, {
        ...(accessCode && { headers: { Authorization: "Bearer " + accessCode } }),
        credentials: "omit",
        redirect: "error",
        signal: request,
      });
      if (!response.ok) throw responseError(response.status);
      const data: unknown = await response.json();
      request.throwIfAborted();
      return { ...input, ...parseCredentials(data, endpoint) };
    } catch (error) {
      // A user cancellation should not appear as a failed connection.
      signal.throwIfAborted();
      if (error instanceof VoiceError) throw error;
      if (error instanceof SyntaxError) throw new VoiceError("invalidResponse", error);
      throw new VoiceError("network", error);
    }
  }
}
