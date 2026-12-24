import type { ReactNode } from "react";
import type { Accent } from "./SettingsStore";

interface GeneralPanelProps {
  // Without a value the field is hidden: not every build lets the user change it.
  nickname?: string;
  address?: string;
  accent: Accent;
  inCall?: boolean;
  locked: boolean;
  // Settings of the account, on servers that have accounts.
  account?: ReactNode;
  onNicknameChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onAccentChange: (value: Accent) => void;
}

const colors = { lilac: "Сирень", mint: "Мята", sky: "Небо" } as const;

export function GeneralPanel({
  nickname,
  address,
  accent,
  inCall,
  locked,
  account,
  onNicknameChange,
  onAddressChange,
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
      {address !== undefined && (
        <>
          <label htmlFor="server-url">Адрес сервера</label>
          <input
            id="server-url"
            className="field"
            inputMode="url"
            required
            spellCheck={false}
            disabled={locked}
            autoComplete="off"
            value={address}
            onChange={(event) => onAddressChange(event.target.value)}
          />
          {locked && <p className="help">Для смены адреса выйдите из звонка и лобби.</p>}
        </>
      )}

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
