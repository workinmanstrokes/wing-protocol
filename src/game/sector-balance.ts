/**
 * Live spawn budget for all three sectors. Checked by playing real runs with
 * scripts/skill-gap.mjs. Pure: no DOM, no Math.random.
 */

export type TrashKind = "drone" | "walker" | "crawler" | "swarm" | "charger" | "sniper" | "shielder";

/** r, hp, speed, dmg, xp, fireCd. Speed/hp/dmg still scale with run progress at spawn. */
export const TRASH_STATS: Record<TrashKind, [number, number, number, number, number, number]> = {
  drone: [12, 14, 118, 8, 1, 99],
  walker: [16, 32, 86, 12, 3, 1.8],
  crawler: [22, 70, 58, 18, 8, 2.4],
  swarm: [8, 6, 168, 5, 1, 99],
  charger: [15, 40, 70, 16, 4, 99],
  sniper: [14, 26, 96, 10, 5, 2.6],
  shielder: [18, 46, 64, 14, 7, 99],
};

/** Most non-boss hulls the steady spawner keeps alive in each sector. Scripted waves may go over. */
export const SECTOR_CAP = [44, 64, 84] as const;

/**
 * How many non-boss hulls may be alive at once. Sector 1 opens with a handful
 * and grows into a crowd over its 100 seconds. Later sectors start crowded.
 */
export function aliveCap(sector: number, time: number, surging = false): number {
  const top = SECTOR_CAP[Math.min(2, Math.max(0, sector))]!;
  if (sector > 0) return surging ? top + 16 : top;
  const u = Math.min(1, Math.max(0, time / 90));
  return Math.round(10 + (top - 10) * u) + (surging ? 10 : 0);
}

/** Seconds between packs, before the pace multiplier. */
export function baseSpawnInterval(intensity: number, sector: number): number {
  if (sector <= 0) return Math.max(0.72, 1.15 - intensity * 1.4);
  return Math.max(0.42, 0.78 - intensity * 0.42);
}

/** Hulls that walk in together. Packs grow, so the crowd thickens without becoming a constant drip. */
export function packSize(sector: number, time: number, roll: number): number {
  if (sector <= 0) {
    const base = time < 12 ? 1 : time < 40 ? 2 : 3;
    return base + Math.floor(roll * (time < 12 ? 2 : 3));
  }
  return (sector === 1 ? 2 : 3) + Math.floor(roll * 3);
}

/**
 * Trash mix. Sector 1 teaches one threat at a time: drones, then gunners, then
 * swarms, then chargers. Later sectors add snipers, shields and artillery.
 */
export function trashKind(sector: number, time: number, _progress: number, roll: number): TrashKind {
  if (sector <= 0) {
    if (time < 10) return "drone";
    if (time < 30) return roll < 0.3 ? "walker" : "drone";
    if (time < 55) return roll < 0.18 ? "swarm" : roll < 0.48 ? "walker" : "drone";
    return roll < 0.16 ? "swarm" : roll < 0.28 ? "charger" : roll < 0.56 ? "walker" : "drone";
  }
  if (sector === 1) {
    if (roll < 0.16) return "swarm";
    if (roll < 0.28) return "charger";
    if (roll < 0.38) return "sniper";
    if (roll < 0.58) return "walker";
    if (roll < 0.66) return "shielder";
    return "drone";
  }
  if (roll < 0.14) return "swarm";
  if (roll < 0.26) return "charger";
  if (roll < 0.36) return "sniper";
  if (roll < 0.46) return "shielder";
  if (roll < 0.58) return "crawler";
  if (roll < 0.76) return "walker";
  return "drone";
}

/** Extra bodies a swarm roll pulls in. */
export function swarmExtras(sector: number, time: number): number {
  if (sector <= 0) return time < 55 ? 2 : 3;
  return 4;
}

/** Random elite rolls. Sector 1 uses the authored beats only, so seeds stop spiking. */
export function randomEliteChance(sector: number, progress: number): number {
  if (sector <= 0) return 0;
  if (progress < 0.15) return 0;
  return 0.05 + progress * 0.14;
}

/**
 * Incoming-damage multiplier. Sector 1 starts gentler and eases back toward
 * full by the titan, so the boss still matters. Sectors 2 and 3 hit harder than
 * face value, because a pilot arrives there with a stack of upgrades.
 */
export function sectorIncomingMul(sector: number, time: number): number {
  if (sector > 0) return sector === 1 ? 1.1 : 1.4;
  const u = Math.min(1, Math.max(0, time / 100));
  return 0.76 + u * 0.12;
}

/** Hull multiplier for trash, so a growing build still has to chew. Bosses keep their own numbers. */
export function sectorHullMul(sector: number, time: number): number {
  if (sector > 0) return sector === 1 ? 2.1 : 2.9;
  return 1 + 0.7 * Math.min(1, Math.max(0, time / 100));
}

/** How hard a scripted surge multiplies the spawn interval. */
export function surgePace(time: number): number {
  return time < 100 ? 1.4 : 2.2;
}
