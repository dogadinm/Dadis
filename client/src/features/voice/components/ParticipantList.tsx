import { groupPortraits } from "../../../shared/Avatar";
import type { ParticipantInfo } from "../../../voice";
import { Participant } from "./Participant";

interface ParticipantListProps {
  members: readonly ParticipantInfo[];
  onVolumeChange: (id: string, volume: number) => void;
}

export function ParticipantList({ members, onVolumeChange }: ParticipantListProps) {
  const images = groupPortraits(members.map((user) => user.name));
  return (
    <ul
      className={members.length > 4 ? "players many" : "players"}
      id="participants"
      aria-label="Участники"
    >
      {members.map((user, index) => (
        <Participant
          key={user.id}
          user={user}
          image={images[index]}
          onVolumeChange={(volume) => onVolumeChange(user.id, volume)}
        />
      ))}
    </ul>
  );
}
