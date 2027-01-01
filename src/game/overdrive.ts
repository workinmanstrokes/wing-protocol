/**
 * Overdrive is earned: kills fill a charge, taking a hit drains it, and nothing
 * charges while it is already running. Later sectors have more to shoot, so
 * they ask for more kills. Pure.
 */
export const OVERDRIVE = { time: 5.5, fire: 1.6, speed: 1.32, hitKeep: 0.55 } as const;

export function overdriveNeed(sector: number): number {
  return 16 + 10 * Math.max(0, sector);
}
