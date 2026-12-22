import { useEffect, useRef, useState } from "react";
import { isMicEnabled, type VoiceSession, type VoiceSessionState } from "../../voice";
import type { Group, Lobby, LobbySnapshot } from "./Lobby";

interface GroupCallOptions {
  lobby: Lobby;
  state: LobbySnapshot;
  session: VoiceSession;
  voice: VoiceSessionState;
  startMic: boolean;
  onStartMic: (enabled: boolean) => void;
  onJoin: (id: string, mic: boolean, token: string) => Promise<void>;
}

// Moves the participant between the silent lobby and the voice groups.
// The microphone choice made in one group carries over to the next.
export function useGroupCall({
  lobby,
  state,
  session,
  voice,
  startMic,
  onStartMic,
  onJoin,
}: GroupCallOptions) {
  const [target, setTarget] = useState<Group | null>(null);
  // Identifies the latest request. A newer one, or going home, cancels what is still pending.
  const transition = useRef<symbol | null>(null);
  const pending = voice.phase === "connecting" || voice.phase === "disconnecting";
  const online = state.phase === "online";
  const active = voice.call?.room ?? (pending ? target?.id : undefined);

  useEffect(
    () => () => {
      transition.current = null;
    },
    [lobby],
  );

  useEffect(() => {
    // A group can disappear while leaving the previous call or requesting a microphone.
    if (state.phase === "offline" || (online && active && !state.groups.some((g) => g.id === active))) {
      transition.current = null;
      if (voice.call) onStartMic(isMicEnabled(voice.call));
      if (voice.phase !== "disconnected") void session.leave();
    }
  }, [active, online, session, state, voice.phase, voice.call, onStartMic]);

  function home() {
    transition.current = null;
    if (voice.call) onStartMic(isMicEnabled(voice.call));
    void session.leave();
    session.clearError();
  }

  async function enter(group: Group) {
    if (!online || voice.busy || pending || transition.current || voice.call?.room === group.id) return;
    const token = lobby.voiceToken(group.id);
    if (!token) return;
    const request = Symbol();
    transition.current = request;
    setTarget(group);
    const mic = voice.call ? isMicEnabled(voice.call) : startMic;
    try {
      if (voice.call) {
        onStartMic(mic);
        await session.leave();
      }
      if (
        transition.current !== request ||
        lobby.voiceToken(group.id) !== token ||
        session.getSnapshot().phase !== "disconnected"
      )
        return;
      await onJoin(group.id, mic, token);
    } finally {
      if (transition.current === request) transition.current = null;
    }
  }

  return { active, pending, target, enter, home };
}
