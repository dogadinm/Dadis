import { useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import { Volume2, X, type LucideIcon } from "lucide-react";
import { me, people, type Person } from "./model";

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  icon: LucideIcon;
  size?: number;
};
export function IconButton({ label, icon: Icon, size = 19, className = "", ...props }: IconProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={"icon-btn " + className}
      {...props}
    >
      <Icon size={size} />
    </button>
  );
}
export function Avatar({ id, online = false }: { id: Person; online?: boolean }) {
  const friend = people[id];
  return (
    <span className="face">
      <img src={friend.image} alt="" draggable="false" />
      {online && <i className={"presence " + friend.status} />}
    </span>
  );
}
export function Wave() {
  return (
    <span className="wave" aria-label="Говорит">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="dialog-content">
        <div className="heading">
          <h2>{title}</h2>
          <IconButton label="Закрыть" icon={X} onClick={onClose} />
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Friend({
  id,
  level = 100,
  onChange,
}: {
  id: Person;
  level?: number;
  onChange: (level: number) => void;
}) {
  return (
    <>
      <div className="profile">
        <Avatar id={id} online />
        <div>
          <strong>{people[id].name}</strong>
          <p>{people[id].activity}</p>
        </div>
      </div>
      {id !== me && (
        <label className="range">
          <Volume2 size={18} />
          Громкость{" "}
          <input
            type="range"
            min="0"
            max="100"
            value={level}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          {level}%
        </label>
      )}
    </>
  );
}

export function AccentPicker({ accent, onSelect }: { accent: string; onSelect: (key: string) => void }) {
  return (
    <>
      <h3>Цвет интерфейса</h3>
      <div className="swatches">
        {[
          ["lilac", "Сирень"],
          ["sea", "Мята"],
          ["sky", "Небо"],
        ].map(([key, title]) => (
          <button
            key={key}
            className={"palette-" + key}
            aria-pressed={key === accent}
            onClick={() => onSelect(key)}
          >
            <i />
            {title}
          </button>
        ))}
      </div>
    </>
  );
}

export function useWide(query: string) {
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    function update() {
      setWide(media.matches);
    }
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return wide;
}
