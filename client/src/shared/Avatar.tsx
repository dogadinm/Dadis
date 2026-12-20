import bear from "./art/avatars/bear.svg";
import cat from "./art/avatars/cat.svg";
import fox from "./art/avatars/fox.svg";
import frog from "./art/avatars/frog.svg";
import ghost from "./art/avatars/ghost.svg";
import girl from "./art/avatars/girl.svg";
import panda from "./art/avatars/panda.svg";
import robot from "./art/avatars/robot.svg";

const portraits = [cat, fox, frog, girl, robot, panda, ghost, bear];

// A display name only seeds the artwork. Audio controls always use the participant ID.
function portraitIndex(name: string) {
  let index = 0;
  for (const letter of name.normalize().toLowerCase()) {
    index = (index * 31 + letter.codePointAt(0)!) >>> 0;
  }
  return index % portraits.length;
}

// Resolve collisions in display order, starting with the local participant.
export function groupPortraits(names: string[]) {
  const used = new Set<number>();
  return names.map((name) => {
    if (used.size === portraits.length) used.clear();
    let index = portraitIndex(name);
    while (used.has(index)) index = (index + 1) % portraits.length;
    used.add(index);
    return portraits[index];
  });
}

export function Avatar({ name, src = portraits[portraitIndex(name)] }: { name: string; src?: string }) {
  return <img className="avatar" alt="" draggable={false} src={src} />;
}
