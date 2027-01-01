import assert from "node:assert/strict";
import test from "node:test";
import { CAMP, stepCamp } from "./anti-camp.ts";
import { EVOLUTIONS, PERKS, evolutionFor, xpForLevel } from "./data.ts";
import { bossBarRect, comboPopupRect, hullReadoutRect, minimapCenter, rectsOverlap, squadBarRect } from "./hud-layout.ts";
import { FIRST_SORTIE_WAVES, firstSortieConfig } from "./meta/modes.ts";
import { overdriveNeed } from "./overdrive.ts";

const shellsOver = (seconds: number, at: (t: number) => number, exempt = false) => {
  const s = { x: 0, y: 0, t: 0 };
  let shells = 0;
  for (let t = 0; t < seconds; t += 1 / 60) if (stepCamp(s, at(t), 0, 1 / 60, exempt)) shells += 1;
  return shells;
};

test("artillery only finds a pilot who stays put", () => {
  assert.equal(shellsOver(CAMP.grace - 0.1, () => 0), 0);
  assert.ok(shellsOver(12, () => 0) >= 4);
  assert.equal(shellsOver(30, (t) => t * 120), 0, "flying in a line");
  assert.equal(shellsOver(30, (t) => Math.sin(t) * 150), 0, "weaving wide");
  assert.equal(shellsOver(30, () => 0, true), 0, "holding an uplink");
  assert.ok(CAMP.delay >= 0.8, "time to react");
});

test("the first upgrades come fast and the curve never dips", () => {
  assert.ok(xpForLevel(1) <= 8);
  for (let l = 1; l < 24; l++) assert.ok(xpForLevel(l + 1) > xpForLevel(l), `level ${l}`);
});

test("perk cards name the evolution they feed and say when a pick completes it", () => {
  const seen = EVOLUTIONS.flatMap((e) => Object.keys(e.need));
  assert.equal(new Set(seen).size, seen.length, "each perk feeds at most one evolution");
  assert.equal(evolutionFor("magnet", {}), null);
  assert.equal(evolutionFor("fork", { pierce: 2 })!.completes, false);
  const last = evolutionFor("fork", { pierce: 2, fork: 1 })!;
  assert.equal(last.evo.id, "railstorm");
  assert.equal(last.completes, true);
  const done = evolutionFor("fork", { pierce: 2, fork: 2 })!;
  assert.equal(done.completes, false);
  assert.equal(done.owned, true);
  for (const e of EVOLUTIONS) for (const [id, n] of Object.entries(e.need)) assert.ok(PERKS.find((p) => p.id === id)!.max >= n!);
});

test("First Sortie waves are in order, inside the minute and peak at the end", () => {
  const { duration } = firstSortieConfig();
  FIRST_SORTIE_WAVES.forEach((w, i) => {
    assert.ok(w.t < duration - 4);
    if (i) assert.ok(w.t > FIRST_SORTIE_WAVES[i - 1]!.t);
  });
  const bodies = (from: number, to: number) => FIRST_SORTIE_WAVES.filter((w) => w.t >= from && w.t < to).reduce((n, w) => n + w.n, 0);
  assert.ok(bodies(45, 60) > bodies(0, 15));
});

test("overdrive asks for more in later sectors", () => {
  assert.ok(overdriveNeed(0) >= 12);
  assert.ok(overdriveNeed(2) > overdriveNeed(1) && overdriveNeed(1) > overdriveNeed(0));
});

test("boss bar stays clear of the hull readout, combo, squad buttons and minimap", () => {
  for (const [w, h] of [[360, 780], [390, 844], [412, 915], [780, 360], [915, 412]] as const) {
    const bar = bossBarRect(w, h);
    const mm = minimapCenter(w);
    const map = { x: mm.cx - mm.r, y: mm.cy - mm.r, w: mm.r * 2, h: mm.r * 2 };
    for (const [name, r] of Object.entries({ hull: hullReadoutRect(w, h), combo: comboPopupRect(w, h), squad: squadBarRect(w, h), map })) {
      assert.ok(!rectsOverlap(bar, r), `${name} at ${w}x${h}`);
    }
  }
});
