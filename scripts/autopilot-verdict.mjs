// Pass/fail rules for scripts/autopilot-playtest.mjs, kept pure so they are unit-tested.
export const FIRST_MAX_END_FRAC = 0.8;

/** rows: { mode, won, ended, endHp, maxHp, seconds }[] -> { fails: string[], notes: string[] } */
export function verdict(rows) {
  const fails = [];
  const notes = [];
  if (rows.some((r) => r.maxHp == null)) fails.push("no measurements: window.__controlsTest missing (use the dev server or ?debug)");
  const firsts = rows.filter((r) => r.mode === "first" && r.maxHp);
  if (firsts.length) {
    const mean = firsts.reduce((s, r) => s + (r.endHp ?? 0) / r.maxHp, 0) / firsts.length;
    notes.push(`first sortie: mean end hull ${(100 * mean).toFixed(0)}% over ${firsts.length} run(s)`);
    if (mean > FIRST_MAX_END_FRAC) fails.push(`first sortie: autopilot mean end hull ${(100 * mean).toFixed(0)}% (> ${100 * FIRST_MAX_END_FRAC}%)`);
  }
  for (const e of rows.filter((r) => r.mode === "elite" && r.maxHp)) {
    if (e.won) fails.push("elite: autopilot beat the boss without aiming");
    else if (!e.ended) fails.push(`elite: no result after ${e.seconds}s of game time (inconclusive)`);
  }
  for (const s of rows.filter((r) => r.mode === "sortie" && r.maxHp)) {
    notes.push(`sortie: ${s.ended ? (s.won ? "autopilot won" : "autopilot lost") : `alive at ${s.seconds}s`} (${s.endHp}/${s.maxHp})`);
  }
  return { fails, notes };
}
