// Codes that open a Dadis server. They travel as a WebSocket subprotocol, never in a URL.
// The server checks the same formats in server/core/src/access.
const lobbyCode = /^[A-Za-z0-9_-]{16,64}$/;
const invitation = /^v1\.\d{10}\.[A-Za-z0-9_-]{43}$/;

// One shared code opens the lobby and the voice groups in it.
export function lobbyToken(code: string) {
  return lobbyCode.test(code) ? "l1." + code : undefined;
}

// A voice room opens with the lobby token or with a signed invitation to a direct room.
export function isVoiceToken(token: string) {
  return invitation.test(token) || (token.startsWith("l1.") && lobbyCode.test(token.slice(3)));
}
