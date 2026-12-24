import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import type { Chat } from "./Chat";
import { splitLinks } from "./links";
import type { TimelineRow } from "./timeline";

interface ChatRowProps {
  row: TimelineRow;
  // The current name of the user. Own messages may still wait for the server.
  name: string;
  chat: Chat;
}

export function ChatRow({ row: { item, time, day, joined }, name, chat }: ChatRowProps) {
  const [asking, setAsking] = useState(false);
  const author = item.own ? name : item.author.name;
  return (
    <>
      {day && (
        <li className="chat-day">
          <span>{day}</span>
        </li>
      )}
      <li className={joined ? "chat-row joined" : "chat-row"} data-state={item.state}>
        {joined ? <time>{time}</time> : <Avatar name={author} />}
        <div className="chat-copy">
          {!joined && (
            <p className="chat-author">
              <strong>{author}</strong>
              <time>{time}</time>
            </p>
          )}
          <p className="chat-text">
            {splitLinks(item.text).map(({ text, href }, index) =>
              href ? (
                <a key={index} href={href} target="_blank" rel="noreferrer">
                  {text}
                </a>
              ) : (
                text
              ),
            )}
          </p>
          {item.state === "failed" && (
            <p className="chat-failed">
              Не отправлено
              <button type="button" onClick={() => chat.resend(item.id)}>
                Повторить
              </button>
              <button type="button" onClick={() => chat.discard(item.id)}>
                Убрать
              </button>
            </p>
          )}
        </div>
        {item.own && item.state === "sent" && (
          <button
            type="button"
            className={asking ? "chat-remove asking" : "chat-remove"}
            aria-label={asking ? "Точно удалить сообщение" : "Удалить сообщение"}
            title="Удалить у всех"
            onBlur={() => setAsking(false)}
            // The second click confirms.
            onClick={() => (asking ? chat.remove(item.id) : setAsking(true))}
          >
            {asking ? "Удалить?" : <Trash2 size={15} />}
          </button>
        )}
      </li>
    </>
  );
}
