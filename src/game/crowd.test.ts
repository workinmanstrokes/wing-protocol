import { test } from "node:test";
import assert from "node:assert/strict";
import { CrowdGrid, FreeSlots, StaticGrid, cellKey } from "./crowd.ts";

type E = { alive: boolean; x: number; y: number; id: number };

function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function scatter(n: number, seed = 1): E[] {
  const r = rand(seed);
  return Array.from({ length: n }, (_, id) => ({
    alive: r() > 0.2,
    x: r() * 4000,
    y: r() * 4000,
    id,
  }));
}

test("cell keys never collide across the play area", () => {
  const seen = new Set<number>();
  for (let cx = -4; cx < 60; cx++) for (let cy = -4; cy < 60; cy++) seen.add(cellKey(cx, cy));
  assert.equal(seen.size, 64 * 64);
});

test("grid nearest matches a full scan", () => {
  const list = scatter(400, 7);
  const grid = new CrowdGrid<E>(96);
  grid.rebuild(list);
  const r = rand(99);
  for (let k = 0; k < 300; k++) {
    const x = r() * 4000;
    const y = r() * 4000;
    const maxD = 40 + r() * 400;
    const exclude = list[Math.floor(r() * list.length)]!;
    let best: E | null = null;
    let bd = maxD * maxD;
    for (const e of list) {
      if (!e.alive || e === exclude) continue;
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    assert.equal(grid.nearest(x, y, maxD, exclude)?.id, best?.id);
  }
});

test("grid area query finds every entry a full scan finds", () => {
  const list = scatter(400, 3);
  const grid = new CrowdGrid<E>(96);
  grid.rebuild(list);
  const r = rand(5);
  for (let k = 0; k < 200; k++) {
    const x = r() * 4000;
    const y = r() * 4000;
    const rad = 10 + r() * 300;
    const want = list
      .filter((e) => e.alive && (e.x - x) ** 2 + (e.y - y) ** 2 < rad * rad)
      .map((e) => e.id)
      .sort();
    const got: number[] = [];
    grid.forEachNear(x, y, rad, (e) => {
      if ((e.x - x) ** 2 + (e.y - y) ** 2 < rad * rad) got.push(e.id);
    });
    assert.deepEqual(got.sort(), want);
  }
});

test("entries inserted during a query are still visited", () => {
  const grid = new CrowdGrid<E>(96);
  const a: E = { alive: true, x: 10, y: 10, id: 0 };
  grid.rebuild([a]);
  const seen: number[] = [];
  grid.forEachNear(10, 10, 50, (e) => {
    seen.push(e.id);
    if (e.id === 0) grid.insert({ alive: true, x: 12, y: 12, id: 1 });
  });
  assert.deepEqual(seen, [0, 1]);
});

test("free slots hand out each free slot once before reusing", () => {
  const pool = Array.from({ length: 8 }, () => ({ alive: false }));
  const slots = new FreeSlots();
  const got = new Set<object>();
  for (let i = 0; i < 8; i++) {
    const s = slots.take(pool)!;
    s.alive = true;
    got.add(s);
  }
  assert.equal(got.size, 8);
  assert.equal(slots.take(pool), undefined);
  pool[3]!.alive = false;
  assert.equal(slots.take(pool), pool[3]);
});

test("a slot taken but not yet marked alive is not handed out again", () => {
  // spawnMob takes a slot, then spawns pack mates before it marks its own slot alive
  const pool = Array.from({ length: 8 }, () => ({ alive: false }));
  const slots = new FreeSlots();
  const first = slots.take(pool);
  const second = slots.take(pool);
  assert.notEqual(first, second);
});

test("static grid pushes bodies out of wrecks exactly like a full scan", () => {
  const r = rand(11);
  const wrecks = Array.from({ length: 60 }, () => ({
    x: r() * 3400,
    y: r() * 3400,
    r: 20 + r() * 10,
  }));
  // a tight cluster too, so one body can touch several wrecks in a row
  for (let i = 0; i < 6; i++) wrecks.push({ x: 1700 + i * 30, y: 1700, r: 28 });
  const grid = new StaticGrid<(typeof wrecks)[number]>(96);
  grid.build(wrecks, 128);
  const resolve = (x: number, y: number, rad: number, list: readonly (typeof wrecks)[number][]) => {
    for (const w of list) {
      const wx = x - w.x;
      const wy = y - w.y;
      const min = rad + w.r;
      if (wx > min || wx < -min || wy > min || wy < -min) continue;
      const wd = Math.hypot(wx, wy);
      if (wd < min && wd > 0.001) {
        x += (wx / wd) * (min - wd);
        y += (wy / wd) * (min - wd);
      }
    }
    return [x, y];
  };
  for (let k = 0; k < 4000; k++) {
    const near = k % 2 === 0;
    const x = near ? 1680 + r() * 220 : r() * 3400;
    const y = near ? 1660 + r() * 80 : r() * 3400;
    const rad = 10 + r() * 30;
    assert.deepEqual(resolve(x, y, rad, grid.near(x, y)), resolve(x, y, rad, wrecks));
  }
});
