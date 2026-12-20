import { useRef, useState } from "react";
import { ArrowRightLeft, X } from "lucide-react";
import { ROOM_LIMIT, trimJoinValue } from "../../shared/validation";
import night from "../../shared/art/night.svg";

interface RoomSwitcherProps {
  room: string;
  disabled: boolean;
  onSwitch: (target: string) => void;
}

export function RoomSwitcher({ room, disabled, onSwitch }: RoomSwitcherProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState("");
  const target = trimJoinValue(draft);
  const same = target === room;
  const tooLong = Array.from(target).length > ROOM_LIMIT;
  const canSwitch = !!target && !same && !tooLong && !disabled;

  return (
    <>
      <button
        className="info-card"
        type="button"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          setDraft("");
          dialog.current?.showModal();
        }}
      >
        <img src={night} alt="" />
        <span className="card-copy">
          <span>Комната</span>
          <strong>Сменить комнату</strong>
        </span>
        <ArrowRightLeft size={18} />
      </button>
      <dialog ref={dialog} aria-labelledby="switch-title">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSwitch) return;
            dialog.current?.close();
            onSwitch(target);
          }}
        >
          <div className="dialog-heading">
            <h2 id="switch-title">Сменить комнату</h2>
            <button
              type="button"
              className="close"
              aria-label="Закрыть"
              onClick={() => dialog.current?.close()}
            >
              <X size={20} />
            </button>
          </div>
          <label htmlFor="next-room">Название комнаты</label>
          <input
            id="next-room"
            className="field"
            placeholder="Куда перейти?"
            required
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <p className="help" role="status">
            {same
              ? "Вы уже в этой комнате."
              : tooLong
                ? `Укажите не более ${ROOM_LIMIT} символов.`
                : `При переходе вы покинете «${room}».`}
          </p>
          <div className="dialog-footer">
            <button type="button" className="reset" onClick={() => dialog.current?.close()}>
              Отмена
            </button>
            <button className="primary" disabled={!canSwitch}>
              Перейти
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
