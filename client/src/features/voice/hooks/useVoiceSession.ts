import { useEffect, useSyncExternalStore } from "react";
import type { VoiceSession } from "../../../voice";

// Mount this hook once in the component that owns the session.
export function useVoiceSession(session: VoiceSession) {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);

  useEffect(() => {
    return () => {
      void session.leave();
    };
  }, [session]);

  return snapshot;
}
