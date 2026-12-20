import { useRef, useState } from "react";
import {
  ChevronRight,
  Headphones,
  MessageCircle,
  PhoneOff,
  Plus,
  Settings,
  UsersRound,
  X,
} from "lucide-react";
import { Chat } from "./Chat";
import { MicrophoneButton, Players, SoundButtons, useSound } from "./Stage";
import { AccentPicker, Avatar, Dialog, Friend, IconButton, Wave, useWide } from "./ui";
import { me, people, type Message, type Person } from "./model";
import { Landscape } from "../src/shared/art/Landscape";
import mark from "./art/mark.svg?inline";
import night from "../src/shared/art/night.svg";
import block from "./art/block.svg";
import orbit from "./art/orbit.svg";
import bolt from "./art/bolt.svg";

interface Room {
  id: string;
  name: string;
  icon: string;
  peers: Person[];
}

const initialRooms: Room[] = [
  { id: "lake", name: "Ночная смена", icon: night, peers: ["fox", "girl", "frog"] },
  { id: "game", name: "Игровая", icon: block, peers: ["robot", "panda"] },
  { id: "space", name: "Тихая орбита", icon: orbit, peers: [] },
];
const initialChats: Record<string, Message[]> = {
  lake: [
    { user: "fox", time: "19:32", text: "Нашёл место для базы. Прямо у озера!" },
    { user: "girl", time: "19:33", text: "Я за! Только в этот раз построим домик на дереве 🌙" },
    { user: "frog", time: "19:35", text: "Захвачу лестницу и пару факелов 🔥" },
  ],
  game: [{ user: "robot", time: "19:24", text: "На следующую катку есть ещё два места 🎮" }],
};

function RoomLink({ room, active, onOpen }: { room: Room; active: boolean; onOpen: () => void }) {
  const members: Person[] = active ? [me, ...room.peers] : room.peers;
  return (
    <button className="room-link" onClick={onOpen} aria-label={"Открыть комнату " + room.name}>
      <img className="room-art" src={room.icon} alt="" />
      <span className="room-copy">
        <strong>{room.name}</strong>
        <small>
          {active ? "Вы на связи" : members.length ? members.length + " в комнате" : "Свободна"}
        </small>
      </span>
      <span className="room-stack">
        {members.map((id) => (
          <Avatar key={id} id={id} />
        ))}
      </span>
      <ChevronRight size={19} />
    </button>
  );
}

function NewRoom({ create }: { create: (room: Room) => void }) {
  const [name, setName] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) create({ id: crypto.randomUUID(), name: name.trim(), icon: bolt, peers: [] });
      }}
    >
      <label>
        Название комнаты
        <input
          className="entry"
          maxLength={32}
          placeholder="Например, После игры"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button className="primary" disabled={!name.trim()}>
        Создать комнату
      </button>
    </form>
  );
}

type Modal = "settings" | "new" | "switch" | Person;

export function RoomDemo() {
  const [rooms, setRooms] = useState(initialRooms);
  const [previewId, setPreviewId] = useState(initialRooms[0].id);
  const [activeId, setActiveId] = useState<string | null>(null);
  const preview = rooms.find((room) => room.id === previewId) ?? rooms[0];
  const active = rooms.find((room) => room.id === activeId);
  const wide = useWide("(min-width: 760px)");
  const chatButton = useRef<HTMLButtonElement>(null);
  const [chat, setChat] = useState(false);
  const [threads, setThreads] = useState(initialChats);
  const [modal, setModal] = useState<Modal | null>(null);
  const [accent, setAccent] = useState("lilac");
  const [volume, setVolume] = useState<Partial<Record<Person, number>>>({});
  const sound = useSound();

  const joined = active?.id === preview.id;
  const members: Person[] = joined ? [me, ...preview.peers] : preview.peers;
  const speaker = preview.peers.find(
    (id) => id !== "frog" && (!joined || (!sound.deaf && volume[id] !== 0)),
  );
  const thread = threads[preview.id] ?? [];

  function saveMessages(messages: Message[]) {
    setThreads({ ...threads, [preview.id]: messages });
  }
  function closeChat() {
    setChat(false);
    requestAnimationFrame(() => chatButton.current?.focus());
  }
  function leave() {
    setActiveId(null);
    sound.resetAudio();
  }
  function openRoom(room: Room) {
    setPreviewId(room.id);
    setModal(null);
    setChat(false);
  }
  return (
    <div className={"friends palette-" + accent}>
      <main className="friends-main" inert={chat && !wide}>
        <div className="friends-wrap">
          <header className="friends-top">
            <div className="brand">
              <img src={mark} alt="" />
              Dadis<span>Макет</span>
            </div>
            <div className="row identity">
              <Avatar id={me} online />
              {people[me].name}
            </div>
            <IconButton label="Настройки" icon={Settings} onClick={() => setModal("settings")} />
          </header>
          {active && !joined && (
            <div className="current-call row">
              <button aria-label={"Вернуться · " + active.name} onClick={() => openRoom(active)}>
                <Wave />
                <span>Вернуться · {active.name}</span>
              </button>
              <SoundButtons sound={sound} />
              <IconButton label="Выйти из звонка" icon={PhoneOff} className="muted" onClick={leave} />
            </div>
          )}
          <section className="lake" data-scene={preview.id} aria-label="Голосовая комната">
            <Landscape />
            <div className="lake-top">
              <div>
                <h1 title={preview.name}>{preview.name}</h1>
                <p>
                  <UsersRound size={16} />
                  {members.length ? members.length + " в комнате" : "Свободна"}
                  {joined && <span className="live">На связи</span>}
                </p>
              </div>
              <button
                ref={chatButton}
                className="open-chat"
                aria-label="Чат комнаты"
                aria-expanded={chat}
                onClick={() => setChat(!chat)}
              >
                <MessageCircle size={18} />
                <span>Чат</span>
              </button>
            </div>
            {members.length > 0 ? (
              <Players ids={members} sound={sound} speaker={speaker} onProfile={setModal} />
            ) : (
              <div className="quiet-room">Здесь пока тихо</div>
            )}
            <div className="stage-controls">
              {joined ? (
                <>
                  <SoundButtons sound={sound} />
                  <button className="call-action hangup" onClick={leave}>
                    <PhoneOff size={19} />
                    Выйти
                  </button>
                </>
              ) : (
                <>
                  {!active && <MicrophoneButton sound={sound} />}
                  <button
                    className="call-action"
                    onClick={() => (active ? setModal("switch") : setActiveId(preview.id))}
                  >
                    <Headphones size={20} />
                    {active ? "Перейти сюда" : "Присоединиться"}
                  </button>
                </>
              )}
            </div>
          </section>
          <div className="room-heading row">
            <h2>Другие комнаты</h2>
            <button onClick={() => setModal("new")}>
              <Plus size={18} />
              Создать
            </button>
          </div>
          <div className="room-links">
            {rooms
              .filter((room) => room.id !== preview.id)
              .map((room) => (
                <RoomLink
                  key={room.id}
                  room={room}
                  active={active?.id === room.id}
                  onOpen={() => openRoom(room)}
                />
              ))}
          </div>
        </div>
      </main>
      {chat && (
        <aside
          className="room-chat"
          aria-label="Чат комнаты"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.currentTarget.querySelector(".emoji-panel")) closeChat();
          }}
        >
          <div className="heading">
            <h2>{preview.name}</h2>
            <IconButton autoFocus label="Закрыть чат" icon={X} onClick={closeChat} />
          </div>
          <Chat
            key={preview.id}
            messages={thread}
            onSend={(message) => saveMessages([...thread, message])}
            onEdit={(id, message) =>
              saveMessages(thread.map((item, index) => (id === index ? message : item)))
            }
            onProfile={setModal}
          />
        </aside>
      )}
      {modal && (
        <Dialog
          title={
            modal === "new"
              ? "Новая комната"
              : modal === "settings"
                ? "Настройки"
                : modal === "switch"
                  ? "Сменить комнату?"
                  : "Участник"
          }
          onClose={() => setModal(null)}
        >
          {modal === "new" ? (
            <NewRoom
              create={(room) => {
                setRooms([...rooms, room]);
                openRoom(room);
              }}
            />
          ) : modal === "settings" ? (
            <>
              <AccentPicker accent={accent} onSelect={setAccent} />
              <p className="demo-info">
                Макет Dadis v0.3. Микрофон не используется. Изменения и сообщения видны только в этом
                окне до перезагрузки.
              </p>
            </>
          ) : modal === "switch" ? (
            <>
              <p>
                Вы покинете «{active?.name}» и подключитесь к комнате «{preview.name}».
              </p>
              <button
                className="primary"
                onClick={() => {
                  setActiveId(preview.id);
                  setModal(null);
                }}
              >
                Перейти
              </button>
            </>
          ) : (
            <Friend
              id={modal}
              level={volume[modal]}
              onChange={(level) => setVolume({ ...volume, [modal]: level })}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}
