// Prints balance-sim roster tables: careful vs autopilot (sector 1, 100 s) and autopilot First Sortie.
// Run: node --experimental-strip-types scripts/sim-report.mjs
import { reportRoster } from "../src/game/balance-sim.ts";
import { firstSortieConfig } from "../src/game/meta/modes.ts";
import { MECH_MAP } from "../src/game/data.ts";

const seeds = 12;
const fs = firstSortieConfig();
const rows = [
  ["careful   sector1 100s", reportRoster("current", seeds)],
  ["autopilot sector1 100s", reportRoster("current", seeds, { pilot: "autopilot" })],
  [`autopilot first sortie ${fs.duration}s x${fs.spawnRate}`, reportRoster("current", seeds, { pilot: "autopilot", duration: fs.duration, spawnRate: fs.spawnRate })],
];
for (const [label, report] of rows) {
  console.log(`\n== ${label} (${seeds} seeds)`);
  console.log("suit      clear  endHp/max   endHp%");
  for (const r of report) {
    const max = MECH_MAP[r.id].stats.hp;
    console.log(`${r.id.padEnd(9)} ${r.clearRate.toFixed(2).padStart(5)}  ${r.meanEndHp.toFixed(0).padStart(5)}/${String(max).padEnd(4)} ${((100 * r.meanEndHp) / max).toFixed(0).padStart(5)}%`);
  }
}
