import { expect, it } from "vitest";
import { item } from "./fakeChat";
import { splitLinks } from "./links";
import { timeline } from "./timeline";

it("joins quick messages of one person and separates the days", () => {
  const now = new Date(2026, 11, 24, 12, 0);
  const at = (day: number, hour: number, minute: number) =>
    new Date(2026, 11, day, hour, minute).getTime();
  const vasya = { id: "vasya", name: "Вася" };
  const rows = timeline(
    [
      item("a", { sentAt: new Date(2025, 11, 24, 23, 59).getTime() }),
      item("b", { sentAt: at(20, 23, 58) }),
      item("c", { sentAt: at(23, 23, 59) }),
      item("d", { sentAt: at(24, 0, 1) }),
      item("e", { sentAt: at(24, 0, 2) }),
      item("f", { sentAt: at(24, 0, 3), author: vasya }),
      item("g", { sentAt: at(24, 0, 9), author: vasya }),
    ],
    now,
  );
  expect(rows.map(({ day }) => day)).toEqual([
    "24 декабря 2025 г.",
    "20 декабря",
    "Вчера",
    "Сегодня",
    undefined,
    undefined,
    undefined,
  ]);
  expect(rows.filter(({ joined }) => joined).map((row) => row.item.id)).toEqual(["e"]);
  expect(rows[3].time).toBe("00:01");
});

it("makes links only from web addresses and leaves the punctuation around them", () => {
  const links = (text: string) => splitLinks(text).flatMap(({ href }) => href ?? []);
  const wiki = "https://ru.wikipedia.org/wiki/Rust_(язык)";
  expect(splitLinks(`Смотри (${wiki}), круто`)).toEqual([
    { text: "Смотри (" },
    { text: wiki, href: wiki },
    { text: "), круто" },
  ]);
  expect(links("http://a.test/?b=1&c=2. HTTPS://B.test!")).toEqual([
    "http://a.test/?b=1&c=2",
    "HTTPS://B.test",
  ]);
  for (const text of ["javascript:alert(1)", "file:///c:/a.exe", "www.a.test", "https://", "просто"])
    expect(splitLinks(text)).toEqual([{ text }]);
});
