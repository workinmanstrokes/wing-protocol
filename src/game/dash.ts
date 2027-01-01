/**
 * Dash and graze: the two rules that make dodging a skill. A dash is a short
 * untouchable burst on its own cooldown. A graze is an enemy shot that passes
 * close without hitting; each one charges Overdrive, so flying near danger pays
 * more than running from it. Pure.
 */
export const DASH = {
  speed: 820,
  time: 0.17,
  /** A little longer than the burst, so the exit is safe too. */
  invuln: 0.26,
  cooldown: 1.7,
} as const;

/** Extra reach past the hitbox that still counts as a near miss. */
export const GRAZE_REACH = 30;
/** Overdrive charge per graze; a kill is worth 1. */
export const GRAZE_CHARGE = 1.5;

/** Dash heading: where the thumb points, else where the mech is already going, else along the guns. */
export function dashAngle(moveX: number, moveY: number, vx: number, vy: number, aim: number): number {
  if (Math.hypot(moveX, moveY) > 0.15) return Math.atan2(moveY, moveX);
  if (Math.hypot(vx, vy) > 40) return Math.atan2(vy, vx);
  return aim;
}

/** A shot at distance `d` from the player that did not hit. */
export function isGraze(d: number, hitR: number): boolean {
  return d >= hitR && d < hitR + GRAZE_REACH;
}

/** A touch on the aim side that is short and still is a dash, not an aim. */
export function isDashTap(ms: number, movedPx: number): boolean {
  return ms < 220 && movedPx < 14;
}
