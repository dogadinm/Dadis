import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight, AudioLines, ChevronDown, Hash, HeadphoneOff, Headphones, LoaderCircle,
  Mic, MicOff, PhoneOff, Server, UserRound, Users, Volume2, VolumeX, X,
} from "lucide-react";
import { defaultServerUrl, normalizeServerUrl, requestRoomToken } from "./api";
import { LiveKitEngine, type ParticipantInfo } from "./voice";

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing may disable persistent storage.
  }
}

function initialServer() {
  const saved = read("dadis-server");
  if (saved) {
    try {
      return normalizeServerUrl(saved);
    } catch {
      // Ignore settings saved in an older format.
    }
  }
  return defaultServerUrl();
}

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <rect width="32" height="32" rx="10" fill="currentColor" />
        <path d="M6 14v4 M11 10v12 M16 6v20 M21 11v10 M26 13.5v5" stroke="#151327" strokeWidth="2.7" strokeLinecap="round" />
      </svg>
      Dadis
    </div>
  );
}

function ServerSettings({ server, onSave }: { server: string; onSave: (value: string) => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [address, setAddress] = useState(server);
  const [error, setError] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const value = normalizeServerUrl(address.trim());
      save("dadis-server", value);
      onSave(value);
      modal.current?.close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Проверьте адрес сервера.");
    }
  }

  return (
    <>
      <button className="server-toggle" type="button" aria-haspopup="dialog" title="Настроить сервер"
        onClick={() => { setAddress(server); setError(""); modal.current?.showModal(); }}>
        <Server size={15} />
        <span>{server.replace(/^https?:\/\//, "")}</span>
        <ChevronDown size={15} />
      </button>
      <dialog ref={modal} aria-labelledby="server-title">
        <form onSubmit={submit}>
          <div className="dialog-heading">
            <h2 id="server-title">Сервер Dadis</h2>
            <button type="button" className="close" aria-label="Закрыть" onClick={() => modal.current?.close()}><X size={20} /></button>
          </div>
          <label htmlFor="server-url">Адрес сервера</label>
          <input id="server-url" className="field" inputMode="url" required spellCheck={false} autoComplete="off"
            value={address} onChange={(e) => { setAddress(e.target.value); setError(""); }} />
          {error && <p role="alert" className="error">{error}</p>}
          <div className="dialog-footer">
            <button type="button" className="reset" onClick={() => { setAddress(defaultServerUrl()); setError(""); }}>По умолчанию</button>
            <button type="submit" className="primary">Сохранить</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

function AudioMark() {
  const bars = [5, 10, 7, 17, 26, 13, 9, 20, 33, 18, 8, 14, 25, 40, 58, 34, 16, 29, 47, 19, 9, 13];
  return (
    <div className="audio-mark" aria-hidden="true">
      <svg viewBox="0 0 360 64" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        {bars.map((height, i) => <path key={i} opacity={(i + 2) / 30}
          d={`M${8 + i * 6} ${32 - height / 2}v${height} M${352 - i * 6} ${32 - height / 2}v${height}`} />)}
      </svg>
      <div><Headphones size={33} strokeWidth={1.8} /></div>
    </div>
  );
}

function Participant({ user, engine, speaking }: {
  user: ParticipantInfo; engine: LiveKitEngine; speaking: boolean;
}) {
  const [volume, setVolume] = useState(() => Math.round(engine.getUserVolume(user.id) * 100));
  const active = speaking && user.micOn;
  return (
    <li data-id={user.id} className={active ? "speaking" : ""}>
      <span className="avatar" aria-hidden="true">{Array.from(user.name)[0]?.toUpperCase()}</span>
      <span className="pname" title={user.name}>{user.name}</span>
      {user.isLocal && <span className="self">вы</span>}
      <span className="mic" aria-label={user.micOn ? "Микрофон включён" : "Микрофон выключен"}>
        {!user.micOn && <MicOff size={17} />}
      </span>
      {active && <AudioLines className="active-icon" size={19} aria-label="Говорит" />}
      {!user.isLocal && (
        <label className="volume" title={`Громкость · ${volume}%`}>
          {volume ? <Volume2 size={16} /> : <VolumeX size={16} />}
          <input aria-label={`Громкость — ${user.name}`} aria-valuetext={`${volume}%`}
            type="range" min={0} max={100} value={volume} onChange={(e) => {
              const value = e.currentTarget.valueAsNumber;
              setVolume(value);
              engine.setUserVolume(user.id, value / 100);
            }} />
        </label>
      )}
    </li>
  );
}

function connectionError(reason: unknown) {
  if (reason instanceof Error) {
    if (reason.name === "NotAllowedError") return "Разрешите доступ к микрофону и попробуйте снова.";
    if (reason.name === "NotFoundError") return "Не удалось найти микрофон. Проверьте подключение устройства.";
    if (reason.name === "NotReadableError") return "Микрофон недоступен. Проверьте, не занят ли он другим приложением.";
    if (reason.name === "TimeoutError" || reason.name === "TypeError") return "Сервер недоступен. Проверьте адрес и подключение.";
  }
  return "Не удалось войти в комнату. Проверьте подключение и повторите попытку.";
}

export default function App() {
  const [engine] = useState(() => new LiveKitEngine());
  const [server, setServer] = useState(initialServer);
  const [name, setName] = useState(() => read("vc-name") ?? "");
  const [room, setRoom] = useState(() => read("dadis-room") ?? "игры");
  const [status, setStatus] = useState("");
  const [joining, setJoining] = useState(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [deafened, setDeafened] = useState(false);
  const [members, setMembers] = useState<ParticipantInfo[]>([]);
  const [speakers, setSpeakers] = useState<Set<string>>(new Set());

  useEffect(() => {
    engine.onParticipantsChanged = setMembers;
    engine.onSpeakingChanged = setSpeakers;
    engine.onDisconnected = () => {
      setConnected(false);
      setMembers([]);
      setSpeakers(new Set());
    };
    return () => {
      engine.onParticipantsChanged = () => {};
      engine.onSpeakingChanged = () => {};
      engine.onDisconnected = () => {};
      void engine.leave();
    };
  }, [engine]);

  async function join(e: FormEvent) {
    e.preventDefault();
    if (joining || connected) return;
    if (!room.trim() || !name.trim()) {
      setStatus("Укажите имя и название комнаты.");
      return;
    }
    setJoining(true);
    setStatus("");
    try {
      const { token, url } = await requestRoomToken(room.trim(), name.trim(), server);
      await engine.join(url, token);
      save("vc-name", name.trim());
      save("dadis-room", room.trim());
      setMicOn(true);
      setDeafened(false);
      setConnected(true);
    } catch (reason) {
      await engine.leave();
      setStatus(connectionError(reason));
    } finally {
      setJoining(false);
    }
  }

  async function control(action: "mic" | "audio" | "leave") {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      if (action === "leave") {
        await engine.leave();
        setConnected(false);
      } else {
        // Deafening must also mute the local microphone. Unmuting restores playback.
        const nextMic = action === "mic" ? !micOn : micOn && deafened;
        const nextDeaf = action === "audio" ? !deafened : false;
        if (nextMic !== micOn) await engine.setMicEnabled(nextMic);
        if (nextDeaf !== deafened) engine.setDeafened(nextDeaf);
        setMicOn(nextMic);
        setDeafened(nextDeaf);
      }
    } catch {
      setStatus("Не удалось выполнить действие. Повторите попытку.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <header>
        <Brand />
        {connected
          ? <span className="connected">На связи</span>
          : !joining && <ServerSettings server={server} onSave={(value) => { setServer(value); setStatus(""); }} />}
      </header>

      <main>
        {connected ? (
          <section id="call-panel" aria-labelledby="room-title">
            <div className="room-heading">
              <Hash size={27} />
              <h1 id="room-title" title={room.trim()}>{room.trim()}</h1>
              <span className="count"><Users size={16} />{members.length}</span>
            </div>
            <ul id="participants" aria-label="Участники">
              {members.map((user) => <Participant key={user.id} user={user} engine={engine} speaking={speakers.has(user.id)} />)}
            </ul>
            <div className="controls">
              <button id="mic-btn" disabled={busy} className={micOn ? "" : "off"} aria-pressed={micOn}
                aria-label="Микрофон" title={micOn ? "Выключить микрофон" : "Включить микрофон"} onClick={() => control("mic")}>
                {micOn ? <Mic /> : <MicOff />}<span>Микрофон</span>
              </button>
              <button id="deaf-btn" disabled={busy} className={deafened ? "off" : ""} aria-pressed={!deafened}
                aria-label="Звук" title={deafened ? "Включить звук" : "Выключить звук"} onClick={() => control("audio")}>
                {deafened ? <HeadphoneOff /> : <Headphones />}<span>Звук</span>
              </button>
              <button id="leave-btn" disabled={busy} onClick={() => control("leave")}><PhoneOff />Выйти</button>
            </div>
          </section>
        ) : (
          <form id="join-form" onSubmit={join}>
            <AudioMark />
            <h1>Вход в комнату</h1>
            <p className="hint">Для звонка укажите ту же комнату, что и друзья.</p>
            <label htmlFor="name">Ваше имя</label>
            <div className="input-wrap">
              <UserRound size={18} />
              <input id="name" className="field" type="text" required maxLength={32} placeholder="Как вас называть?"
                autoComplete="off" disabled={joining} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <label htmlFor="room">Комната</label>
            <div className="input-wrap">
              <Hash size={18} />
              <input id="room" className="field" type="text" required maxLength={64} placeholder="Название комнаты"
                autoComplete="off" disabled={joining} value={room} onChange={(e) => setRoom(e.target.value)} />
            </div>
            <button type="submit" className="primary" disabled={joining}>
              {joining ? <><LoaderCircle className="spinner" size={18} />Подключаемся…</> : <>Подключиться<ArrowRight size={19} /></>}
            </button>
          </form>
        )}
        {status && <p role="alert" id="status" className="error">{status}</p>}
      </main>
    </div>
  );
}

