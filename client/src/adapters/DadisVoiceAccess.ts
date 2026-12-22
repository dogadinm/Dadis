import { normalizeServerUrl } from "../shared/serverUrl";
import { trimJoinValue, validateJoin } from "../shared/validation";
import { VoiceError, type RoomAccess, type RoomAccessProvider } from "../voice";

// The server validates either group access or a signed direct invitation on upgrade.
export class DadisVoiceAccess implements RoomAccessProvider {
  private readonly origin: string;

  constructor(server: string) {
    this.origin = normalizeServerUrl(server);
  }

  async request(
    room: string,
    name: string,
    signal: AbortSignal,
    invitation?: string,
  ): Promise<RoomAccess> {
    signal.throwIfAborted();
    const input = { room: trimJoinValue(room), name: trimJoinValue(name) };
    const issue = validateJoin(input.room, input.name);
    if (issue) throw new VoiceError(issue);
    if (Array.from(input.room + input.name).some((c) => c.charCodeAt(0) < 32))
      throw new VoiceError("invalidInput");
    const token = invitation?.trim();
    if (!token || !/^(?:v1\.\d{10}\.[A-Za-z0-9_-]{43}|l1\.[A-Za-z0-9_-]{16,64})$/.test(token))
      throw new VoiceError("accessDenied");

    const url = new URL("/v1/voice", this.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams(input).toString();
    return { ...input, url: url.toString(), token };
  }
}
