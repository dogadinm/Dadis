import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const messages = { idle: label, copied: "Скопировано", failed: "Скопируйте вручную" };

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <button type="button" className="secondary" onClick={copy}>
      {state === "copied" ? <Check size={16} /> : <Copy size={16} />}
      <span role="status">{messages[state]}</span>
    </button>
  );
}
