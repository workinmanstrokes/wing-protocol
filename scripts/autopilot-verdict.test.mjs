import assert from "node:assert/strict";
import test from "node:test";
import { verdict } from "./autopilot-verdict.mjs";

const first = (endHp, maxHp = 124) => ({ mode: "first", won: true, ended: true, endHp, maxHp, seconds: 60 });

test("first sortie passes at or under 80% mean end hull", () => {
  assert.deepEqual(verdict([first(100), first(90), first(100)]).fails, []);
  assert.equal(verdict([first(124), first(110), first(109)]).fails.length, 1);
});

test("missing debug hook fails instead of passing with nothing measured", () => {
  const rows = [{ mode: "first", won: true, ended: true, endHp: null, maxHp: null, seconds: null }];
  assert.match(verdict(rows).fails.join(), /no measurements/);
});

test("elite fails when the autopilot wins", () => {
  assert.equal(verdict([{ mode: "elite", won: true, ended: true, endHp: 40, maxHp: 124, seconds: 120 }]).fails.length, 1);
});

test("elite run cut off before the result is inconclusive, not a pass", () => {
  const rows = [{ mode: "elite", won: false, ended: false, endHp: 90, maxHp: 124, seconds: 95 }];
  assert.match(verdict(rows).fails.join(), /elite.*no result/);
});

test("elite loss by death or timer passes", () => {
  assert.deepEqual(verdict([{ mode: "elite", won: false, ended: true, endHp: 0, maxHp: 124, seconds: 59 }]).fails, []);
});
