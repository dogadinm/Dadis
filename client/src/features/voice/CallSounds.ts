import type { VoiceSession } from "../../voice";

export type CallSound = "joined" | "left";

// A reconnect removes people for a moment and adds them again. Nobody has left then.
const leaveDelay = 500;

// Tells by ear that another person has joined or left the call of the user.
export class CallSounds {
  constructor(private readonly play: (sound: CallSound) => void) {}

  watch(session: VoiceSession) {
    // Everyone the user knows to be in the call. Nothing outside a call.
    let known: Set<string> | undefined;
    let leaving: ReturnType<typeof setTimeout> | undefined;

    const wait = () => {
      clearTimeout(leaving);
      leaving = undefined;
    };
    const others = () =>
      new Set(
        session
          .getSnapshot()
          .call?.members.filter((member) => !member.isLocal)
          .map((member) => member.id),
      );
    const notify = (sound: CallSound) => {
      if (!session.getSnapshot().call?.deafened) this.play(sound);
    };

    session.subscribe(() => {
      const { phase, call } = session.getSnapshot();
      if (!call) {
        wait();
        known = undefined;
        return;
      }
      // The list of people is incomplete until the connection is back.
      if (phase === "reconnecting") return wait();

      const present = others();
      if (!known) {
        // People who were in the group before the user are not news.
        known = present;
        return;
      }
      const people = known;
      const joined = [...present].filter((id) => !people.has(id));
      for (const id of joined) people.add(id);
      if (joined.length) notify("joined");

      if ([...people].every((id) => present.has(id))) return wait();
      leaving ??= setTimeout(() => {
        leaving = undefined;
        const remaining = others();
        const left = [...people].filter((id) => !remaining.has(id));
        for (const id of left) people.delete(id);
        if (left.length) notify("left");
      }, leaveDelay);
    });
  }
}
