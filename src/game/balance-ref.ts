/**
 * Fixed sector-1 pressure for balance-sim.ts. The sim compares mechs with each
 * other, so its yardstick must not move when the live pacing does. These are the
 * 0.2 numbers, frozen. The live budget is in sector-balance.ts. Pure.
 */
import type { TrashKind } from "./sector-balance.ts";

/** Sector 1 never has more than this many non-boss hulls, surge included. */
export const REF_CAP = 12;

/**
 * How many non-boss hulls may be alive at once.
 * Sector 1 ramps from 7 to a hard 12. The surge flag does not raise it, and
 * scripted elites must promote a hull already on the field once it is full.
 * Later sectors stay high enough that the cap does not change their fights.
 */
export function refAliveCap(sector: number, time: number, _surging = false): number {
  if (sector > 0) return 96;
  const u = Math.min(1, Math.max(0, time / 100));
  const s = u * u * (3 - 2 * u);
  return Math.min(REF_CAP, Math.round(7 + s * 5));
}

/** Seconds between trash spawns, before the pace multiplier. */
export function refBaseSpawnInterval(intensity: number, sector: number): number {
  const raw = Math.max(0.12, 0.85 - intensity * 0.68);
  if (sector > 0) return raw;
  // Sector 1 opens slower and never snaps to the late-run floor.
  return Math.max(0.48, raw * 1.1);
}

/**
 * Trash mix. Sector 1 is drones, then walkers, then a few pairs — not a
 * random brick of chargers and six-packs. Later sectors keep the old mix.
 */
export function refTrashKind(sector: number, time: number, _progress: number, roll: number): TrashKind {
  if (sector <= 0) {
    if (time < 22) return "drone";
    if (time < 58) return roll < 0.22 ? "walker" : "drone";
    if (time < 78) return roll < 0.08 ? "swarm" : roll < 0.32 ? "walker" : "drone";
    return roll < 0.1 ? "swarm" : roll < 0.16 ? "charger" : roll < 0.4 ? "walker" : "drone";
  }
  if (sector === 1) {
    if (roll < 0.16) return "swarm";
    if (roll < 0.3) return "charger";
    if (roll < 0.42) return "sniper";
    if (roll < 0.6) return "walker";
    if (roll < 0.68) return "shielder";
    return "drone";
  }
  if (roll < 0.14) return "swarm";
  if (roll < 0.26) return "charger";
  if (roll < 0.38) return "sniper";
  if (roll < 0.5) return "shielder";
  if (roll < 0.66) return "crawler";
  if (roll < 0.8) return "walker";
  return "drone";
}

/** Extra bodies a swarm roll pulls in. Sector 1 stays a pair, not a pack of six. */
export function refSwarmExtras(sector: number, time: number): number {
  if (sector <= 0) return time < 80 ? 1 : 2;
  return 5;
}

/** Random elite rolls. Sector 1 uses the authored beats only, so seeds stop spiking. */
export function refRandomEliteChance(sector: number, progress: number): number {
  if (sector <= 0) return 0;
  if (progress < 0.15) return 0;
  return 0.05 + progress * 0.14;
}
