import assert from "node:assert/strict";
import test from "node:test";
import { SECTOR_FLOORS, THREAT, contrastRatio } from "./palette.ts";

const OLD_FLOORS = ["#15171c", "#131826", "#1c1412"];

function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const mx = Math.max(r, g, b);
  const d = mx - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function luminance(hex: string): number {
  return contrastRatio(hex, "#000000");
}

test("enemy shots are magenta with a white core", () => {
  const h = hue(THREAT.shotGlow);
  assert.ok(h >= 290 && h <= 330, `hue ${h}`);
  assert.equal(THREAT.shotCore, "#ffffff");
});

test("shots stand out on every sector floor", () => {
  assert.equal(SECTOR_FLOORS.length, 3);
  for (const f of SECTOR_FLOORS) assert.ok(contrastRatio(THREAT.shotGlow, f) >= 4.5, `${THREAT.shotGlow} on ${f}`);
});

test("enemies stand out on every sector floor", () => {
  for (const f of SECTOR_FLOORS) {
    assert.ok(contrastRatio(THREAT.enemyBody, f) >= 3, `${THREAT.enemyBody} on ${f}`);
    assert.ok(contrastRatio(THREAT.enemyOutline, f) >= 7, `${THREAT.enemyOutline} on ${f}`);
  }
});

test("floors are darker than before", () => {
  SECTOR_FLOORS.forEach((f, i) => assert.ok(luminance(f) < luminance(OLD_FLOORS[i]!), `${f} vs ${OLD_FLOORS[i]}`));
});

test("enemy shots draw a hitbox-sized white core inside a wider glow", () => {
  assert.equal(THREAT.shotCoreMul, 1);
  assert.ok(THREAT.shotDrawMul >= 4 && THREAT.shotDrawMul <= 5, `glow ${THREAT.shotDrawMul}`);
});

test("contrast ratio matches WCAG endpoints", () => {
  assert.ok(Math.abs(contrastRatio("#ffffff", "#000000") - 21) < 1e-9);
  assert.equal(contrastRatio("#777777", "#777777"), 1);
  assert.equal(contrastRatio("#000000", "#ffffff"), contrastRatio("#ffffff", "#000000"));
});
