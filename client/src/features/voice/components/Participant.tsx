import { AudioLines, MicOff, Volume2, VolumeX } from "lucide-react";
import type { ParticipantInfo } from "../../../voice";

interface ParticipantProps {
  user: ParticipantInfo;
  onVolumeChange: (volume: number) => void;
}

export function Participant({ user, onVolumeChange }: ParticipantProps) {
  const volume = Math.round(user.volume * 100);
  const active = user.speaking && user.micOn;
  return (
    <li data-id={user.id} className={active ? "speaking" : ""}>
      <span className="avatar" aria-hidden="true">
        {Array.from(user.name)[0]?.toUpperCase()}
      </span>
      <span className="pname" title={user.name}>
        {user.name}
      </span>
      {user.isLocal && <span className="self">вы</span>}
      <span className="mic" aria-label={user.micOn ? "Микрофон включён" : "Микрофон выключен"}>
        {!user.micOn && <MicOff size={17} />}
      </span>
      {active && <AudioLines className="active-icon" size={19} aria-label="Говорит" />}
      {!user.isLocal && (
        <label className="volume" title={`Громкость · ${volume}%`}>
          {volume ? <Volume2 size={16} /> : <VolumeX size={16} />}
          <input
            aria-label={`Громкость — ${user.name}`}
            aria-valuetext={`${volume}%`}
            type="range"
            min={0}
            max={100}
            value={volume}
            onChange={(e) => onVolumeChange(e.currentTarget.valueAsNumber / 100)}
          />
        </label>
      )}
    </li>
  );
}
