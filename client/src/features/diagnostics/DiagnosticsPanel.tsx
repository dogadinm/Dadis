import { useEffect, useState, useSyncExternalStore } from "react";
import { Copy } from "lucide-react";
import type { Diagnostics } from "./Diagnostics";
import { createReport, eventLine, metrics } from "./report";

export function DiagnosticsPanel({ diagnostics }: { diagnostics: Diagnostics }) {
  const { traffic, reconnects, events } = useSyncExternalStore(
    diagnostics.subscribe,
    diagnostics.getSnapshot,
  );
  const [copied, setCopied] = useState<boolean>();

  useEffect(() => {
    void diagnostics.refresh();
  }, [diagnostics]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(createReport(diagnostics));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="diagnostics-panel">
      <dl>
        {metrics(traffic, reconnects).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <ol aria-label="Последние события" tabIndex={0}>
        {events.length === 0 && <li>Событий пока нет</li>}
        {[...events].reverse().map((event) => (
          <li key={event.id}>{eventLine(event)}</li>
        ))}
      </ol>
      <button type="button" className="copy-report" onClick={copy}>
        <Copy size={16} />
        Скопировать отчёт
      </button>
      <p className="help" role="status">
        {copied === undefined && "Данные с момента запуска. Dadis никуда их не отправляет."}
        {copied === true && "Отчёт скопирован. В нём нет имён, кодов и IP-адресов."}
        {copied === false && "Не удалось скопировать. Выделите события и скопируйте их вручную."}
      </p>
    </div>
  );
}
