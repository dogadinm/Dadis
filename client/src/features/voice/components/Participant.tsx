import { useId, useRef } from "react";
import { AudioLines, MicOff, Volume2, VolumeX } from "lucide-react";
import { Avatar } from "../../../shared/Avatar";
import { DialogHeading } from "../../../shared/DialogHeading";
import { MAX_VOLUME, type ParticipantInfo } from "../../../voice";

interface ParticipantProps {
  user: ParticipantInfo;
  image: string;
  onVolumeChange: (volume: number) => void;
}

export function Participant({ user, image, onVolumeChange }: ParticipantProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const volume = Math.round(user.volume * 100);
  const active = user.speaking && user.micOn;
  const portrait = (
    <>
      <Avatar name={user.name} src={image} />
      <span className="name-tag">
        {active && <AudioLines className="active-icon" size={16} aria-label="Говорит" />}
        <span className="mic" aria-label={user.micOn ? "Микрофон включён" : "Микрофон выключен"}>
          {!user.micOn && <MicOff size={14} />}
        </span>
        <span className="pname" title={user.name}>
          {user.name}
        </span>
        {user.isLocal && <span className="self">вы</span>}
        {!user.isLocal && !volume && <VolumeX size={15} aria-label="Громкость на нуле" />}
      </span>
    </>
  );

  return (
    <li data-id={user.id} className={active ? "speaking" : ""}>
      {user.isLocal ? (
        <div className="player">{portrait}</div>
      ) : (
        <>
          <button
            type="button"
            className="player participant-button"
            aria-haspopup="dialog"
            title={`Громкость — ${user.name} · ${volume}%`}
            onClick={() => dialog.current?.showModal()}
          >
            {portrait}
          </button>
          <dialog ref={dialog} aria-labelledby={title} className="volume-dialog">
            <DialogHeading
              id={title}
              title={user.name}
              image={<Avatar name={user.name} src={image} />}
              onClose={() => dialog.current?.close()}
            />
            <label className="volume">
              {volume ? <Volume2 size={18} /> : <VolumeX size={18} />}
              Громкость
              <input
                aria-label={`Громкость — ${user.name}`}
                aria-valuetext={`${volume}%`}
                type="range"
                min={0}
                max={MAX_VOLUME * 100}
                step={5}
                // The slider sticks to the original volume.
                list={title + "-original"}
                value={volume}
                onChange={(e) => onVolumeChange(e.currentTarget.valueAsNumber / 100)}
              />
              <span>{volume}%</span>
            </label>
            <datalist id={title + "-original"}>
              <option value={100} />
            </datalist>
            <p className="help">Больше 100% делает тихого друга громче. Dadis запомнит громкость.</p>
          </dialog>
        </>
      )}
    </li>
  );
}
