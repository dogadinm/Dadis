export const talkKeys = ["F8", "F9", "F10"] as const;
export type TalkKey = (typeof talkKeys)[number];

// A key held to talk. A global one also works while another window is active.
export interface TalkShortcut {
  readonly global: boolean;
  listen(key: TalkKey, onHold: (held: boolean) => void, onError: () => void): () => void;
}
