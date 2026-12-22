import { VoiceError } from "../../../../voice";
import type { RtcMember } from "../RtcTransport";

export interface Member extends RtcMember {
  readonly ready: boolean;
}

export type Command =
  | { type: "publish"; mid: string; sdp: string }
  | { type: "ready" }
  | { type: "mute"; muted: boolean }
  | { type: "subscribe"; id: string }
  | { type: "answer"; sdp: string };

export type Reply =
  | { type: "published"; sdp: string }
  | { type: "offer"; id: string; mid: string; sdp: string }
  | { type: "subscribed" }
  | { type: "error"; code: string };

type RoomEvent = Reply | { type: "welcome"; id: string } | { type: "members"; members: Member[] };

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isMember(value: unknown): value is Member {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    text(value.id) &&
    "name" in value &&
    text(value.name) &&
    "ready" in value &&
    typeof value.ready === "boolean" &&
    "muted" in value &&
    typeof value.muted === "boolean"
  );
}

export function parseEvent(data: unknown): RoomEvent {
  if (!text(data)) throw new VoiceError("invalidResponse");
  const event: Record<string, unknown> = JSON.parse(data);
  const { type, id, members, mid, sdp, code } = event;
  switch (type) {
    case "welcome":
      if (text(id)) return { type, id };
      break;
    case "members":
      if (
        Array.isArray(members) &&
        members.every(isMember) &&
        new Set(members.map((member) => member.id)).size === members.length
      ) {
        return { type, members };
      }
      break;
    case "published":
      if (text(sdp)) return { type, sdp };
      break;
    case "offer":
      if (text(id) && text(mid) && text(sdp)) return { type, id, mid, sdp };
      break;
    case "subscribed":
      return { type };
    case "error":
      if (text(code)) return { type, code };
  }
  throw new VoiceError("invalidResponse");
}
