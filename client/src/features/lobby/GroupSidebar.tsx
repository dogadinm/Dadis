import { useRef, useState } from "react";
import { AudioLines, House, LogOut, Plus, Trash2, Volume2, X } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { trimJoinValue } from "../../shared/validation";
import type { Group } from "./Lobby";

interface Props {
  name: string;
  groups: readonly Group[];
  active?: string;
  offline: boolean;
  switching: boolean;
  onSelect: (group: Group) => void;
  onHome: () => void;
  onExit?: () => void;
  onCreate: (name: string) => void;
  onDelete: (id: string) => void;
}

export function GroupSidebar({
  name,
  groups,
  active,
  offline,
  switching,
  onSelect,
  onHome,
  onExit,
  onCreate,
  onDelete,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Group | null>(null);
  const [draft, setDraft] = useState("");
  const value = trimJoinValue(draft);
  const duplicate = groups.some((group) => group.name.toLowerCase() === value.toLowerCase());
  const tooLong = Array.from(value).length > 32;
  const valid = target
    ? groups.some((group) => group.id === target.id)
    : !!value && !duplicate && !tooLong;
  function show(group: Group | null) {
    setDraft("");
    setTarget(group);
    dialog.current?.showModal();
    if (!group) dialog.current?.querySelector("input")?.focus();
  }
  return (
    <aside className="group-sidebar" aria-label="Голосовые группы">
      <button
        className="group-link lobby-home"
        aria-current={!active ? "page" : undefined}
        onClick={onHome}
      >
        <House size={18} />
        Лобби
      </button>
      <div className="group-heading">
        <h2>Группы</h2>
        <button
          id="new-group"
          aria-label="Создать группу"
          title="Создать группу"
          disabled={offline}
          onClick={() => show(null)}
        >
          <Plus size={18} />
        </button>
      </div>
      <ul className="group-list">
        {groups.length === 0 && <li className="no-groups">Пока нет групп</li>}
        {groups.map((group) => {
          const current = active === group.id;
          return (
            <li key={group.id} className={current ? "group-row selected" : "group-row"}>
              <button
                className="group-link"
                title={group.name}
                disabled={offline || switching}
                aria-current={current ? "page" : undefined}
                onClick={() => onSelect(group)}
              >
                {current ? <AudioLines size={17} /> : <Volume2 size={17} />}
                <span>{group.name}</span>
              </button>
              <button
                className="remove-group"
                disabled={offline}
                title="Удалить группу"
                aria-label={`Удалить группу «${group.name}»`}
                onClick={() => show(group)}
              >
                <Trash2 size={15} />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="lobby-identity">
        <Avatar name={name} />
        <div>
          <strong title={name}>{name}</strong>
          <span>{offline ? "Нет связи" : "В сети"}</span>
        </div>
        {onExit && (
          <button id="exit-lobby" aria-label="Выйти из лобби" title="Выйти из лобби" onClick={onExit}>
            <LogOut size={17} />
          </button>
        )}
      </div>
      <dialog ref={dialog} aria-labelledby="group-dialog-title">
        <form
          id="group-dialog"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || offline) return;
            dialog.current?.close();
            if (target) onDelete(target.id);
            else onCreate(value);
          }}
        >
          <div className="dialog-heading">
            <h2 id="group-dialog-title">{target ? "Удалить группу?" : "Новая группа"}</h2>
            <button
              type="button"
              className="close"
              aria-label="Закрыть"
              onClick={() => dialog.current?.close()}
            >
              <X size={20} />
            </button>
          </div>
          {target ? (
            <p>
              {valid ? (
                <>
                  Группа «<strong>{target.name}</strong>» исчезнет у всех. Текущий звонок в ней
                  завершится.
                </>
              ) : (
                "Эту группу уже удалили."
              )}
            </p>
          ) : (
            <label>
              Название группы
              <input
                autoFocus
                id="group-name"
                autoComplete="off"
                className="field"
                value={draft}
                placeholder="Например, Игры"
                onChange={(event) => setDraft(event.target.value)}
              />
            </label>
          )}
          {!target && (duplicate || tooLong) && (
            <p role="alert" className="error">
              {duplicate
                ? "Группа с таким названием уже есть."
                : "В названии может быть до 32 символов."}
            </p>
          )}
          <div className="dialog-footer">
            <button type="button" className="reset" onClick={() => dialog.current?.close()}>
              Отмена
            </button>
            <button
              type="submit"
              className={target ? "primary danger" : "primary"}
              disabled={!valid || offline}
            >
              {target ? "Удалить" : "Создать"}
            </button>
          </div>
        </form>
      </dialog>
    </aside>
  );
}
