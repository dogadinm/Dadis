// Function keys and extra mouse buttons, because they do not type anything into a chat.
export const shortcutKeys = ["F8", "F9", "F10", "Mouse3", "Mouse4", "Mouse5"] as const;
export type ShortcutKey = (typeof shortcutKeys)[number];

const mouseNames: Partial<Record<ShortcutKey, string>> = {
  Mouse3: "Колёсико мыши",
  Mouse4: "Мышь 4",
  Mouse5: "Мышь 5",
};

export function keyName(key: ShortcutKey) {
  return mouseNames[key] ?? key;
}

// Keys that control the call. Global ones also work while another window is active.
export interface Shortcuts {
  readonly global: boolean;
  // Reports every press as true and its release as false. Returns the function that stops it.
  listen(key: ShortcutKey, onHold: (held: boolean) => void): () => void;
}
