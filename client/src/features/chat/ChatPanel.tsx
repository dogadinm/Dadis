import { useRef } from "react";
import { LoaderCircle, X } from "lucide-react";
import type { Chat, ChatSnapshot } from "./Chat";
import { ChatComposer } from "./ChatComposer";
import { chatMessages } from "./chatMessages";
import { ChatRow } from "./ChatRow";
import { timeline } from "./timeline";

interface ChatPanelProps {
  chat: Chat;
  state: ChatSnapshot;
  group: { id: string; name: string };
  name: string;
  drafts: Map<string, string>;
}

// How close to the oldest message on the screen older ones are requested, in pixels.
const ahead = 150;

export function ChatPanel({ chat, state, group, name, drafts }: ChatPanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const { phase, items, more, loadingOlder, error } = state;

  return (
    <section className="chat-panel" aria-labelledby="chat-title">
      <header className="chat-heading">
        <div>
          <h1 id="chat-title" title={group.name}>
            {group.name}
          </h1>
          <p>Чат группы</p>
        </div>
        <button
          type="button"
          id="close-chat"
          aria-label="Закрыть чат"
          title="Закрыть чат"
          onClick={chat.close}
        >
          <X size={20} />
        </button>
      </header>
      {/* The styles start the scrolling at the bottom, so it is 0 at the newest message. */}
      <div
        ref={scroller}
        className="chat-scroller"
        onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
          if (scrollHeight - clientHeight + scrollTop < ahead) chat.loadOlder();
        }}
      >
        {phase === "loading" && !items.length ? (
          <p className="chat-note" role="status">
            <LoaderCircle size={18} className="spinner" />
            Загружаем сообщения…
          </p>
        ) : phase === "ready" && !items.length ? (
          <p className="chat-note">Здесь пока пусто. Напишите первым.</p>
        ) : (
          <div>
            {more && (
              <button
                type="button"
                className="chat-older"
                disabled={loadingOlder}
                onClick={chat.loadOlder}
              >
                {loadingOlder ? "Загружаем…" : "Показать более ранние"}
              </button>
            )}
            <ol role="log" aria-label="Сообщения">
              {timeline(items).map((row) => (
                <ChatRow key={row.item.id} row={row} name={name} chat={chat} />
              ))}
            </ol>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="chat-error">
          {chatMessages[error]}
          {phase === "failed" && (
            <button type="button" onClick={chat.reload}>
              Загрузить снова
            </button>
          )}
        </p>
      )}
      <ChatComposer
        group={group.id}
        drafts={drafts}
        onSend={(text) => {
          chat.send(text);
          scroller.current?.scrollTo({ top: 0 });
        }}
      />
    </section>
  );
}
