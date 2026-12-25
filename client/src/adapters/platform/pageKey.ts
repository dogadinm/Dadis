import type { ShortcutKey } from "../../features/voice/Shortcuts";

const mouseButtons: Partial<Record<ShortcutKey, number>> = { Mouse3: 1, Mouse4: 3, Mouse5: 4 };

// Takes a key away from the page, where F10 opens a menu and a side button of the mouse goes back.
export function claimPageKey(key: ShortcutKey, onPress?: (pressed: boolean) => void) {
  const button = mouseButtons[key];
  const names =
    button === undefined
      ? { down: "keydown", up: "keyup" }
      : { down: "mousedown", up: "mouseup", click: "auxclick" };
  function handle(event: Event) {
    const ours =
      event instanceof MouseEvent ? event.button === button : (event as KeyboardEvent).code === key;
    if (!ours) return;
    event.preventDefault();
    if (event.type === names.down) onPress?.(true);
    if (event.type === names.up) onPress?.(false);
  }
  // Before any element of the page can stop the event.
  for (const name of Object.values(names)) window.addEventListener(name, handle, true);
  return () => {
    for (const name of Object.values(names)) window.removeEventListener(name, handle, true);
  };
}
