import { normalizeServerUrl, socketUrl } from "../../shared/serverUrl";
import { hasControlCharacters, trimJoinValue, validateJoin } from "../../shared/validation";
import { VoiceError, type RoomAccess, type RoomAccessProvider } from "../../voice";
import { isVoiceToken } from "./accessCodes";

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
    if (hasControlCharacters(input.room + input.name)) throw new VoiceError("invalidInput");
    const token = invitation?.trim();
    if (!token || !isVoiceToken(token)) throw new VoiceError("accessDenied");

    return { ...input, url: socketUrl(this.origin, "/v1/voice", input), token };
  }
}
