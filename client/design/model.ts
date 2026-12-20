import cat from "../src/shared/art/avatars/cat.svg";
import fox from "../src/shared/art/avatars/fox.svg";
import frog from "../src/shared/art/avatars/frog.svg";
import girl from "../src/shared/art/avatars/girl.svg";
import robot from "../src/shared/art/avatars/robot.svg";
import ghost from "../src/shared/art/avatars/ghost.svg";
import panda from "../src/shared/art/avatars/panda.svg";
import bear from "../src/shared/art/avatars/bear.svg";
import night from "../src/shared/art/night.svg";
import block from "./art/block.svg";
import bolt from "./art/bolt.svg";
import orbit from "./art/orbit.svg";

export const people = {
  cat: { name: "Кирилл", color: "#c1a8ff", image: cat, status: "online", activity: "В сети" },
  fox: { name: "Фокс", color: "#ffb17a", image: fox, status: "online", activity: "Minecraft" },
  girl: { name: "Луна", color: "#f6a4d6", image: girl, status: "online", activity: "Слушает музыку" },
  frog: { name: "Мята", color: "#8cddaa", image: frog, status: "idle", activity: "Отошёл" },
  robot: { name: "Космос", color: "#83bcff", image: robot, status: "online", activity: "VALORANT" },
  panda: { name: "Рыжик", color: "#fba794", image: panda, status: "dnd", activity: "Не беспокоить" },
  ghost: { name: "Каспер", color: "#c1b3ff", image: ghost, status: "offline", activity: "Не в сети" },
  bear: { name: "Бруно", color: "#edd487", image: bear, status: "offline", activity: "Не в сети" },
} as const;
export type Person = keyof typeof people;
export const me = "cat";
export const order: Person[] = ["fox", "cat", "girl", "robot", "frog", "panda", "ghost", "bear"];

export interface Community {
  name: string;
  icon: string;
  channels: string[];
  rooms: string[];
  members: Person[];
}
export const groups: Community[] = [
  {
    name: "Ночная смена",
    icon: night,
    channels: ["общий", "мемы", "скриншоты", "музыка"],
    rooms: ["Лобби", "Игровая", "АФК"],
    members: order,
  },
  {
    name: "Кубический мир",
    icon: block,
    channels: ["постройки", "координаты", "ресурсы"],
    rooms: ["Выживание", "Творчество"],
    members: ["cat", "fox", "frog", "bear"],
  },
  {
    name: "Пати на пять",
    icon: bolt,
    channels: ["сбор", "тактика", "хайлайты"],
    rooms: ["Матч", "Разминка"],
    members: ["cat", "robot", "panda", "girl", "ghost"],
  },
  {
    name: "Космопорт",
    icon: orbit,
    channels: ["болталка", "плейлисты"],
    rooms: ["Орбита"],
    members: ["cat", "girl", "robot", "ghost"],
  },
];

export interface Message {
  user: Person;
  text: string;
  time: string;
  reactions?: Record<string, number>;
  mine?: string[];
  pinned?: boolean;
  reply?: { user: Person; text: string };
  file?: { name: string; url: string };
}

export const messages: Record<string, Message[]> = {
  "0:общий": [
    {
      user: "fox",
      time: "19:32",
      text: "Кто сегодня в Майнкрафт? Нашёл классное место для базы 👀",
      pinned: true,
    },
    {
      user: "girl",
      time: "19:33",
      text: "Я в деле! Только давайте в этот раз у озера 🌙",
      reactions: { "🔥": 3, "💜": 2 },
    },
    { user: "frog", time: "19:35", text: "И чтобы без криперов в гостиной, пожалуйста 😂" },
    { user: "cat", time: "19:36", text: "Ахах, договорились. Я тогда за деревом" },
    { user: "fox", time: "19:38", text: "Залетайте в лобби, покажу где строить 🎮" },
  ],
  "0:мемы": [
    {
      user: "frog",
      time: "18:56",
      text: "Когда зашёл на пять минут, а за окном уже светло 🫠",
      reactions: { "😂": 4 },
    },
    { user: "cat", time: "19:01", text: "Так и появилась Ночная смена 🌙" },
  ],
  "0:скриншоты": [
    { user: "girl", time: "18:55", text: "Сюда кидаем кадры с сервера. Кто поймал вчерашний закат?" },
  ],
  "0:музыка": [
    { user: "girl", time: "18:24", text: "Что сегодня включим на фоне? 🎧", reactions: { "🎵": 3 } },
  ],
  "1:постройки": [{ user: "fox", time: "18:12", text: "Оставил у моста сундук с камнем для башни." }],
  "2:сбор": [
    { user: "robot", time: "19:20", text: "Сегодня собираемся в 20:30, нужна ещё пара человек." },
  ],
  "3:болталка": [{ user: "girl", time: "18:50", text: "У нас сегодня вечер космической фантастики 🚀" }],
};
export const initialRooms: Record<string, Person[]> = {
  "0:Лобби": ["fox", "girl", "frog"],
  "0:Игровая": ["robot", "panda"],
  "1:Выживание": ["fox", "frog"],
  "2:Матч": ["robot", "panda"],
  "3:Орбита": ["girl"],
};
export function roomMembers(group: number, room: string, joined: boolean): Person[] {
  const peers = initialRooms[group + ":" + room] ?? [];
  return joined ? [me, ...peers] : peers;
}
