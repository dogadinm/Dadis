import { useEffect, useRef } from "react";

// The illustration is redrawn only on resize. Its logical pixels stay square.
function draw(canvas: HTMLCanvasElement, ratio: number) {
  const h = 166;
  const w = Math.round(h * ratio);
  if (!w || (canvas.width === w && canvas.height === h)) return;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  let seed = 953;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  function box(x: number, y: number, width: number, height: number, color: string) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(width), Math.ceil(height));
  }
  function gradient(y: number, end: number, colors: string[]) {
    const ink = ctx.createLinearGradient(0, y, 0, end);
    colors.forEach((c, i) => ink.addColorStop(i / (colors.length - 1), c));
    ctx.fillStyle = ink;
    ctx.fillRect(0, y, w, end - y);
  }
  function glow(x: number, y: number, r: number, light: string) {
    const ink = ctx.createRadialGradient(x, y, 0, x, y, r);
    ink.addColorStop(0, light);
    ink.addColorStop(1, "transparent");
    ctx.fillStyle = ink;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  gradient(0, 110, ["#1b1b54", "#4e419b", "#9266c6", "#f392b7", "#ffcb9c"]);
  glow(0.37 * w, 103, 114, "#ffb58691");
  for (let i = 0; i < w * 0.52; i++) {
    const x = rand() * w,
      y = rand() * rand() * 72;
    const c = rand() > 0.45 ? "#ffeadc97" : "#b3c2ff88";
    if (rand() < 0.067) {
      box(x - 1, y, 3, 1, c);
      box(x, y - 1, 1, 3, c);
      glow(x, y, 5, "#fbd2ff88");
    }
    box(x, y, 1, 1, c);
  }

  for (const [px, y, len] of [
    [0.27, 19, 17],
    [0.72, 12, 11],
    [0.65, 40, 8],
  ]) {
    for (let i = 0; i < len; i++) {
      box(w * px + i, y - i * 0.51, 1, 1, i < 3 ? "#fff0f8" : i < len * 0.6 ? "#e1cffa85" : "#bfaeff44");
    }
  }

  // A cutout disc against a halo leaves a sharp crescent.
  const mx = Math.floor(w * (ratio < 2.45 ? 0.75 : 0.826));
  glow(mx, 32, 28, "#ffdeef52");
  for (let x = -10; x <= 10; x++)
    for (let y = -10; y <= 10; y++) {
      if (x * x + y * y <= 102 && (x - 4) ** 2 + (y + 4) ** 2 > 82) box(mx + x, 32 + y, 1, 1, "#fff4d8");
    }
  for (let i = 0; i < 32; i++) {
    const base = 37 + rand() * 53;
    const px = rand() * w;
    if (base < 49 && px < mx + 10 && px > mx - 74) continue;
    const width = 8 + rand() * 55;
    const light = base > 63 ? "#ffccbb91" : "#e7a5ed61";
    const shade = base > 63 ? "#e183b7" : "#a173cf7a";
    for (let j = 0; j < 12; j++) {
      const by = base - 4 * rand();
      box(px + rand() * width * 0.65, by, width * (0.25 + rand() * 0.45), 1 + rand() * 2, shade);
    }
    box(px, base + 1, width, 0.8, light);
    box(px + width * 0.7, base + 3, width * 0.64, 1, light);
  }

  // Jagged silhouettes in successive planes frame the lake.
  const water = 110;
  function ridge(offset: number, base: number, amplitude: number, ink: string, lit: string) {
    let noise = 0;
    for (let x = 0; x < w; x++) {
      const side = Math.abs(x / w - 0.53) * 2;
      noise = noise * 0.91 + rand() * 2 - 1;
      const crags = Math.sin(x * 0.068 + offset) * 4 + Math.sin(x * 0.136 + offset) * 2.1;
      const y = Math.floor(base - side * amplitude + crags + Math.cos(x * 0.033 + offset) * 6 + noise);
      box(x, y, 1, water + 1 - y, ink);
      if (Math.cos(x * 0.068 + offset) > 0.35) box(x, y, 1, rand() * 3 + 1, lit);
    }
  }
  ridge(4, 96, 26, "#9264a8", "#c17cab");
  ridge(1, 104, 28, "#67468f", "#9862a9");
  ridge(8, 108, 27, "#443671", "#633f8c");
  gradient(water, h, ["#df86aa", "#8e62aa", "#343575", "#171936"]);
  for (let i = 0; i < w * 1.6; i++) {
    const y = rand() ** 1.5 * 50;
    box(rand() * w, water + y, rand() * 10 + 1, 1, rand() > 0.5 ? "#ffd2c350" : "#3629664f");
  }
  for (let i = 0; i < 135; i++) {
    const y = rand() ** 2 * 43;
    box(w * 0.49 + (rand() - 0.5) * (y * 2 + 9), water + y, rand() * 10 + 1, 1, "#fdbbaa7a");
  }
  function pine(x: number, base: number, height: number, color: string) {
    const y = base - height;
    box(x, y, 1, height, color);
    for (let j = 2; j < height * 0.9; j++) {
      const radius = Math.floor(
        ((j / height) * 0.16 + 0.024) *
          height *
          (0.45 + ((j % Math.max(3, Math.floor(height / 6))) / Math.max(3, height / 6)) * 0.6),
      );
      const extra = rand() * Math.max(1, height / 35);
      box(x - radius - extra, y + j, radius * 2 + extra + 1, 1, color);
    }
  }
  for (let layer = 0; layer < 3; layer++) {
    const color = ["#342859", "#231e47", "#151734"][layer];
    const end = [0.47, 0.4, 0.34][layer] * w;
    for (const dir of [1, -1]) {
      const left = dir > 0;
      for (let j = 0; j < end; j++) {
        const f = 1 - j / end;
        const x = left ? j : w - 1 - j;
        const y = Math.floor(
          110 +
            layer * 11 +
            (left ? 0 : 4) -
            Math.pow(f, 1.3) * (19 + layer * 3) +
            Math.sin(j * 0.06 + layer) * 2,
        );
        const depth = 2 + f * 35;
        const shore = Math.floor(y + depth + rand() * 2);
        box(x, y, 1, Math.min(h, shore) - y, color);
        if (shore < h - 1) box(x, shore, 1, 2, "#34285991");
        if (rand() < 0.48) pine(x, y + 1, 2 + Math.floor(f * rand() * (26 + layer * 12)), color);
        if (layer === 0 && rand() < 0.1) box(x, y - 2, 1.5, 1, "#ffc39e");
      }
    }
  }

  // A tiny lit cabin on the near shore.
  const cx = Math.floor(w * 0.131);
  const cy = 115;
  box(cx - 5, cy - 24, 3, 13, "#201932");
  for (let i = 0; i < 11; i++) box(cx - 5 + Math.sin(i * 0.65) * 2, cy - 26 - i, 2, 1, "#dbc3ff48");
  box(cx - 12, cy - 10, 32, 12, "#1c1732");
  box(cx - 9, cy - 9, 17, 11, "#773749");
  for (let i = 0; i < 13; i++) {
    box(cx - i, cy - 21 + i, 18 + i * 2, 1, "#211a3e");
    box(cx - i, cy - 21 + i, i * 2, 1, "#4f2c51");
    box(cx - i - 1, cy - 21 + i, 2, 1, "#d68286");
    box(cx + i, cy - 21 + i, 2, 1, "#251b3f");
  }
  for (const dx of [-7, 2, 12, 18]) {
    box(cx + dx, cy - 8, 4, 6, "#ef7450");
    box(cx + dx, cy - 8, 3, 4, "#ffe397");
    box(cx + dx + 1, cy - 8, 1, 6, "#ad4e3a");
    box(cx + dx, cy - 6, 4, 1, "#ad4e3a");
    glow(cx + dx, cy - 5, 9, "#ffa33460");
  }
  box(cx - 1, cy - 14, 3, 3, "#ffbf6a");
  for (let i = 0; i < 24; i++)
    box(cx - 18 + rand() * 45, cy + 1 + rand() * 16, rand() * 5, 1, "#ee925344");
  for (let j = 0; j < w; j++) {
    const f = Math.abs(j / w - 0.5) * 2;
    const y = h + 5 - Math.pow(f, 2.4) * 48 + Math.sin(j * 0.053) * 3;
    if (f > 0.74 && j % 6 === 0) pine(j, y + 4, Math.pow(f, 7) * rand() * 50 + 14, "#101127");
    box(j, y, 1, Math.max(0, h - y), "#101127");
    if (rand() < 0.4) pine(j, y + 5, Math.min(62, Math.pow(f, 5) * rand() * 50 + 3), "#101127");
    if (f > 0.62 && rand() < 0.18) {
      const fy = y - rand() * 14;
      box(j, fy, 1, 1, "#ffbf73");
      glow(j, fy, 3, "#ffa94888");
    }
  }
}

export function Landscape() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (height) draw(canvas, width / height);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  return <canvas aria-hidden="true" ref={ref} className="landscape" />;
}
