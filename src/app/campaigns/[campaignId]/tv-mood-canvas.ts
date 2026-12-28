// The one canvas over the map on the TV (TvMood.tsx): flickering lights,
// glitter, mist and weather. Everything soft is drawn once into a small
// picture and only copied after that, with no blur, filter or blend, and
// thirty times a second at most: the computer behind a TV often encodes the
// same picture for the network while it runs the game.
import { moves, type Falling, type Mood } from "@/app/campaigns/[campaignId]/tv-mood-logic";
import type { Scenery } from "@/lib/scene/scenery-logic";

// Everything is laid out on a picture this wide, whatever the screen.
const ACROSS = 1536;
const WIDEST = 1280;
const FRAME_MS = 31;
// How far a flame lights its surroundings.
const REACH = { candle: 120, lamp: 160, fire: 245 };
const GLOW = { violet: "150,120,255", blue: "90,160,255", green: "60,230,170", red: "255,80,70", white: "225,235,255" };
const LEAVES = ["#c4562a", "#d98a34", "#a83c22", "#8d9a3e"];
const DROPS: Record<Falling, number> = { rain: 300, storm: 460, snow: 280, fog: 20 };

type Bit = { x: number; y: number; life: number; phase: number; size: number; hue: number };
export type MoodShown = { mood: Mood; scenery: Scenery | null };

const random = Math.random;
const many = (count: number, make: () => Bit) => Array.from({ length: count }, make);

// How much of the darkening a map can take, from 0.45 to 1, by how bright its
// middle is: many are painted dark already, and night over those left nothing
// to see. The edge is not asked, being paper or black.
export function dimmable(picture: HTMLImageElement): number {
  const small = document.createElement("canvas");
  small.width = small.height = 24;
  const pen = small.getContext("2d", { willReadFrequently: true });
  if (!pen) return 1;
  const { naturalWidth: width, naturalHeight: height } = picture;
  pen.drawImage(picture, width * 0.2, height * 0.2, width * 0.6, height * 0.6, 0, 0, 24, 24);
  try {
    const { data } = pen.getImageData(0, 0, 24, 24);
    let light = 0;
    for (let at = 0; at < data.length; at += 4) light += data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11;
    return Math.min(1, Math.max(0.45, light / (24 * 24) / 90));
  } catch {
    return 0.75;
  }
}

export function startMood(canvas: HTMLCanvasElement, picture: HTMLImageElement, width: number, still: boolean) {
  const height = (ACROSS * picture.naturalHeight) / picture.naturalWidth;
  canvas.width = Math.max(1, Math.min(WIDEST, Math.round(width)));
  canvas.height = Math.max(1, Math.round((canvas.width * height) / ACROSS));
  const draw = canvas.getContext("2d");
  const scale = canvas.width / ACROSS;
  draw?.scale(scale, scale);

  const soft = new Map<string, HTMLCanvasElement>();
  function dot(colour: string, x: number, y: number, across: number, alpha: number, down = across) {
    if (!draw || alpha <= 0.004) return;
    let sprite = soft.get(colour);
    if (!sprite) {
      sprite = document.createElement("canvas");
      sprite.width = sprite.height = 128;
      const pen = sprite.getContext("2d")!;
      const fade = pen.createRadialGradient(64, 64, 0, 64, 64, 64);
      fade.addColorStop(0, `rgba(${colour},1)`);
      fade.addColorStop(0.35, `rgba(${colour},0.35)`);
      fade.addColorStop(1, `rgba(${colour},0)`);
      pen.fillStyle = fade;
      pen.fillRect(0, 0, 128, 128);
      soft.set(colour, sprite);
    }
    draw.globalAlpha = Math.min(1, alpha);
    draw.drawImage(sprite, x - across, y - down, across * 2, down * 2);
  }

  // The blank paper a room is drawn on, by the colour along the picture's
  // edge. Null when the map fills the picture, or its pixels may not be read.
  const paper = (() => {
    const small = document.createElement("canvas");
    small.width = small.height = 32;
    const pen = small.getContext("2d", { willReadFrequently: true });
    if (!pen) return null;
    pen.drawImage(picture, 0, 0, 32, 32);
    try {
      const { data } = pen.getImageData(0, 0, 32, 32);
      const edge = Array.from({ length: 32 }, (_, at) => [at, 31 * 32 + at, at * 32, at * 32 + 31]).flat();
      const mean = [0, 1, 2].map((part) => edge.reduce((sum, at) => sum + data[at * 4 + part], 0) / edge.length);
      return (mean[0] + mean[1] + mean[2]) / 3 > 140 ? mean : null;
    } catch {
      return null;
    }
  })();

  // Lamplight stops at the walls: bright paper outside them would shine like
  // a second sun.
  function darkPaper(pen: CanvasRenderingContext2D, side: number) {
    if (!paper) return;
    const spot = pen.getImageData(0, 0, side, side);
    const { data } = spot;
    for (let at = 0; at < data.length; at += 4) {
      const off = Math.hypot(data[at] - paper[0], data[at + 1] - paper[1], data[at + 2] - paper[2]);
      if (off < 90) data[at + 3] *= 0.12 + 0.88 * Math.max(0, (off - 50) / 40);
    }
    pen.putImageData(spot, 0, 0);
  }

  // The map around a flame as it is painted, bright, with a warm cast: laid
  // over the darkened map it reads as light, and flickers by its alpha alone.
  function litSpot(x: number, y: number, reach: number): HTMLCanvasElement {
    const spot = document.createElement("canvas");
    const side = Math.max(2, Math.ceil(reach * 2 * scale));
    spot.width = spot.height = side;
    const pen = spot.getContext("2d")!;
    const k = picture.naturalWidth / ACROSS;
    pen.drawImage(picture, (x - reach) * k, (y - reach) * k, reach * 2 * k, reach * 2 * k, 0, 0, side, side);
    darkPaper(pen, side);
    const round = (stops: [number, string][]) => {
      const fade = pen.createRadialGradient(side / 2, side / 2, 0, side / 2, side / 2, side / 2);
      stops.forEach(([at, colour]) => fade.addColorStop(at, colour));
      pen.fillStyle = fade;
      pen.fillRect(0, 0, side, side);
    };
    pen.globalCompositeOperation = "source-atop";
    round([[0, "rgba(255,154,60,0.42)"], [0.8, "rgba(255,122,28,0)"]]);
    pen.globalCompositeOperation = "destination-in";
    round([[0.08, "rgba(0,0,0,1)"], [0.45, "rgba(0,0,0,0.62)"], [1, "rgba(0,0,0,0)"]]);
    return spot;
  }

  let shown: MoodShown | null = null;
  let spots: { x: number; y: number; reach: number; phase: number; picture: HTMLCanvasElement }[] = [];
  let sparks: Bit[] = [];
  let glints: Bit[] = [];
  let clouds: Bit[] = [];
  let mist: Bit[] = [];
  let leaves: Bit[] = [];
  let flies: Bit[] = [];
  let drops: Bit[] = [];
  let falling: Falling | null = null;
  // Light and weather ease in and out, so neither jumps with the clock.
  let glow = 0;
  let fall = 0;
  let frame = 0;
  let last = 0;

  const bit = (): Bit => ({ x: random() * ACROSS, y: random() * height, life: random(), phase: random() * 6.3, size: random(), hue: random() });

  // Somewhere on the water, a large pool more often than a small one.
  function onWater(): { x: number; y: number } {
    const blocks = shown?.scenery?.water ?? [];
    const area = (b: (typeof blocks)[number]) => (b.right - b.left) * (b.bottom - b.top);
    let pick = random() * blocks.reduce((sum, block) => sum + area(block), 0);
    const block = blocks.find((each) => (pick -= area(each)) <= 0) ?? blocks[0];
    return { x: (block.left + random() * (block.right - block.left)) * ACROSS, y: (block.top + random() * (block.bottom - block.top)) * height };
  }

  function layOut(scenery: Scenery | null) {
    spots = (scenery?.lights ?? []).map(({ x, y, kind }) => ({ x: x * ACROSS, y: y * height, reach: REACH[kind], phase: random() * 6.3, picture: litSpot(x * ACROSS, y * height, REACH[kind]) }));
    sparks = (scenery?.lights ?? []).filter((light) => light.kind === "fire").flatMap(({ x, y }) => many(12, () => ({ ...bit(), x: x * ACROSS, y: y * height })));
    const wet = (scenery?.water ?? []).reduce((sum, block) => sum + (block.right - block.left) * (block.bottom - block.top), 0);
    glints = wet > 0 ? many(Math.min(80, Math.ceil(wet * 260)), () => ({ ...bit(), ...onWater() })) : [];
  }

  function show(next: MoodShown) {
    const before = shown;
    shown = next;
    if (!before || before.scenery !== next.scenery) layOut(next.scenery);
    const { mood } = next;
    if (mood.clouds && !clouds.length) clouds = [0, 1, 2].map((at) => ({ ...bit(), x: at * 620 + random() * 200 }));
    if (mood.mist && !mist.length) mist = many(20, bit);
    if (mood.fireflies && !flies.length) flies = many(26, bit);
    if (leaves.length !== mood.leaves) leaves = many(mood.leaves, bit);
    if (still) {
      glow = mood.lit ? 1 : 0;
      paint(0, 0);
    } else if (!frame) {
      last = 0;
      frame = requestAnimationFrame(tick);
    }
  }

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (now - last < FRAME_MS) return;
    const dt = last ? Math.min(66, now - last) : FRAME_MS;
    last = now;
    if (!shown) return;
    const { mood, scenery } = shown;
    if (mood.falling !== falling) {
      fall = Math.max(0, fall - dt / 1500);
      if (fall === 0) {
        falling = mood.falling;
        drops = falling ? many(DROPS[falling], bit) : [];
      }
    } else if (falling) {
      fall = Math.min(1, fall + dt / 2500);
    }
    glow = mood.lit ? Math.min(1, glow + dt / 3000) : Math.max(0, glow - dt / 3000);
    paint(now / 1000, dt);
    if (!moves(mood, scenery) && !falling && glow === (mood.lit ? 1 : 0)) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function paint(time: number, dt: number) {
    if (!draw || !shown) return;
    const { mood, scenery } = shown;
    draw.clearRect(0, 0, ACROSS, height);
    if (glow > 0) {
      for (const { x, y, reach, phase, picture: spot } of spots) {
        const flicker = still ? 0.92 : 0.86 + 0.08 * Math.sin(time * 7.3 + phase) + 0.05 * Math.sin(time * 13.1 + phase * 2) + 0.03 * Math.sin(time * 2.1 + phase * 3);
        draw.globalAlpha = glow * Math.min(1, flicker);
        draw.drawImage(spot, x - reach, y - reach, reach * 2, reach * 2);
      }
    }
    (scenery?.glows ?? []).forEach(({ x, y, colour }, at) => dot(GLOW[colour], x * ACROSS, y * height, 135, (mood.lit ? 0.26 : 0.12) + (still ? 0 : 0.1 * Math.sin(time * 0.7 + at * 1.9))));
    if (!still) {
      if (mood.clouds) paintClouds(dt);
      paintWater(dt, mood.lit);
      if (mood.mist) paintMist(time, dt);
      paintSmoke(time);
      if (mood.embers) paintSparks(dt);
      if (leaves.length) paintLeaves(time, dt, mood);
      if (mood.fireflies) paintFlies(time);
      if (falling) paintFalling(falling, dt);
    }
    draw.globalAlpha = 1;
  }

  function paintClouds(dt: number) {
    for (const cloud of clouds) {
      const across = 300 + cloud.size * 120;
      cloud.x += dt * 0.016;
      if (cloud.x > ACROSS + across * 2) cloud.x = -across * 2;
      for (const [x, y, size] of [[0, 0, 1], [-0.55, 0.16, 0.7], [0.6, -0.1, 0.75]]) {
        dot("8,12,26", cloud.x + x * across, cloud.y + y * across, across * size * 1.25, 0.5, across * size * 0.8);
      }
    }
  }

  function paintWater(dt: number, dark: boolean) {
    if (!glints.length) return;
    draw!.strokeStyle = dark ? "#cfe0ff" : "#ffffff";
    draw!.lineWidth = 1.8;
    draw!.lineCap = "round";
    for (const glint of glints) {
      glint.life += (dt / 1000) * (0.3 + glint.size * 0.42);
      if (glint.life > 1) Object.assign(glint, { life: 0 }, onWater());
      const half = 8 + glint.size * 5;
      draw!.globalAlpha = Math.sin(glint.life * Math.PI) ** 2 * (dark ? 0.3 : 0.6);
      draw!.beginPath();
      draw!.moveTo(glint.x - half, glint.y);
      draw!.quadraticCurveTo(glint.x, glint.y - 2.5, glint.x + half, glint.y);
      draw!.stroke();
    }
  }

  // Thickest in the middle: a map's edge is paper or rock.
  function paintMist(time: number, dt: number) {
    for (const puff of mist) {
      const across = 200 + puff.size * 190;
      puff.x += dt * 0.009;
      if (puff.x > ACROSS * 0.92) puff.x = ACROSS * 0.08;
      const within = 1 - ((puff.x / ACROSS - 0.5) / 0.42) ** 2 - ((puff.y / height - 0.5) / 0.4) ** 2;
      dot("150,168,190", puff.x, puff.y + 14 * Math.sin(time * 0.12 + puff.phase), across, Math.max(0, within) * (0.18 + 0.06 * Math.sin(time * 0.25 + puff.phase)), across / 2);
    }
  }

  function paintSmoke(time: number) {
    (shown?.scenery?.chimneys ?? []).forEach((chimney, at) => {
      for (let puff = 0; puff < 7; puff += 1) {
        const life = (time / 9 + puff / 7 + at * 0.37) % 1;
        dot("180,178,182", chimney.x * ACROSS + life * 85 + 6 * Math.sin(time * 0.5 + puff), chimney.y * height - life * 130, 12 + life * 46, Math.sin(life * Math.PI) * 0.24);
      }
    });
  }

  function paintSparks(dt: number) {
    for (const spark of sparks) {
      spark.life += (dt / 2600) * (0.7 + 0.3 * Math.sin(spark.phase * 9));
      if (spark.life > 1) Object.assign(spark, { life: 0, phase: random() * 6.3 });
      const { life, phase } = spark;
      dot("255,150,60", spark.x + Math.sin(phase + life * 4) * (6 + life * 22) + life * 13, spark.y - life * 100, 5.5 * (1 - life * 0.4), (1 - life) * 0.95);
    }
  }

  function paintLeaves(time: number, dt: number, mood: Mood) {
    for (const leaf of leaves) {
      leaf.life += (dt / 9000) * (mood.gale ? 2.2 : 1);
      leaf.x += dt * (0.012 + 0.012 * Math.sin(time * 0.8 + leaf.phase)) * (mood.gale ? 4 : 1);
      leaf.y += dt * 0.011;
      if (leaf.life > 1 || leaf.x > ACROSS || leaf.y > height) Object.assign(leaf, bit(), { life: 0 });
      const near = 1.35 - leaf.life * 0.65;
      const seen = Math.min(1, leaf.life * 8, (1 - leaf.life) * 5) * (mood.washes.includes("night") ? 0.4 : mood.lit ? 0.7 : 0.95);
      const drop = (1 - leaf.life) * 26;
      const turn = leaf.phase + Math.sin(time * 0.9 + leaf.phase) * 0.9;
      const across = 9 * near * (0.55 + 0.45 * Math.abs(Math.sin(time * 1.3 + leaf.phase)));
      // Its shadow on the ground first, which comes nearer as it falls.
      for (const shadow of [true, false]) {
        draw!.globalAlpha = seen * (shadow ? 0.28 : 1);
        draw!.fillStyle = shadow ? "#000" : LEAVES[Math.floor(leaf.hue * LEAVES.length)];
        draw!.beginPath();
        draw!.ellipse(leaf.x + (shadow ? drop * 0.6 : 0), leaf.y + (shadow ? drop : 0), across, 5 * near, turn, 0, 6.3);
        draw!.fill();
      }
    }
  }

  function paintFlies(time: number) {
    for (const fly of flies) {
      const pace = 0.6 + fly.size * 0.8;
      const seen = Math.max(0, Math.sin(time * pace + fly.phase)) ** 3;
      const x = fly.x + 34 * Math.sin(time * 0.21 * pace + fly.phase) + 12 * Math.sin(time * 0.7 + fly.phase * 3);
      const y = fly.y + 26 * Math.cos(time * 0.17 * pace + fly.phase * 2);
      dot("200,240,90", x, y, 20, seen * 0.55);
      dot("250,255,190", x, y, 4.5, seen);
    }
  }

  function paintFalling(kind: Falling, dt: number) {
    if (kind === "rain" || kind === "storm") {
      // Three depths, one stroke each: hundreds of strokes cost more.
      const slant = kind === "storm" ? 0.3 : 0.05;
      for (const depth of [0, 1, 2]) {
        const near = 0.5 + depth * 0.2;
        draw!.strokeStyle = "rgb(196,214,238)";
        draw!.globalAlpha = fall * (0.16 + 0.34 * near);
        draw!.lineWidth = 0.7 + 0.9 * near;
        draw!.beginPath();
        for (let at = depth; at < drops.length; at += 3) {
          const drop = drops[at];
          const speed = 0.9 * (kind === "storm" ? 1.35 : 1) * near;
          drop.y += speed * dt;
          drop.x += speed * slant * dt;
          if (drop.y > height + 16) {
            drop.y = -48;
            drop.x = random() * ACROSS * 1.2 - ACROSS * 0.15;
          }
          const long = 20 + 24 * near;
          draw!.moveTo(drop.x, drop.y);
          draw!.lineTo(drop.x - long * slant, drop.y - long);
        }
        draw!.stroke();
      }
    } else if (kind === "snow") {
      draw!.fillStyle = "rgb(244,248,255)";
      for (const flake of drops) {
        const near = 0.4 + flake.size * 0.6;
        flake.phase += dt / 900;
        flake.y += 0.06 * near * dt;
        flake.x += Math.sin(flake.phase) * 0.016 * dt;
        if (flake.y > height + 8) Object.assign(flake, { y: -8, x: random() * ACROSS });
        draw!.globalAlpha = fall * (0.55 + 0.45 * near);
        draw!.beginPath();
        draw!.arc(flake.x, flake.y, 1 + 2.7 * near * near, 0, 6.3);
        draw!.fill();
      }
    } else {
      for (const bank of drops) {
        const across = 270 + 210 * bank.size;
        bank.phase += dt / 7000;
        bank.x += 0.018 * (0.4 + bank.size * 0.6) * dt;
        if (bank.x > ACROSS + across) bank.x = -across;
        dot("214,222,232", bank.x, bank.y, across, fall * (0.3 + 0.12 * Math.sin(bank.phase)), across * 0.6);
      }
    }
  }

  return {
    show,
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
