// The code shared by all friends. It travels in a header, never in a URL.
// The server checks the same format in server/core/src/access/lobby_key.rs.
const lobbyCode = /^[A-Za-z0-9_-]{16,64}$/;

// It allows a new account or a new computer.
export function lobbyToken(code: string) {
  return lobbyCode.test(code) ? "l1." + code : undefined;
}
