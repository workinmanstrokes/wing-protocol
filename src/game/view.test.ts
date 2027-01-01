import assert from "node:assert/strict";
import test from "node:test";
import { DASH, GRAZE_REACH, dashAngle, isDashTap, isGraze } from "./dash.ts";
import { GameInput } from "./input.ts";
import { nextGoal } from "./next-goal.ts";
import { MIN_ZOOM, VIEW_SPAN, entryPoint, inView, viewZoom } from "./view.ts";

const WORLD = 3400;
const viewAt = (cx: number, cy: number, w = 412, h = 915) => {
  const z = viewZoom(w, h);
  return { cx, cy, hw: w / 2 / z, hh: h / 2 / z };
};

test("phones see a wide enough slice of the field, desktops stay 1:1", () => {
  for (const [w, h] of [[360, 780], [390, 844], [412, 915], [915, 412]] as const) {
    const z = viewZoom(w, h);
    assert.ok(z >= MIN_ZOOM && z < 1);
    assert.ok(Math.min(w, h) / z >= VIEW_SPAN * 0.95, `${w}x${h}`);
  }
  assert.equal(viewZoom(1440, 900), 1);
});

test("hostiles enter just off screen from every side, even in a corner of the world", () => {
  for (const [cx, cy] of [[1700, 1700], [80, 80], [3350, 1700], [1700, 3380]] as const) {
    const v = viewAt(cx, cy);
    for (let i = 0; i < 48; i++) {
      const p = entryPoint(v, (i / 48) * Math.PI * 2, 50, WORLD);
      assert.ok(!inView(v, p.x, p.y), `popped in at ${cx},${cy} dir ${i}`);
      assert.ok(inView(v, p.x, p.y, 51), "close enough to arrive soon");
      assert.ok(p.x >= 30 && p.y >= 30 && p.x <= WORLD - 30 && p.y <= WORLD - 30);
    }
  }
});

test("dash follows the thumb, then momentum, then the guns", () => {
  assert.equal(dashAngle(0, 1, 200, 0, 3), Math.PI / 2);
  assert.equal(dashAngle(0, 0, 200, 0, 3), 0);
  assert.equal(dashAngle(0, 0, 0, 0, 3), 3);
  assert.ok(DASH.invuln > DASH.time && DASH.cooldown > DASH.invuln * 4);
});

test("a quick still touch dashes, aiming does not", () => {
  assert.ok(isDashTap(120, 4));
  assert.ok(!isDashTap(120, 40));
  assert.ok(!isDashTap(500, 2));
});

test("a graze is close but not a hit", () => {
  assert.ok(!isGraze(20, 22));
  assert.ok(isGraze(30, 22));
  assert.ok(!isGraze(22 + GRAZE_REACH, 22));
});

test("Shift dashes once per press and no longer fires the skill", () => {
  const input = new GameInput();
  input.setKeys(["ShiftLeft"], 0);
  const first = input.sample(10);
  assert.deepEqual([first.dash, first.skill], [true, false]);
  assert.equal(input.sample(20).dash, false, "held");
  input.dashTap = true;
  assert.equal(input.sample(30).dash, true, "tap");
  assert.equal(input.sample(40).dash, false);
});

test("the next goal is the cheapest locked mech", () => {
  const g = nextGoal(400, ["aether"])!;
  assert.deepEqual([g.name, g.cost, g.frac, g.ready], ["Heavy Forge", 800, 0.5, false]);
  assert.equal(nextGoal(900, ["aether"])!.ready, true);
  assert.equal(nextGoal(900, ["aether", "forge"])!.name, "Night Scythe");
});
