import { Hash, Users } from "lucide-react";
import type { ParticipantInfo } from "../../../voice";
import { Participant } from "./Participant";

interface ParticipantListProps {
  room: string;
  members: readonly ParticipantInfo[];
  onVolumeChange: (id: string, volume: number) => void;
}

export function ParticipantList({ room, members, onVolumeChange }: ParticipantListProps) {
  return (
    <>
      <div className="room-heading">
        <Hash size={27} />
        <h1 id="room-title" title={room}>
          {room}
        </h1>
        <span className="count">
          <Users size={16} />
          {members.length}
        </span>
      </div>
      <ul id="participants" aria-label="Участники">
        {members.map((user) => (
          <Participant
            key={user.id}
            user={user}
            onVolumeChange={(volume) => onVolumeChange(user.id, volume)}
          />
        ))}
      </ul>
    </>
  );
}
