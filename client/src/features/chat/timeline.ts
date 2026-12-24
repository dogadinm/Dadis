import type { ChatItem } from "./Chat";

const pause = 5 * 60_000;
const time = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long" });
const oldDate = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", year: "numeric" });

export interface TimelineRow {
  item: ChatItem;
  time: string;
  // Starts a new day.
  day?: string;
  // Follows a recent message of the same person, so the name is not repeated.
  joined: boolean;
}

function dayName(moment: Date, now: Date) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const day = moment.toDateString();
  if (day === now.toDateString()) return "Сегодня";
  if (day === yesterday.toDateString()) return "Вчера";
  return (moment.getFullYear() === now.getFullYear() ? date : oldDate).format(moment);
}

export function timeline(items: readonly ChatItem[], now = new Date()): TimelineRow[] {
  return items.map((item, index) => {
    const moment = new Date(item.sentAt);
    const before = items.at(index - 1);
    const previous = index > 0 ? before : undefined;
    const sameDay = !!previous && new Date(previous.sentAt).toDateString() === moment.toDateString();
    return {
      item,
      time: time.format(moment),
      day: sameDay ? undefined : dayName(moment, now),
      joined:
        sameDay &&
        previous.own === item.own &&
        (item.own || previous.author.id === item.author.id) &&
        item.sentAt - previous.sentAt < pause,
    };
  });
}
