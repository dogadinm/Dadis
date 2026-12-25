import type { VoiceSession } from "../../voice";

export type CallSound = "joined" | "left" | "muted" | "unmuted";

// A reconnect removes people for a moment and adds them again. Nobody has left then.
const leaveDelay = 500;

// Tells by ear that the user or another person has joined or left the call.
export class CallSounds {
  constructor(private readonly play: (sound: CallSound) => void) {}

  watch(session: VoiceSession) {
    // Everyone the user knows to be in the call. Nothing outside a call.
    let known: Set<string> | undefined;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    // Outlives the call, because the sound of leaving comes after its end.
    let deafened = false;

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
      if (!deafened) this.play(sound);
    };

    session.subscribe(() => {
      const { phase, call } = session.getSnapshot();
      // A short interruption passes in silence. After a longer one the user has fallen out of the
      // call, and hears when it comes back.
      if (!call || phase === "rejoining") {
        wait();
        if (known) notify("left");
        known = undefined;
        return;
      }
      deafened = call.deafened;
      // The list of people is incomplete until the connection is back.
      if (phase === "reconnecting") return wait();

      const present = others();
      if (!known) {
        // One sound for the user. People who were in the group before are not news.
        known = present;
        notify("joined");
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
