/**
 * Large floor markings on top of the tiled plates: landing pads, hazard strips,
 * lit vents, pipe runs and craters. One per 560 px cell, chosen by a hash, so
 * the yard has landmarks and speed is visible. Each design is rasterised once.
 */
import { cachedSprite, drawSprite, withAlpha } from "./render";

const CELL = 560;
const BOX = 380;

interface Look {
  paint: string;
  glow: string;
  dark: string;
  tag: string;
}

const LOOKS: Look[] = [
  { paint: "#cfe3ec", glow: "#5ec8e8", dark: "#0c1216", tag: "Y" },
  { paint: "#c3ccff", glow: "#8f9cff", dark: "#0b0d20", tag: "S" },
  { paint: "#ffcfb0", glow: "#ff7a3a", dark: "#170a07", tag: "R" },
];

function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Ctx = CanvasRenderingContext2D;

function stripes(ctx: Ctx, x: number, y: number, w: number, h: number, color: string) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  for (let i = x - h; i < x + w; i += 30) {
    ctx.beginPath();
    ctx.moveTo(i, y + h);
    ctx.lineTo(i + 15, y + h);
    ctx.lineTo(i + 15 + h, y);
    ctx.lineTo(i + h, y);
    ctx.fill();
  }
  ctx.restore();
}

function pool(ctx: Ctx, x: number, y: number, r: number, color: string, a: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, withAlpha(color, a));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

const DESIGNS: ((ctx: Ctx, k: Look, v: number) => void)[] = [
  // landing pad
  (ctx, k, v) => {
    pool(ctx, 0, 0, 185, k.glow, 0.16);
    ctx.strokeStyle = withAlpha(k.paint, 0.3);
    ctx.lineWidth = 7;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 132, i * (Math.PI / 2) + 0.16, (i + 1) * (Math.PI / 2) - 0.16);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 112, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = withAlpha(k.paint, 0.26);
    ctx.font = '700 96px "Rajdhani", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${k.tag}${v + 1}`, 0, 6);
    ctx.fillStyle = withAlpha(k.glow, 0.9);
    for (let i = 0; i < 4; i++) ctx.fillRect(Math.cos(i * Math.PI / 2) * 132 - 5, Math.sin(i * Math.PI / 2) * 132 - 5, 10, 10);
  },
  // hazard strip with a lane arrow
  (ctx, k) => {
    ctx.fillStyle = withAlpha(k.dark, 0.55);
    ctx.fillRect(-170, -34, 340, 68);
    stripes(ctx, -170, -34, 340, 16, withAlpha("#ffc23a", 0.34));
    stripes(ctx, -170, 18, 340, 16, withAlpha("#ffc23a", 0.34));
    ctx.fillStyle = withAlpha(k.paint, 0.22);
    for (const x of [-90, 0, 90]) {
      ctx.beginPath();
      ctx.moveTo(x - 14, -11);
      ctx.lineTo(x + 10, 0);
      ctx.lineTo(x - 14, 11);
      ctx.fill();
    }
  },
  // lit vent bank
  (ctx, k) => {
    pool(ctx, 0, 0, 170, k.glow, 0.34);
    ctx.fillStyle = k.dark;
    ctx.fillRect(-84, -58, 168, 116);
    ctx.strokeStyle = withAlpha(k.paint, 0.22);
    ctx.lineWidth = 4;
    ctx.strokeRect(-84, -58, 168, 116);
    for (let i = 0; i < 6; i++) {
      const g = ctx.createLinearGradient(-70, 0, 70, 0);
      g.addColorStop(0, withAlpha(k.glow, 0.15));
      g.addColorStop(0.5, withAlpha(k.glow, 0.75));
      g.addColorStop(1, withAlpha(k.glow, 0.15));
      ctx.fillStyle = g;
      ctx.fillRect(-70, -44 + i * 16, 140, 7);
    }
  },
  // crater with cracks
  (ctx, k, v) => {
    pool(ctx, 0, 0, 150, "#000000", 0.4);
    ctx.fillStyle = withAlpha(k.dark, 0.5);
    ctx.beginPath();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = 52 + hash(i, v, 5) * 26;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.fill();
    ctx.strokeStyle = withAlpha(k.paint, 0.14);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = withAlpha(k.dark, 0.5);
    for (let i = 0; i < 7; i++) {
      let a = (i / 7) * Math.PI * 2 + hash(i, v, 9);
      let x = Math.cos(a) * 58;
      let y = Math.sin(a) * 58;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let j = 0; j < 4; j++) {
        a += (hash(i, j, v) - 0.5) * 1.1;
        x += Math.cos(a) * 26;
        y += Math.sin(a) * 26;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    pool(ctx, 0, 0, 46, k.glow, 0.28);
  },
  // pipe run
  (ctx, k) => {
    for (const [y, r] of [[-26, 11], [0, 15], [30, 9]] as const) {
      const g = ctx.createLinearGradient(0, y - r, 0, y + r);
      g.addColorStop(0, withAlpha(k.paint, 0.4));
      g.addColorStop(0.35, withAlpha(k.paint, 0.16));
      g.addColorStop(1, withAlpha(k.dark, 0.95));
      ctx.fillStyle = withAlpha(k.dark, 0.5);
      ctx.fillRect(-178, y - r + 6, 356, r * 2 + 4);
      ctx.fillStyle = g;
      ctx.fillRect(-180, y - r, 360, r * 2);
    }
    for (const x of [-150, -20, 120]) {
      ctx.fillStyle = k.dark;
      ctx.fillRect(x, -42, 16, 86);
      ctx.fillStyle = withAlpha(k.glow, 0.85);
      ctx.fillRect(x + 5, -4, 6, 8);
    }
  },
];

export function drawDecals(ctx: Ctx, sector: number, x0: number, y0: number, x1: number, y1: number) {
  const look = LOOKS[sector] ?? LOOKS[0]!;
  const pad = BOX / 2;
  for (let gx = Math.floor((x0 - pad) / CELL); gx * CELL < x1 + pad; gx++) {
    for (let gy = Math.floor((y0 - pad) / CELL); gy * CELL < y1 + pad; gy++) {
      const pick = hash(gx, gy, sector + 1);
      if (pick > 0.9) continue; // some bare floor, so the marked plates stand out
      const d = Math.floor((pick / 0.9) * DESIGNS.length);
      const v = Math.floor(hash(gx, gy, 40 + sector) * 4);
      const x = gx * CELL + CELL / 2 + (hash(gx, gy, 71) - 0.5) * 150;
      const y = gy * CELL + CELL / 2 + (hash(gx, gy, 72) - 0.5) * 150;
      if (x < x0 - pad || x > x1 + pad || y < y0 - pad || y > y1 + pad) continue;
      const spr = cachedSprite(`decal:${sector}:${d}:${v}`, BOX, (c) => DESIGNS[d]!(c, look, v), 1.25);
      drawSprite(ctx, spr, x, y, d === 1 || d === 4 ? (v % 2) * (Math.PI / 2) : 0);
    }
  }
}
