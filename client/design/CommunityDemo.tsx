import { useEffect, useRef, useState } from "react";
import { Bell, BellOff, Hash, Menu, Pin, Search, UsersRound, X } from "lucide-react";
import { groups as seed, me, messages, roomMembers, type Message, type Person } from "./model";
import { Navigation, Members } from "./Navigation";
import { Stage, useSound } from "./Stage";
import { Chat } from "./Chat";
import { AccentPicker, Friend, Dialog, IconButton, useWide } from "./ui";
type Modal = "settings" | "group" | "text" | "room" | Person;
const titles = {
  settings: "Настройки",
  group: "Новое сообщество",
  text: "Текстовый канал",
  room: "Голосовой канал",
};

export function CommunityDemo() {
  const [groups, setGroups] = useState(seed);
  const [index, setIndex] = useState(0);
  const [channel, setChannel] = useState(seed[0].channels[0]);
  const [threads, setThreads] = useState(messages);
  const [joined, setJoined] = useState<{ index: number; room: string } | null>({
    index: 0,
    room: "Лобби",
  });
  const sound = useSound();
  const [volume, setVolume] = useState<Partial<Record<Person, number>>>({});
  const [modal, setModal] = useState<Modal | null>(null);
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState(false);
  const [quiet, setQuiet] = useState<string[]>(["0:музыка"]);
  const [compact, setCompact] = useState(false);
  const [accent, setAccent] = useState("lilac");
  const [showNav, setShowNav] = useState(true);
  const [showMembers, setShowMembers] = useState(true);
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const wide = useWide("(min-width: 1100px)");
  const medium = useWide("(min-width: 760px)");
  const nav = medium ? showNav : drawer === "left";
  const members = wide ? showMembers : drawer === "right";
  const group = groups[index];
  const thread = index + ":" + channel;
  const mutedRoom = quiet.includes(thread);
  const ids = joined ? roomMembers(joined.index, joined.room, true) : [];
  const speaker = ids.find((id) => id !== me && id !== "frog" && !sound.deaf && volume[id] !== 0);

  function resetFilters() {
    setQuery("");
    setPinned(false);
    setSearchOpen(false);
  }
  function select(name: string) {
    setChannel(name);
    resetFilters();
    setDrawer(null);
  }
  function switchGroup(next: number) {
    setIndex(next);
    select(groups[next].channels[0]);
  }
  function join(room: string) {
    setJoined({ index, room });
    setDrawer(null);
  }
  function leave() {
    setJoined(null);
    sound.resetAudio();
  }
  function closeMembers() {
    setDrawer(null);
    if (wide) setShowMembers(false);
  }
  function profile(id: Person) {
    setModal(id);
  }
  function openSearch() {
    setSearchOpen(true);
    requestAnimationFrame(() => search.current?.focus());
  }

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        setDrawer(null);
        setSearchOpen(false);
        setQuery("");
        setPinned(false);
      }
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyK") {
        event.preventDefault();
        openSearch();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  function create(name: string) {
    if (!name) return;
    if (modal === "group") {
      setGroups([...groups, { name, icon: "", channels: ["общий"], rooms: ["Лобби"], members: [me] }]);
      setIndex(groups.length);
      select("общий");
    } else {
      const key = modal === "text" ? "channels" : "rooms";
      if (!group[key].includes(name)) {
        setGroups(groups.map((g, i) => (i === index ? { ...g, [key]: [...g[key], name] } : g)));
      }
      if (modal === "text") select(name);
      else join(name);
    }
    setModal(null);
  }
  function send(message: Message) {
    setThreads({ ...threads, [thread]: [...(threads[thread] ?? []), message] });
  }
  function edit(id: number, message: Message) {
    setThreads({
      ...threads,
      [thread]: threads[thread].map((current, i) => (i === id ? message : current)),
    });
  }

  return (
    <div className={"shell palette-" + accent + (compact ? " compact" : "")}>
      {((!medium && nav) || (!wide && members)) && (
        <button className="scrim" aria-label="Закрыть боковую панель" onClick={() => setDrawer(null)} />
      )}
      {nav && (
        <Navigation
          groups={groups}
          quiet={quiet}
          current={index}
          onSwitch={switchGroup}
          channel={channel}
          selectChannel={select}
          joined={joined}
          join={join}
          onLeave={leave}
          speaker={speaker}
          sound={sound}
          onSettings={() => setModal("settings")}
          onCreate={setModal}
          onProfile={profile}
          onClose={() => {
            if (medium) setShowNav(false);
            setDrawer(null);
          }}
        />
      )}
      <main>
        <header className={"toolbar" + (searchOpen ? " searching" : "")}>
          {!nav && (
            <IconButton
              icon={Menu}
              label="Открыть навигацию"
              onClick={() => (medium ? setShowNav(true) : setDrawer("left"))}
            />
          )}
          <h1>
            <Hash size={21} />
            <span>{channel}</span>
          </h1>
          <div className="tools">
            <div className="searchbox">
              <Search size={16} />
              <input
                ref={search}
                type="text"
                aria-label="Поиск по чату"
                placeholder="Поиск"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query || searchOpen ? (
                <IconButton
                  icon={X}
                  size={15}
                  label="Очистить поиск"
                  onClick={() => {
                    setQuery("");
                    setSearchOpen(false);
                  }}
                />
              ) : (
                <kbd>Ctrl K</kbd>
              )}
            </div>
            <IconButton
              label="Найти сообщение"
              icon={Search}
              className="mobile-search"
              onClick={openSearch}
            />
            <IconButton
              label={mutedRoom ? "Включить уведомления" : "Отключить уведомления"}
              icon={mutedRoom ? BellOff : Bell}
              aria-pressed={mutedRoom}
              onClick={() => {
                setQuiet(mutedRoom ? quiet.filter((item) => item !== thread) : [...quiet, thread]);
              }}
            />
            <IconButton
              icon={Pin}
              label="Закреплённые сообщения"
              aria-pressed={pinned}
              onClick={() => setPinned(!pinned)}
            />
            <IconButton
              icon={UsersRound}
              label="Участники"
              aria-pressed={members}
              onClick={() => (wide ? setShowMembers(!showMembers) : setDrawer("right"))}
            />
          </div>
        </header>
        {joined && (
          <Stage
            key={joined.index + ":" + joined.room}
            name={joined.index === index ? joined.room : groups[joined.index].name + " / " + joined.room}
            ids={ids}
            sound={sound}
            speaker={speaker}
            onProfile={profile}
            onLeave={leave}
          />
        )}
        <Chat
          key={thread}
          channel={channel}
          messages={threads[thread] ?? []}
          onSend={send}
          onEdit={edit}
          onProfile={profile}
          query={query}
          pinned={pinned}
          onReset={resetFilters}
        />
      </main>
      {members && <Members ids={group.members} onProfile={profile} onClose={closeMembers} />}
      {modal && (
        <Dialog
          title={modal in titles ? titles[modal as keyof typeof titles] : "Профиль"}
          onClose={() => setModal(null)}
        >
          {modal === "settings" ? (
            <>
              <AccentPicker accent={accent} onSelect={setAccent} />
              <label className="option">
                Компактный режим
                <input type="checkbox" checked={compact} onChange={() => setCompact(!compact)} />
              </label>
              <p>
                Интерактивный макет Dadis v0.3. Микрофон и экран не захватываются. Изменения хранятся до
                перезагрузки окна.
              </p>
            </>
          ) : modal === "room" || modal === "group" || modal === "text" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                create(String(new FormData(event.currentTarget).get("name")).trim());
              }}
            >
              <label>
                Название
                <input
                  name="name"
                  className="entry"
                  placeholder={modal === "group" ? "Моя команда" : "Название канала"}
                  maxLength={24}
                  required
                  pattern=".*\S.*"
                />
              </label>
              <button className="primary">Создать</button>
            </form>
          ) : (
            <>
              <Friend
                id={modal}
                level={volume[modal]}
                onChange={(level) => setVolume({ ...volume, [modal]: level })}
              />
              {modal === me && (
                <button className="primary" onClick={() => setModal("settings")}>
                  Настройки
                </button>
              )}
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
