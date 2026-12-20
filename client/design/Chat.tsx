import { useEffect, useRef, useState, type FormEvent } from "react";
import { Paperclip, Reply, SendHorizontal, Smile, SmilePlus, X, Pin, PinOff } from "lucide-react";
import { people, type Message, type Person, me } from "./model";
import { Avatar, IconButton } from "./ui";

const emojis = [
  "🔥",
  "💜",
  "😂",
  "👍",
  "🎮",
  "👀",
  "🫡",
  "😎",
  "🥹",
  "💚",
  "✨",
  "👾",
  "❤️",
  "🐈",
  "🤝",
  "🚀",
];
interface ChatProps {
  channel?: string;
  messages: Message[];
  onSend: (message: Message) => void;
  onEdit: (id: number, message: Message) => void;
  onProfile: (id: Person) => void;
  query?: string;
  pinned?: boolean;
  onReset?: () => void;
}
function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  return (
    <div className="emoji-panel pop">
      {emojis.map((emoji) => (
        <button key={emoji} onClick={() => onPick(emoji)} type="button">
          {emoji}
        </button>
      ))}
    </div>
  );
}

export function Chat({
  channel,
  messages,
  onSend,
  onEdit,
  onProfile,
  query = "",
  pinned = false,
  onReset,
}: ChatProps) {
  const feed = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const attachment = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<Message["file"]>();
  const [answer, setAnswer] = useState<Message>();
  const [picker, setPicker] = useState<number | "chat" | null>(null);
  const needle = query.trim().toLowerCase();
  const display = messages
    .map((message, id) => ({ message, id }))
    .filter(
      ({ message }) =>
        (!pinned || message.pinned) &&
        (people[message.user].name + " " + message.text).toLowerCase().includes(needle),
    );
  useEffect(() => {
    const box = feed.current!;
    box.scrollTop = box.scrollHeight;
  }, [messages.length, needle, pinned, answer, file]);

  useEffect(() => {
    if (picker === null) return;
    function close(e: PointerEvent) {
      if (!(e.target as Element).closest(".emoji-panel,.emoji-toggle")) setPicker(null);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") setPicker(null);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, [picker]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() && !file) return;
    const time = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    onSend({
      user: me,
      text: draft.trim(),
      time,
      file,
      reply: answer ? { user: answer.user, text: answer.text || answer.file?.name || "" } : undefined,
    });
    setDraft("");
    setFile(undefined);
    setAnswer(undefined);
    setPicker(null);
    onReset?.();
    field.current?.focus();
  }
  function react(id: number, emoji: string) {
    const before = messages[id].mine ?? [];
    onEdit(id, {
      ...messages[id],
      mine: before.includes(emoji) ? before.filter((r) => r !== emoji) : [...before, emoji],
    });
    setPicker(null);
  }
  return (
    <>
      {(needle || pinned) && (
        <div className="filter-line">
          {pinned ? "Закреплённые сообщения" : "Результаты поиска"} · {display.length}
          <IconButton label="Показать весь чат" icon={X} size={16} onClick={onReset} />
        </div>
      )}
      <div ref={feed} className="feed" role="log" aria-label="Сообщения">
        {display.length > 0 ? (
          <div className="day">Сегодня</div>
        ) : (
          <div className="empty">
            {needle
              ? "Ничего не найдено"
              : pinned
                ? "Закреплённых сообщений нет"
                : "Здесь пока тихо. Напишите первым!"}
          </div>
        )}
        {display.map(({ message: m, id }) => {
          const author = people[m.user],
            mine = m.mine ?? [];
          const options = Array.from(new Set([...Object.keys(m.reactions ?? {}), ...mine]));
          return (
            <article className="message" key={id}>
              <button
                className="author"
                aria-label={"Профиль " + author.name}
                onClick={() => onProfile(m.user)}
              >
                <Avatar id={m.user} />
              </button>
              <div className="bubble">
                {m.reply && (
                  <div className="quote">
                    <Reply size={14} />
                    <b style={{ color: people[m.reply.user].color }}>{people[m.reply.user].name}</b>
                    <span>{m.reply.text}</span>
                  </div>
                )}
                <div className="by">
                  <button style={{ color: author.color }} onClick={() => onProfile(m.user)}>
                    {author.name}
                  </button>
                  <time>{m.time}</time>
                </div>
                {m.text && <p>{m.text}</p>}
                {m.file && (
                  <a href={m.file.url} className="file" download={m.file.name}>
                    <Paperclip size={15} />
                    {m.file.name}
                  </a>
                )}
                {options.length > 0 && (
                  <div className="reactions">
                    {options.map((emoji) => (
                      <button
                        onClick={() => react(id, emoji)}
                        aria-pressed={mine.includes(emoji)}
                        key={emoji}
                      >
                        {emoji}
                        <span>{(m.reactions?.[emoji] ?? 0) + Number(mine.includes(emoji))}</span>
                      </button>
                    ))}
                    <IconButton
                      label="Добавить реакцию"
                      className="emoji-toggle"
                      size={16}
                      icon={SmilePlus}
                      onClick={() => setPicker(picker === id ? null : id)}
                    />
                  </div>
                )}
              </div>
              <div className="actions">
                <IconButton
                  label="Реакция"
                  className="emoji-toggle"
                  icon={SmilePlus}
                  size={16}
                  onClick={() => setPicker(picker === id ? null : id)}
                />
                <IconButton
                  label="Ответить"
                  icon={Reply}
                  size={16}
                  onClick={() => {
                    setAnswer(m);
                    field.current?.focus();
                  }}
                />
                <IconButton
                  label={m.pinned ? "Открепить" : "Закрепить"}
                  icon={m.pinned ? PinOff : Pin}
                  size={16}
                  onClick={() => onEdit(id, { ...m, pinned: !m.pinned })}
                />
              </div>
            </article>
          );
        })}
      </div>
      <form className="compose" onSubmit={submit}>
        {picker !== null && (
          <EmojiPicker
            onPick={(emoji) => {
              if (picker === "chat") {
                setDraft(draft + emoji);
                field.current?.focus();
                setPicker(null);
              } else react(picker, emoji);
            }}
          />
        )}
        {answer && (
          <div className="draft-line">
            <Reply size={15} />
            <span>
              Ответ для {people[answer.user].name} · {answer.text}
            </span>
            <IconButton label="Отменить ответ" size={15} icon={X} onClick={() => setAnswer(undefined)} />
          </div>
        )}
        {file && (
          <div className="draft-line">
            <Paperclip size={15} />
            <span>{file.name} · только локально</span>
            <IconButton
              label="Убрать файл"
              icon={X}
              size={15}
              onClick={() => {
                URL.revokeObjectURL(file.url);
                setFile(undefined);
              }}
            />
          </div>
        )}
        <div className="compose-line">
          <input
            ref={attachment}
            type="file"
            hidden
            onChange={(event) => {
              const item = event.target.files?.[0];
              if (item) {
                if (file) URL.revokeObjectURL(file.url);
                setFile({ name: item.name, url: URL.createObjectURL(item) });
              }
              event.target.value = "";
            }}
          />
          <IconButton
            label="Прикрепить файл локально"
            icon={Paperclip}
            size={21}
            onClick={() => attachment.current?.click()}
          />
          <input
            aria-label="Сообщение"
            ref={field}
            type="text"
            maxLength={2000}
            autoComplete="off"
            placeholder={channel ? "Написать в #" + channel : "Сообщение в комнату"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <IconButton
            label="Смайлики"
            icon={Smile}
            size={21}
            className="emoji-toggle"
            onClick={() => setPicker(picker === "chat" ? null : "chat")}
          />
          <IconButton
            type="submit"
            className="send"
            disabled={!draft.trim() && !file}
            label="Отправить"
            icon={SendHorizontal}
            size={18}
          />
        </div>
      </form>
    </>
  );
}
