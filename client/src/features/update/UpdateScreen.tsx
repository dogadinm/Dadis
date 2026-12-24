import type { Accent } from "../settings/SettingsStore";
import type { UpdateSnapshot } from "./AppUpdate";

interface UpdateScreenProps {
  state: UpdateSnapshot;
  accent: Accent;
}

// Shown before everything else while Dadis is looking for a new version.
export function UpdateScreen({ state: { version, progress }, accent }: UpdateScreenProps) {
  return (
    <main className="update-screen" data-accent={accent}>
      <img src="/dadis.svg" alt="Dadis" />
      {progress === null ? (
        // Usually over in a moment, so the text appears only after a delay.
        <p role="status" className="update-wait">
          Проверяем обновления…
        </p>
      ) : (
        <>
          <p role="status">Обновляем Dadis до версии {version}. Он перезапустится сам.</p>
          <progress aria-label="Загрузка" value={progress} max={100} />
        </>
      )}
    </main>
  );
}
