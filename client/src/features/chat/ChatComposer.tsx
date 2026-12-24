import { useState, type KeyboardEvent } from "react";
import { SendHorizontal } from "lucide-react";
import { isValidText, TEXT_LIMIT, trimName } from "../../shared/validation";

interface ChatComposerProps {
  group: string;
  // An unfinished text survives while another chat or the call is shown.
  drafts: Map<string, string>;
  onSend: (text: string) => void;
}

export function ChatComposer({ group, drafts, onSend }: ChatComposerProps) {
  const [text, setText] = useState(drafts.get(group) ?? "");
  const value = trimName(text);
  const extra = Array.from(value).length - TEXT_LIMIT;

  function change(next: string) {
    setText(next);
    drafts.set(group, next);
  }

  function send() {
    if (!isValidText(value)) return;
    onSend(value);
    change("");
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter also confirms a word in the input methods of some languages.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }

  return (
    <form
      className="chat-composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        id="chat-text"
        autoFocus
        rows={1}
        aria-label="Сообщение"
        placeholder="Напишите сообщение"
        value={text}
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {extra > 0 && (
        <span role="alert" className="chat-extra" title={`До ${TEXT_LIMIT} символов`}>
          −{extra}
        </span>
      )}
      <button type="submit" aria-label="Отправить" title="Отправить" disabled={!isValidText(value)}>
        <SendHorizontal size={19} />
      </button>
    </form>
  );
}
