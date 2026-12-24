import { Download } from "lucide-react";
import type { UpdateSnapshot } from "./AppUpdate";

interface UpdateBannerProps {
  state: UpdateSnapshot;
  // An update restarts the application, which would end the call.
  inCall: boolean;
  onInstall: () => void;
}

export function UpdateBanner({ state, inCall, onInstall }: UpdateBannerProps) {
  const { version, progress, failed } = state;
  if (!version) return null;
  const installing = progress !== null;
  return (
    <section className="update-banner" aria-label="Обновление">
      <p role="status">
        {installing
          ? "Скачиваем обновление. Dadis перезапустится сам."
          : failed
            ? "Не удалось обновить Dadis. Попробуйте ещё раз."
            : `Вышла новая версия Dadis ${version}.`}
        {inCall && !installing && " Обновить можно после звонка."}
      </p>
      <button type="button" className="secondary" disabled={installing || inCall} onClick={onInstall}>
        <Download size={16} aria-hidden="true" />
        {installing ? `${progress}%` : "Обновить"}
      </button>
    </section>
  );
}
