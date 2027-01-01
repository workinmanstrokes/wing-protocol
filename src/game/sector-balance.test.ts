import assert from "node:assert/strict";
import test from "node:test";
import { aliveCap, baseSpawnInterval, packSize, randomEliteChance, sectorHullMul, sectorIncomingMul, trashKind } from "./sector-balance.ts";

test("sector 1 grows from a handful into a crowd, later sectors start crowded", () => {
  const caps = [0, 20, 40, 60, 80, 100].map((t) => aliveCap(0, t));
  assert.ok(caps[0]! <= 12);
  assert.ok(caps[5]! >= 40);
  for (let i = 1; i < caps.length; i++) assert.ok(caps[i]! > caps[i - 1]!, caps.join(","));
  assert.ok(aliveCap(1, 110) > caps[5]! && aliveCap(2, 210) > aliveCap(1, 110));
  for (const s of [0, 1, 2]) assert.ok(aliveCap(s, 60, true) > aliveCap(s, 60));
  assert.ok(aliveCap(2, 290, true) <= 110, "room left in the 360-hull pool and for phones");
});

test("packs start small and arrive faster as the run goes on", () => {
  assert.equal(packSize(0, 5, 0), 1);
  assert.ok(packSize(0, 5, 0.99) <= 2);
  assert.ok(packSize(0, 80, 0.5) > packSize(0, 5, 0.5));
  assert.ok(baseSpawnInterval(0.3, 0) < baseSpawnInterval(0, 0));
  assert.ok(baseSpawnInterval(0.9, 2) < baseSpawnInterval(0.3, 0));
});

test("sector 1 teaches one threat at a time", () => {
  const kinds = (t: number) => new Set(Array.from({ length: 100 }, (_, i) => trashKind(0, t, 0, i / 100)));
  assert.deepEqual([...kinds(5)], ["drone"]);
  assert.deepEqual([...kinds(20)].sort(), ["drone", "walker"]);
  assert.ok(kinds(40).has("swarm") && !kinds(40).has("charger"));
  assert.ok(kinds(70).has("charger"));
  for (const t of [5, 40, 90]) assert.ok(!kinds(t).has("sniper"));
  assert.equal(randomEliteChance(0, 0.3), 0);
  assert.ok(randomEliteChance(1, 0.4) > 0.08);
});

test("damage and hulls climb across the run", () => {
  assert.ok(sectorIncomingMul(0, 0) <= 0.78);
  assert.ok(sectorIncomingMul(0, 100) > sectorIncomingMul(0, 0));
  assert.ok(sectorIncomingMul(1, 20) > sectorIncomingMul(0, 100));
  assert.ok(sectorIncomingMul(2, 50) > sectorIncomingMul(1, 50));
  assert.ok(sectorHullMul(0, 100) > sectorHullMul(0, 0));
  assert.ok(sectorHullMul(2, 210) > sectorHullMul(1, 110) && sectorHullMul(1, 110) > sectorHullMul(0, 100));
});
