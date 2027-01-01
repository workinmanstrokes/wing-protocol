import { MECHS } from "./data.ts";
import type { MechId } from "./types.ts";

/** The cheapest mech still locked behind credits: what the next run is working toward. */
export function nextGoal(credits: number, unlocked: readonly MechId[]) {
  const next = MECHS.filter((m) => !m.premium && m.unlockCost > 0 && !unlocked.includes(m.id)).sort((a, b) => a.unlockCost - b.unlockCost)[0];
  if (!next) return null;
  return {
    name: next.name,
    cost: next.unlockCost,
    frac: Math.max(0, Math.min(1, credits / next.unlockCost)),
    ready: credits >= next.unlockCost,
  };
}
