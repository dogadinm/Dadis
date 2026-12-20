import { useState } from "react";
import {
  AudioLines,
  BellOff,
  ChevronDown,
  ChevronRight,
  Crown,
  Gamepad2,
  Hash,
  Mic,
  MicOff,
  Music2,
  PanelLeftClose,
  PhoneOff,
  Plus,
  Settings,
  Signal,
  Volume2,
  X,
} from "lucide-react";
import { me, people, roomMembers, type Community, type Person } from "./model";
import { Avatar, Wave, IconButton } from "./ui";
import type { Sound } from "./Stage";
import mark from "./art/mark.svg?inline";

interface NavigationProps {
  groups: Community[];
  quiet: string[];
  current: number;
  onSwitch: (id: number) => void;
  channel: string;
  selectChannel: (name: string) => void;
  joined: { index: number; room: string } | null;
  join: (name: string) => void;
  speaker?: Person;
  sound: Sound;
  onLeave: () => void;
  onProfile: (id: Person) => void;
  onSettings: () => void;
  onCreate: (type: "room" | "text" | "group") => void;
  onClose: () => void;
}

export function Navigation(p: NavigationProps) {
  const [text, setText] = useState(true);
  const [voice, setVoice] = useState(true);
  const [chooser, setChooser] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const group = p.groups[p.current];
  return (
    <aside className="nav">
      <div className="nav-head">
        <img src={mark} width={34} height={34} alt="" />
        <strong>Dadis</strong>
        <span className="badge" title="Макет с демонстрационными данными">
          Макет
        </span>
        <IconButton label="Скрыть навигацию" icon={PanelLeftClose} size={18} onClick={p.onClose} />
      </div>
      <div className="nav-content">
        <div className="rail" aria-label="Сообщества">
          {p.groups.map((g, i) => (
            <button
              key={i}
              title={g.name}
              aria-current={p.current === i}
              aria-label={g.name}
              className="server"
              onClick={() => p.onSwitch(i)}
            >
              {g.icon ? <img src={g.icon} alt="" /> : g.name.slice(0, 2).toUpperCase()}
            </button>
          ))}
          <IconButton
            icon={Plus}
            label="Новое сообщество"
            className="add-server"
            size={23}
            onClick={() => p.onCreate("group")}
          />
        </div>
        <div className="channels">
          <button className="server-title" aria-expanded={chooser} onClick={() => setChooser(!chooser)}>
            <span>{group.name}</span>
            <ChevronDown size={17} />
          </button>
          {chooser && (
            <div className="chooser pop">
              {p.groups.map((g, i) => (
                <button
                  key={i}
                  onClick={() => {
                    p.onSwitch(i);
                    setChooser(false);
                  }}
                >
                  {g.name}
                </button>
              ))}
              <button
                onClick={() => {
                  setChooser(false);
                  p.onCreate("group");
                }}
              >
                <Plus size={16} />
                Добавить
              </button>
            </div>
          )}
          <div className="scroll-nav">
            <div className="category">
              <button onClick={() => setText(!text)} aria-expanded={text}>
                {text ? <ChevronDown /> : <ChevronRight />}Текстовые
              </button>
              <IconButton
                label="Создать текстовый канал"
                size={15}
                icon={Plus}
                onClick={() => p.onCreate("text")}
              />
            </div>
            {text &&
              group.channels.map((name) => (
                <button
                  key={name}
                  className="channel"
                  aria-current={name === p.channel}
                  onClick={() => {
                    p.selectChannel(name);
                    setSeen([...seen, name]);
                  }}
                >
                  <Hash />
                  <span>{name}</span>
                  {p.current === 0 && name === "мемы" && !seen.includes(name) && (
                    <b className="unread">3</b>
                  )}
                  {p.quiet.includes(p.current + ":" + name) && <BellOff size={14} className="silent" />}
                </button>
              ))}
            <div className="category second">
              <button onClick={() => setVoice(!voice)} aria-expanded={voice}>
                {voice ? <ChevronDown /> : <ChevronRight />}Голосовые
              </button>
              <IconButton
                label="Создать голосовой канал"
                size={15}
                icon={Plus}
                onClick={() => p.onCreate("room")}
              />
            </div>
            {voice &&
              group.rooms.map((room) => {
                const active = p.joined?.index === p.current && p.joined.room === room;
                const ids = roomMembers(p.current, room, active);
                return (
                  <div key={room}>
                    <button
                      className={"channel audio" + (active ? " joined" : "")}
                      onClick={() => p.join(room)}
                      title={active ? "Текущий звонок" : "Войти в " + room}
                    >
                      <Volume2 />
                      <span>{room}</span>
                      {active ? (
                        <AudioLines size={17} />
                      ) : ids.length > 0 ? (
                        <span className="room-count">{ids.length}</span>
                      ) : null}
                    </button>
                    {active && (
                      <div className="in-room">
                        {ids.map((id) => (
                          <button key={id} onClick={() => p.onProfile(id)}>
                            <Avatar id={id} />
                            {people[id].name}
                            {id === p.speaker ? (
                              <Wave />
                            ) : (
                              (id === "frog" || (id === me && p.sound.muted)) && <MicOff size={14} />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      </div>
      {p.joined && (
        <div className="connection">
          <Signal size={19} />
          <span>На связи</span>
          <small>28 мс</small>
          <IconButton label="Завершить звонок" icon={PhoneOff} size={17} onClick={p.onLeave} />
        </div>
      )}
      <div className="account">
        <button onClick={() => p.onProfile(me)}>
          <Avatar id={me} online />
          <span>
            <b>{people[me].name}</b>
            <small>В сети</small>
          </span>
        </button>
        <IconButton
          label={p.sound.muted ? "Включить свой микрофон" : "Выключить свой микрофон"}
          icon={p.sound.muted ? MicOff : Mic}
          onClick={p.sound.toggleMic}
          className={p.sound.muted ? "muted" : ""}
        />
        <IconButton label="Настройки" icon={Settings} onClick={p.onSettings} />
      </div>
    </aside>
  );
}

export function Members({
  ids,
  onProfile,
  onClose,
}: {
  ids: Person[];
  onProfile: (user: Person) => void;
  onClose: () => void;
}) {
  return (
    <aside className="members">
      <div className="members-head">
        Участники <b>{ids.length}</b>
        <IconButton className="close-members" label="Закрыть участников" icon={X} onClick={onClose} />
      </div>
      <div className="members-list">
        {[false, true].map((offline) => {
          const list = ids.filter((id) => (people[id].status === "offline") === offline);
          return (
            list.length > 0 && (
              <div key={String(offline)} className={offline ? "offline-list" : ""}>
                <h3>
                  {offline ? "Не в сети" : "В сети"} · {list.length}
                </h3>
                {list.map((id) => {
                  const person = people[id];
                  return (
                    <button key={id} className="member" onClick={() => onProfile(id)}>
                      <Avatar id={id} online />
                      <span className="details">
                        <b>
                          {person.name}
                          {id === "fox" && <Crown size={14} />}
                        </b>
                        {!offline && (
                          <small>
                            {(id === "fox" || id === "robot") && <Gamepad2 size={14} />}
                            {id === "girl" && <Music2 size={13} />}
                            {person.activity}
                          </small>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )
          );
        })}
      </div>
    </aside>
  );
}
