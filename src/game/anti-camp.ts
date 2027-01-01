/**
 * Keeps a parked mech from being the best strategy. Auto-aim and the wingmen
 * clear most of sector 1 on their own, so a player who stays on one spot gets
 * ranged by artillery. Anyone who keeps moving never sees it. Pure.
 */
export const CAMP = {
  /** Leaving this radius (world px) counts as moving and clears the lock. */
  radius: 90,
  /** Seconds on one spot before the first shell. */
  grace: 4,
  /** Seconds between shells while the player still refuses to move. */
  repeat: 1.8,
  /** Warning time: the circle is on the ground this long before it lands. */
  delay: 0.95,
  blast: 78,
  dmg: 15,
} as const;

export interface CampState {
  x: number;
  y: number;
  t: number;
}

/** Advance the lock in place. Returns true on the step a shell should be called in. */
export function stepCamp(s: CampState, px: number, py: number, dt: number, exempt = false): boolean {
  if (exempt || Math.hypot(px - s.x, py - s.y) > CAMP.radius) {
    s.x = px;
    s.y = py;
    s.t = 0;
    return false;
  }
  s.t += dt;
  if (s.t < CAMP.grace) return false;
  s.t = CAMP.grace - CAMP.repeat;
  return true;
}
