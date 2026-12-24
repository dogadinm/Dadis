export interface TextPart {
  text: string;
  // Set when the text is a link.
  href?: string;
}

const address = /https?:\/\/[^\s<>"«»]+/gi;

// A sentence often continues right after a link. Its brackets and punctuation are not a part of it.
function trimEnd(link: string) {
  for (;;) {
    const last = link.at(-1)!;
    const opened = last === ")" && link.split("(").length >= link.split(")").length;
    if (!/[.,!?:;'"\])}…]/.test(last) || opened) return link;
    link = link.slice(0, -1);
  }
}

// Only http and https addresses become links, and they are always shown as they are.
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(address)) {
    const link = trimEnd(match[0]);
    if (!URL.canParse(link)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: link, href: link });
    end = match.index + link.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}
