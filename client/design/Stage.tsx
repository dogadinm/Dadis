import {
  Expand,
  Shrink,
  Volume2,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  PhoneOff,
  MonitorUp,
  MonitorOff,
  UsersRound,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { useState } from "react";
import { people, me, type Person } from "./model";
import { Landscape } from "../src/shared/art/Landscape";
import { IconButton, Avatar, Wave } from "./ui";

export interface Sound {
  muted: boolean;
  deaf: boolean;
  toggleMic: () => void;
  toggleAudio: () => void;
}
interface Props {
  name: string;
  ids: Person[];
  sound: Sound;
  speaker: Person | undefined;
  onProfile: (id: Person) => void;
  onLeave: () => void;
}
export function Stage({ name, ids, sound, speaker, onProfile, onLeave }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [sharing, setSharing] = useState(false);

  return (
    <section
      aria-label="Голосовой канал"
      className={"stage" + (expanded ? " full" : "") + (collapsed ? " mini" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape") setExpanded(false);
      }}
    >
      <Landscape />
      <div className="stage-head">
        <div className="stage-name">
          <Volume2 size={20} />
          {name}
          <span>
            <UsersRound size={14} />
            {ids.length}
          </span>
        </div>
        <div className="row">
          {!expanded && (
            <IconButton
              label={collapsed ? "Показать комнату" : "Свернуть комнату"}
              icon={collapsed ? ChevronDown : ChevronUp}
              size={17}
              onClick={() => setCollapsed(!collapsed)}
            />
          )}
          {!collapsed && (
            <IconButton
              label={expanded ? "Обычный размер" : "Развернуть комнату"}
              icon={expanded ? Shrink : Expand}
              size={17}
              onClick={() => setExpanded(!expanded)}
            />
          )}
        </div>
      </div>
      {!collapsed && <Players ids={ids} sound={sound} speaker={speaker} onProfile={onProfile} />}
      {sharing && <div className="demo-share">Макет демонстрации · экран не записывается</div>}
      <div className="stage-controls">
        <SoundButtons sound={sound} />
        <IconButton
          label={sharing ? "Завершить показ" : "Демонстрация экрана · макет"}
          icon={sharing ? MonitorOff : MonitorUp}
          onClick={() => {
            setSharing(!sharing);
            setCollapsed(false);
          }}
          aria-pressed={sharing}
          className={sharing ? "active" : ""}
        />
        <IconButton label="Выйти из звонка" icon={PhoneOff} className="leave" onClick={onLeave} />
      </div>
    </section>
  );
}

export function Players({
  ids,
  sound,
  speaker,
  onProfile,
}: Pick<Props, "ids" | "sound" | "speaker" | "onProfile">) {
  return (
    <div className="stage-people">
      {ids.map((id) => (
        <button
          key={id}
          onClick={() => onProfile(id)}
          className={"player" + (speaker === id ? " talking" : "")}
        >
          <Avatar id={id} />
          <span className="player-tag">
            {speaker === id ? (
              <Wave />
            ) : id === "frog" || (id === me && sound.muted) ? (
              <MicOff size={13} />
            ) : null}
            {people[id].name}
          </span>
        </button>
      ))}
    </div>
  );
}

export function MicrophoneButton({ sound }: { sound: Sound }) {
  return (
    <IconButton
      label={sound.muted ? "Включить микрофон" : "Выключить микрофон"}
      icon={sound.muted ? MicOff : Mic}
      onClick={sound.toggleMic}
      aria-pressed={sound.muted}
      className={sound.muted ? "muted" : ""}
    />
  );
}

export function SoundButtons({ sound }: { sound: Sound }) {
  return (
    <>
      <MicrophoneButton sound={sound} />
      <IconButton
        label={sound.deaf ? "Включить звук" : "Выключить звук"}
        icon={sound.deaf ? HeadphoneOff : Headphones}
        onClick={sound.toggleAudio}
        aria-pressed={sound.deaf}
        className={sound.deaf ? "muted" : ""}
      />
    </>
  );
}

export function useSound() {
  const [muted, setMuted] = useState(false);
  const [deaf, setDeaf] = useState(false);
  return {
    resetAudio: () => setDeaf(false),
    muted,
    deaf,
    toggleMic() {
      if (muted) setDeaf(false);
      setMuted(!muted);
    },
    toggleAudio() {
      if (!deaf) setMuted(true);
      setDeaf(!deaf);
    },
  };
}
