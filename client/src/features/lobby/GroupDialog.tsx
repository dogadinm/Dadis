import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { DialogHeading } from "../../shared/DialogHeading";
import { NAME_LIMIT, trimName } from "../../shared/validation";
import type { Group } from "./Lobby";
import { lobbyMessages } from "./lobbyMessages";

export interface GroupDialogHandle {
  // Asks to delete the given group. Without one, asks for the name of a new group.
  show(group?: Group): void;
}

interface GroupDialogProps {
  ref: Ref<GroupDialogHandle>;
  groups: readonly Group[];
  offline: boolean;
  onCreate: (name: string) => void;
  onDelete: (id: string) => void;
}

export function GroupDialog({ ref, groups, offline, onCreate, onDelete }: GroupDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Group>();
  const [draft, setDraft] = useState("");
  const value = trimName(draft);
  const duplicate = groups.some((group) => group.name.toLowerCase() === value.toLowerCase());
  const tooLong = Array.from(value).length > NAME_LIMIT;
  const valid = target
    ? groups.some((group) => group.id === target.id)
    : !!value && !duplicate && !tooLong;
  const close = () => dialog.current?.close();

  useImperativeHandle(ref, () => ({
    show(group) {
      setDraft("");
      setTarget(group);
      dialog.current?.showModal();
      if (!group) dialog.current?.querySelector("input")?.focus();
    },
  }));

  return (
    <dialog ref={dialog} aria-labelledby="group-dialog-title">
      <form
        id="group-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || offline) return;
          close();
          if (target) onDelete(target.id);
          else onCreate(value);
        }}
      >
        <DialogHeading
          id="group-dialog-title"
          title={target ? "Удалить группу?" : "Новая группа"}
          onClose={close}
        />
        {target ? (
          <p>
            {valid ? (
              <>
                Группа «<strong>{target.name}</strong>» исчезнет у всех вместе с чатом. Текущий звонок в
                ней завершится.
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
            {duplicate ? lobbyMessages.duplicate : `В названии может быть до ${NAME_LIMIT} символов.`}
          </p>
        )}
        <div className="dialog-footer">
          <button type="button" className="reset" onClick={close}>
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
  );
}
