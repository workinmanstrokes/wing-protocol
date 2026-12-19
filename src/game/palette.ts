/**
 * Threat readability palette (docs/tester-submission.md "Visuals"): hostile shots are
 * bright magenta with a white core, enemies carry a warm red-orange halo with a light
 * outline, and sector floors sit dark enough for both to pop.
 */
export const THREAT = {
  /** Glow and trail color of every hostile shot. */
  shotGlow: "#ff2bd6",
  /** Solid core drawn over the glow. */
  shotCore: "#ffffff",
  /** Core disc radius as a multiple of the shot's hit radius (core == hitbox). */
  shotCoreMul: 1,
  /** Glow radius as a multiple of the shot's hit radius. */
  shotDrawMul: 4.5,
  /** Warm halo fill under every enemy. */
  enemyBody: "#ff5a36",
  /** Light outline ring around every enemy. */
  enemyOutline: "#ffe2d0",
} as const;

/** Floor base colors for sectors 1-3. */
export const SECTOR_FLOORS: readonly string[] = ["#0f1115", "#0d111b", "#140d0c"];

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relLuminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG 2 contrast ratio between two #rrggbb colors (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
