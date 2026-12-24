import type { ReactNode } from "react";
import type { Accent } from "./SettingsStore";

interface GeneralPanelProps {
  // Hidden until the user has signed in.
  nickname?: string;
  accent: Accent;
  inCall?: boolean;
  account?: ReactNode;
  onNicknameChange: (value: string) => void;
  onAccentChange: (value: Accent) => void;
}

const colors = { lilac: "Сирень", mint: "Мята", sky: "Небо" } as const;

export function GeneralPanel({
  nickname,
  accent,
  inCall,
  account,
  onNicknameChange,
  onAccentChange,
}: GeneralPanelProps) {
  return (
    <>
      {nickname !== undefined && (
        <div className="nickname-setting">
          <label htmlFor="nickname">Никнейм</label>
          <input
            id="nickname"
            autoComplete="off"
            className="field"
            placeholder="Как вас называть?"
            value={nickname}
            onChange={(event) => onNicknameChange(event.target.value)}
          />
          {inCall && <p className="help">Друзья увидят новый ник при следующем входе в группу.</p>}
        </div>
      )}
      {account}

      <fieldset>
        <legend>Цвет интерфейса</legend>
        <div className="swatches">
          {(Object.keys(colors) as Accent[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === accent}
              data-accent={key}
              onClick={() => onAccentChange(key)}
            >
              {colors[key]}
            </button>
          ))}
        </div>
      </fieldset>
    </>
  );
}
