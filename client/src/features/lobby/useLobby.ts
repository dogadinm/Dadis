import { useMemo, useSyncExternalStore } from "react";
import type { Lobby } from "./Lobby";

const noState = () => undefined;
const noSubscription = () => noState;

// The lobby of the given server with its latest snapshot. Local servers have no lobby.
export function useLobby(
  createLobby: ((server: string) => Lobby | undefined) | undefined,
  server: string,
) {
  const lobby = useMemo(() => createLobby?.(server), [createLobby, server]);
  const state = useSyncExternalStore(lobby?.subscribe ?? noSubscription, lobby?.getSnapshot ?? noState);
  return { lobby, state };
}
