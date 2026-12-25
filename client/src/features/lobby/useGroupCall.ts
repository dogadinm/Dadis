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

  // The next call starts with the microphone as this one leaves it, however it ends.
  const micOn = voice.call && isMicEnabled(voice.call);
  useEffect(() => {
    if (micOn !== null) onStartMic(micOn);
  }, [micOn, onStartMic]);

  useEffect(
    () => () => {
      transition.current = null;
      // The buttons of the call disappear together with the lobby, and so do its errors.
      void session.leave();
      session.clearError();
    },
    [lobby, session],
  );

  useEffect(() => {
    // A group can disappear while leaving the previous call or requesting a microphone.
    if (state.phase === "offline" || (online && active && !state.groups.some((g) => g.id === active))) {
      transition.current = null;
      if (voice.phase !== "disconnected") void session.leave();
    }
  }, [active, online, session, state, voice.phase]);

  function home() {
    transition.current = null;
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
    const mic = micOn ?? startMic;
    try {
      if (voice.call) await session.leave();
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
