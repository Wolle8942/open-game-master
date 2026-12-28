// The light and magic of the TV's level-up (TvLevelUp.tsx). Every frame is
// drawn from the scene's own clock alone, so it can be stopped, skipped or
// shown at one moment (a TV set to keep still). Drawn on a 1920 by 1080
// stage at half size, one layer behind the figure and one before it.
import type { Look } from "@/app/campaigns/[campaignId]/tv-level-up-logic";

export const STAGE = { width: 1920, height: 1080, feet: 985 };
export const PARTY_MS = 7_500;
export const HERO_MS = 13_000;
// The flash that turns the shadow into the hero, in seconds.
const FLASH = 2.4;
const GOLD = "255,205,110";
const { feet: FEET } = STAGE;

type Ctx = CanvasRenderingContext2D;
export type Layers = { back: Ctx; front: Ctx };

const clamp = (x: number) => Math.min(1, Math.max(0, x));
export const ramp = (t: number, from: number, to: number) => clamp((t - from) / (to - from));
export const ease = (x: number) => x * x * (3 - 2 * x);
export const settle = (x: number) => 1 - (1 - x) ** 3;
export const spring = (x: number) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
export const mix = (a: number, b: number, x: number) => a + (b - a) * x;
// The same "random" number for the same mote in every frame.
const chance = (i: number, k: number) => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const glows = new Map<string, HTMLCanvasElement>();
function glow(colour: string): HTMLCanvasElement {
  const kept = glows.get(colour);
  if (kept) return kept;
  const made = document.createElement("canvas");
  made.width = made.height = 128;
  const g = made.getContext("2d")!;
  const light = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  light.addColorStop(0, `rgba(${colour},1)`);
  light.addColorStop(0.3, `rgba(${colour},0.4)`);
  light.addColorStop(1, `rgba(${colour},0)`);
  g.fillStyle = light;
  g.fillRect(0, 0, 128, 128);
  glows.set(colour, made);
  return made;
}

function dot(g: Ctx, colour: string, x: number, y: number, w: number, alpha: number, h = w) {
  if (alpha <= 0.004) return;
  g.globalAlpha = Math.min(1, alpha);
  g.drawImage(glow(colour), x - w, y - h, w * 2, h * 2);
}

export function clear({ back, front }: Layers) {
  for (const g of [back, front]) {
    g.setTransform(0.5, 0, 0, 0.5, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.clearRect(0, 0, STAGE.width, STAGE.height);
    g.globalCompositeOperation = "lighter";
  }
}

// The circle on the ground, drawing itself as `p` goes to 1.
function circle(g: Ctx, cx: number, { colour, magic }: Look, p: number, alpha: number, t: number) {
  if (p <= 0 || alpha <= 0) return;
  g.save();
  g.translate(cx, FEET - 6);
  g.scale(1, 0.25);
  g.globalAlpha = alpha;
  g.lineCap = "round";
  for (const [radius, width, ink, way] of [[400, 7, colour, 1], [372, 3, GOLD, -1], [250, 5, colour, -1]] as const) {
    g.strokeStyle = `rgba(${ink},1)`;
    g.lineWidth = width;
    g.beginPath();
    g.arc(0, 0, radius, way * t * 0.25, way * (t * 0.25 + Math.PI * 2 * p), way < 0);
    g.stroke();
  }
  g.rotate(t * 0.2);
  g.strokeStyle = `rgba(${colour},0.95)`;
  g.lineWidth = 5;
  const points = magic === "blades" ? 7 : 8;
  g.beginPath();
  for (let i = 0; i <= points * p; i++) {
    const angle = ((i * 3) / points) * Math.PI * 2;
    g.lineTo(Math.cos(angle) * 372, Math.sin(angle) * 372);
  }
  g.stroke();
  g.fillStyle = `rgba(${GOLD},1)`;
  for (let i = 0; i < 24 * p; i++) {
    g.save();
    g.rotate((i / 24) * Math.PI * 2);
    g.fillRect(380, -3, i % 3 ? 10 : 22, 6);
    g.restore();
  }
  g.restore();
  dot(g, colour, cx, FEET - 6, 520, alpha * 0.6 * p, 130);
}

function rays(g: Ctx, cx: number, cy: number, alpha: number, t: number, count = 16) {
  if (alpha <= 0) return;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + t * 0.07 * (i % 2 ? 1 : -1) + chance(i, 3);
    const spread = 0.03 + 0.05 * chance(i, 1);
    const reach = 700 + 500 * chance(i, 2);
    g.globalAlpha = alpha * (0.35 + 0.65 * chance(i, 4)) * (0.75 + 0.25 * Math.sin(t * 1.3 + i));
    const light = g.createRadialGradient(cx, cy, 40, cx, cy, reach);
    light.addColorStop(0, `rgba(${GOLD},0.55)`);
    light.addColorStop(1, `rgba(${GOLD},0)`);
    g.fillStyle = light;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(angle - spread) * reach, cy + Math.sin(angle - spread) * reach);
    g.lineTo(cx + Math.cos(angle + spread) * reach, cy + Math.sin(angle + spread) * reach);
    g.fill();
  }
}

function pillar(g: Ctx, cx: number, w: number, colour: string, alpha: number) {
  if (alpha <= 0) return;
  const light = g.createLinearGradient(cx - w, 0, cx + w, 0);
  for (const [at, ink] of [[0, `rgba(${colour},0)`], [0.35, `rgba(${colour},0.45)`], [0.5, "rgba(255,250,235,0.95)"], [0.65, `rgba(${colour},0.45)`], [1, `rgba(${colour},0)`]] as const) {
    light.addColorStop(at, ink);
  }
  g.globalAlpha = clamp(alpha);
  g.fillStyle = light;
  g.fillRect(cx - w, 0, w * 2, FEET);
  dot(g, colour, cx, FEET, w * 2.4, alpha, w * 0.6);
}

// A blade of light, its point to the right before it is turned.
function blade(g: Ctx, colour: string, x: number, y: number, angle: number, size: number, alpha: number) {
  if (alpha <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(size, size);
  g.globalAlpha = clamp(alpha);
  g.drawImage(glow(colour), -150, -55, 340, 110);
  const steel = g.createLinearGradient(-60, 0, 170, 0);
  steel.addColorStop(0, `rgba(${colour},0.8)`);
  steel.addColorStop(0.6, `rgba(${colour},1)`);
  steel.addColorStop(1, "#fff");
  g.fillStyle = steel;
  g.beginPath();
  for (const [px, py] of [[-60, -9], [120, -7], [172, 0], [120, 7], [-60, 9]]) g.lineTo(px, py);
  g.fill();
  g.fillStyle = "rgba(255,255,255,0.7)";
  g.fillRect(-58, -1.5, 190, 3);
  g.beginPath();
  for (const [px, py] of [[-60, -34], [-48, -6], [-48, 6], [-60, 34], [-70, 0]]) g.lineTo(px, py);
  g.fill();
  g.fillRect(-112, -5, 48, 10);
  g.beginPath();
  g.arc(-116, 0, 9, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function leaf(g: Ctx, colour: string, x: number, y: number, angle: number, size: number, alpha: number) {
  if (alpha <= 0 || size <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(size, size);
  g.globalAlpha = clamp(alpha);
  g.fillStyle = `rgba(${colour},0.75)`;
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(14, -13, 36, 0);
  g.quadraticCurveTo(14, 13, 0, 0);
  g.fill();
  g.restore();
}

function flower(g: Ctx, x: number, y: number, size: number, alpha: number, angle: number) {
  if (alpha <= 0 || size <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(size, size);
  g.globalAlpha = clamp(alpha);
  g.fillStyle = "#f6fbff";
  for (let i = 0; i < 5; i++) {
    g.rotate((Math.PI * 2) / 5);
    g.beginPath();
    g.ellipse(12, 0, 11, 7, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = "#f0cf78";
  g.beginPath();
  g.arc(0, 0, 5, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

// Blades circle the shadow, rush together at the flash and fan out behind
// the hero. `aside` is how far the hero has moved over for the cards.
function blades({ back, front }: Layers, colour: string, cx: number, t: number, alpha: number, aside: number) {
  const count = 9;
  for (let i = 0; i < count; i++) {
    if (t < FLASH) {
      const angle = (i / count) * Math.PI * 2 + t * 2.4 + t * t * 0.35;
      const pull = 1 - 0.75 * ease(ramp(t, FLASH - 0.5, FLASH));
      const x = cx + Math.cos(angle) * 430 * pull;
      const y = 600 + Math.sin(angle) * 110 * pull - 60 * Math.sin(t * 2 + i);
      blade(Math.sin(angle) > 0 ? front : back, colour, x, y, Math.PI / 2, mix(0.6, 1, (Math.sin(angle) + 1) / 2), ease(ramp(t, 0.7 + i * 0.08, 1.4 + i * 0.08)) * alpha);
      continue;
    }
    const middle = (count - 1) / 2;
    const late = Math.abs(i - middle) * 0.07;
    const open = spring(ramp(t, FLASH + 0.05 + late, FLASH + 0.7 + late));
    const angle = -Math.PI / 2 + ((i - middle) / middle) * 1.5;
    const reach = open * (400 + (i % 2) * 46) * mix(1, 0.7, aside) + 6 * Math.sin(t * 1.6 + i * 1.3);
    blade(back, colour, cx + Math.cos(angle) * reach, 470 + Math.sin(angle) * reach * 0.92, angle, mix(1.18, 0.95, aside), alpha * clamp(open) * 0.95);
  }
  for (let i = 0; i < 26; i++) {
    const life = (t * 0.16 + chance(i, 7)) % 1;
    dot(back, colour, cx + (chance(i, 8) - 0.5) * 700 + 60 * Math.sin(life * 5 + i), FEET - life * 620, 90 + 120 * life, Math.sin(life * Math.PI) * 0.13 * alpha * ramp(t, 0.5, 1.6), 70 + 90 * life);
  }
}

// Two vines climb behind the hero and flower, arrows of light go up at the
// flash, and leaves turn in the air.
function vines({ back, front }: Layers, colour: string, cx: number, t: number, alpha: number, aside: number) {
  const grown = ease(ramp(t, 1.1, 4.2));
  for (const side of grown > 0 ? [-1, 1] : []) {
    const at = (u: number): [number, number] => [
      cx + side * (120 + 330 * mix(1, 0.82, aside) * Math.sin(u * 2.5) ** 0.9 + 22 * Math.sin(u * 13) + 4 * Math.sin(t + u * 6)),
      FEET - 10 - u * 900,
    ];
    back.globalAlpha = alpha;
    back.lineCap = "round";
    for (const [width, strength] of [[26, 0.16], [9, 0.45], [3.5, 1]]) {
      back.strokeStyle = `rgba(${colour},${strength})`;
      back.lineWidth = width;
      back.beginPath();
      for (let u = 0; u <= grown; u += 0.02) back.lineTo(...at(u));
      back.stroke();
    }
    for (let i = 1; i < 30 && i / 30 <= grown; i++) {
      const u = i / 30;
      const [x, y] = at(u);
      const way = i % 2 ? 1 : -1;
      leaf(back, colour, x, y, -1.57 + way * (0.9 + 0.3 * chance(i, 5)) + 0.07 * Math.sin(t * 1.5 + i), spring(ramp(grown, u, u + 0.12)) * (1.25 + 0.5 * chance(i, 6)), alpha);
      if (i % 4 === 2 && grown > u + 0.05) flower(back, x + way * 8, y, spring(ramp(grown, u + 0.05, u + 0.2)) * 1.15, alpha, i);
    }
  }
  for (let i = 0; i < 9; i++) {
    const life = ramp(t, FLASH + chance(i, 1) * 0.25, FLASH + 0.7 + chance(i, 1) * 0.5);
    if (life <= 0 || life >= 1) continue;
    const x = cx + (i - 4) * 115;
    const y = FEET - life * 1300;
    const shaft = front.createLinearGradient(0, y, 0, y + 260);
    shaft.addColorStop(0, "#fff");
    shaft.addColorStop(1, `rgba(${colour},0)`);
    front.globalAlpha = (1 - life) * alpha;
    front.fillStyle = shaft;
    front.beginPath();
    for (const [dx, dy] of [[0, -26], [11, 8], [3, 4], [2, 260], [-2, 260], [-3, 4], [-11, 8]]) front.lineTo(x + dx, y + dy);
    front.fill();
  }
  for (let i = 0; i < 34; i++) {
    const life = (t * (0.09 + 0.05 * chance(i, 2)) + chance(i, 9)) % 1;
    const angle = chance(i, 3) * 6.28 + life * 5;
    const x = cx + Math.cos(angle) * (180 + 330 * chance(i, 4));
    const g = Math.sin(angle) > 0 ? front : back;
    const shown = Math.sin(life * Math.PI) * alpha * ramp(t, 0.6, 1.8);
    if (i % 3) leaf(g, colour, x, FEET - life * 1050, angle * 2 + t, 0.55 + 0.5 * chance(i, 5), shown);
    else flower(g, x, FEET - life * 1050, 0.55, shown, t + i);
  }
}

// Stars circle the shadow, fall into it at the flash and stand around the
// hero as a slow, wide halo.
function stars({ back, front }: Layers, colour: string, cx: number, t: number, alpha: number, aside: number) {
  const count = 12;
  const open = spring(ramp(t, FLASH + 0.05, FLASH + 1));
  const wide = 400 * mix(1, 0.86, aside);
  for (let i = 0; i < count; i++) {
    const turn = (i / count) * Math.PI * 2;
    const before = t < FLASH;
    const angle = turn + (before ? t * 1.9 + t * t * 0.3 : t * 0.18);
    const pull = 1 - 0.8 * ease(ramp(t, FLASH - 0.5, FLASH));
    const x = cx + Math.cos(angle) * (before ? 430 * pull : wide * open);
    const y = before ? 580 + Math.sin(angle) * 130 * pull : 470 + Math.sin(angle) * wide * open;
    const g = before && Math.sin(angle) > 0 ? front : back;
    const shown = (before ? ease(ramp(t, 0.6 + i * 0.06, 1.3 + i * 0.06)) : clamp(open)) * alpha;
    const size = (i % 3 ? 30 : 48) * (0.9 + 0.1 * Math.sin(t * 2.2 + i * 1.7));
    dot(g, colour, x, y, size * 2.2, shown * 0.8);
    g.globalAlpha = clamp(shown);
    g.fillStyle = "#fff";
    g.beginPath();
    for (let p = 0; p < 8; p++) {
      const reach = p % 2 ? size * 0.16 : size * (p % 4 ? 0.62 : 1);
      g.lineTo(x + Math.sin((p / 8) * Math.PI * 2) * reach, y - Math.cos((p / 8) * Math.PI * 2) * reach);
    }
    g.fill();
  }
  if (t < FLASH) return;
  back.lineWidth = 3;
  back.strokeStyle = `rgba(${colour},1)`;
  back.globalAlpha = 0.55 * alpha * clamp(open);
  for (const reach of [1, 0.9]) {
    back.beginPath();
    back.arc(cx, 470, Math.max(0, wide * open * reach), 0, Math.PI * 2);
    back.stroke();
  }
}

const MAGIC = { blades, vines, stars };

// Sparks gather before the flash, burst with it, and go on rising after.
function sparks({ back, front }: Layers, colour: string, cx: number, t: number, alpha: number) {
  for (let i = 0; i < 70 && t < FLASH; i++) {
    const start = 0.5 + chance(i, 1) * 1.3;
    const life = ramp(t, start, start + 0.65);
    if (life <= 0 || life >= 1) continue;
    const angle = chance(i, 2) * Math.PI * 2 + life;
    const far = (1 - life * life) * (500 + 400 * chance(i, 3));
    dot(i % 2 ? front : back, i % 3 ? colour : GOLD, cx + Math.cos(angle) * far, 560 + Math.sin(angle) * far * 0.62, 5 + 9 * life, life * 1.3 * alpha);
  }
  const since = t - FLASH;
  for (let i = 0; i < 130 && since > 0 && since < 2.4; i++) {
    const angle = chance(i, 4) * Math.PI * 2;
    const far = ((300 + 1000 * chance(i, 5)) * (1 - Math.exp(-since * 2.2))) / 2.2;
    dot(i % 2 ? front : back, i % 3 ? GOLD : colour, cx + Math.cos(angle) * far, 520 + Math.sin(angle) * far * 0.85 + 110 * since * since, 4 + 9 * chance(i, 6), (1 - since / 2.4) ** 1.4 * 1.3 * alpha);
  }
  for (let i = 0; i < 40 && since > 0.2; i++) {
    const life = (t * 0.13 + chance(i, 11)) % 1;
    dot(i % 4 ? back : front, i % 3 ? GOLD : colour, cx + (chance(i, 12) - 0.5) * 900 + 40 * Math.sin(life * 6 + i), FEET - life * 900, 3 + 4 * chance(i, 13), Math.sin(life * Math.PI) * 0.9 * alpha * ramp(since, 0.2, 1));
  }
}

function shock(g: Ctx, colour: string, cx: number, t: number, alpha: number) {
  for (const late of [0, 0.22]) {
    const life = ramp(t, FLASH + late, FLASH + 1.2 + late);
    if (life <= 0 || life >= 1) continue;
    g.save();
    g.translate(cx, FEET - 6);
    g.scale(1, 0.25);
    g.globalAlpha = (1 - life) ** 1.5 * alpha;
    g.strokeStyle = `rgba(${late ? colour : GOLD},1)`;
    g.lineWidth = 46 * (1 - life) + 4;
    g.beginPath();
    g.arc(0, 0, 120 + settle(life) * 1150, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
}

// When each card lands, in seconds.
export const cardAt = (index: number) => 6.6 + index * 0.9;

export function drawHero(layers: Layers, look: Look, { t, cx, aside, alpha, cards }: { t: number; cx: number; aside: number; alpha: number; cards: { x: number; y: number }[] }) {
  const { back, front } = layers;
  rays(back, cx, 470, 0.5 * ramp(t, FLASH, FLASH + 0.8) * alpha * mix(1, 0.55, aside), t);
  circle(back, cx, look, ease(ramp(t, 0.4, 1.9)), alpha, t);
  pillar(back, cx, mix(30, 360, settle(ramp(t, FLASH - 0.1, FLASH + 0.5))), look.colour, ramp(t, FLASH - 0.15, FLASH) * (1 - ease(ramp(t, FLASH + 0.2, FLASH + 1.5))) * alpha);
  MAGIC[look.magic](layers, look.colour, cx, t, alpha, aside);
  sparks(layers, look.colour, cx, t, alpha);
  shock(front, look.colour, cx, t, alpha);
  // A spark from the hero's hand to each card as it lands.
  cards.forEach(({ x, y }, index) => {
    const lands = cardAt(index);
    const life = ramp(t, lands - 0.45, lands + 0.08);
    for (let j = 0; j < 7 && life > 0 && life < 1; j++) {
      const at = clamp(life - j * 0.045);
      dot(front, j ? look.colour : GOLD, mix(cx + 110, x, at), mix(560, y, at) - 150 * Math.sin(at * Math.PI), 30 - j * 3, 0.9 - j * 0.1);
    }
    dot(front, GOLD, x, y, 240, ramp(t, lands, lands + 0.08) * (1 - ramp(t, lands + 0.08, lands + 0.8)) * 0.9, 150);
  });
}

export function drawParty({ back, front }: Layers, t: number, alpha: number) {
  rays(back, 960, 430, 0.55 * ramp(t, 1.6, 2.6) * alpha, t, 20);
  pillar(back, 960, mix(40, 330, settle(ramp(t, 1.5, 2.4))), GOLD, ramp(t, 1.5, 1.9) * (1 - 0.72 * ease(ramp(t, 1.9, 3.2))) * alpha);
  for (let i = 0; i < 90; i++) {
    const life = (t * (0.12 + 0.1 * chance(i, 2)) + chance(i, 3)) % 1;
    dot(i % 3 ? back : front, GOLD, 300 + chance(i, 1) * 1320 + 30 * Math.sin(life * 6 + i), FEET + 60 - life * 1050, 3 + 6 * chance(i, 4), Math.sin(life * Math.PI) * alpha * ramp(t, 1.2, 2.6));
  }
}

// ---- the figure ----
const BOX = { width: 720, height: 1200, foot: 1140, tall: 1080, wide: 690 };

function loadPicture(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  return image.decode().then(() => image);
}

function sheetOf(width: number, height: number): [HTMLCanvasElement, Ctx] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })!];
}

// Where the figure is on its picture, whatever clear margin that has.
function trimmed(image: HTMLImageElement): [number, number, number, number] {
  const small = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
  const [w, h] = [Math.ceil(image.naturalWidth * small), Math.ceil(image.naturalHeight * small)];
  const [, g] = sheetOf(w, h);
  g.drawImage(image, 0, 0, w, h);
  const { data } = g.getImageData(0, 0, w, h);
  let [left, top, right, bottom] = [w, h, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 24) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  return right > left ? [left / small, top / small, (right - left) / small, (bottom - top) / small] : [0, 0, image.naturalWidth, image.naturalHeight];
}

export type Figure = { hero: HTMLCanvasElement; shadow: HTMLCanvasElement; aura: HTMLCanvasElement; framed: boolean };

// The hero in colour, as a shadow edged with light, and the glow behind.
function figureFrom(hero: HTMLCanvasElement, colour: string, framed: boolean): Figure {
  const tint = (ink: string) => {
    const [canvas, g] = sheetOf(BOX.width, BOX.height);
    g.drawImage(hero, 0, 0);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = ink;
    g.fillRect(0, 0, BOX.width, BOX.height);
    return [canvas, g] as const;
  };
  const [shadow, dark] = tint("rgb(9,7,16)");
  const [edge, rim] = tint(`rgb(${colour})`);
  rim.globalCompositeOperation = "destination-out";
  rim.filter = "blur(7px)";
  rim.drawImage(hero, 0, 0);
  // tint leaves "source-in" set, which would wipe the dark inside.
  dark.globalCompositeOperation = "lighter";
  dark.drawImage(edge, 0, 0);
  dark.drawImage(edge, 0, 0);
  const [aura, g] = sheetOf(BOX.width / 4, BOX.height / 4);
  g.filter = "blur(7px)";
  g.drawImage(tint(`rgba(${colour},0.85)`)[0], 0, 0, aura.width, aura.height);
  return { hero, shadow, aura, framed };
}

// The full figure if the host has one, else the portrait in a gold frame.
export async function loadFigure(full: string, portraits: readonly string[], colour: string): Promise<Figure | null> {
  const [hero, g] = sheetOf(BOX.width, BOX.height);
  g.imageSmoothingQuality = "high";
  const body = await loadPicture(full).catch(() => null);
  if (body) {
    const [x, y, w, h] = trimmed(body);
    const scale = Math.min(BOX.tall / h, BOX.wide / w);
    g.drawImage(body, x, y, w, h, (BOX.width - w * scale) / 2, BOX.foot - h * scale, w * scale, h * scale);
    return figureFrom(hero, colour, false);
  }
  for (const src of portraits) {
    const face = await loadPicture(src).catch(() => null);
    if (!face) continue;
    const side = 640;
    const [left, top] = [(BOX.width - side) / 2, 250];
    const cut = Math.min(face.naturalWidth, face.naturalHeight);
    g.beginPath();
    g.roundRect(left, top, side, side, 48);
    g.save();
    g.clip();
    g.drawImage(face, (face.naturalWidth - cut) / 2, 0, cut, cut, left, top, side, side);
    g.restore();
    g.lineWidth = 8;
    g.strokeStyle = "#e9c65a";
    g.stroke();
    return figureFrom(hero, colour, true);
  }
  return null;
}
