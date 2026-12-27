/**
 * Runs the real Combat sim headless in Node (no browser, no drawing) and times
 * sim steps in big fights. Bundled and run by run.mjs. Only the sim step is
 * timed: drawing needs a real canvas and is not measured here.
 */
type AnyFn = (...a: unknown[]) => unknown;
const noop: AnyFn = () => undefined;
function stub(extra: Record<string, unknown> = {}): any {
  return new Proxy(extra, {
    get(t, k) {
      if (k in t) return t[k as string];
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === "then") return undefined;
      return stubFn;
    },
    set(t, k, v) {
      t[k as string] = v;
      return true;
    },
  });
}
const stubFn: any = new Proxy(noop, { get: () => stubFn, apply: () => stub() });
function canvas(w = 412, h = 915): any {
  const ctx = stub({
    measureText: () => ({ width: 10 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  });
  const c = stub({
    width: w,
    height: h,
    clientWidth: w,
    clientHeight: h,
    style: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h }),
  });
  ctx.canvas = c;
  return c;
}
const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
const g = globalThis as any;
g.window = g;
g.document = stub({
  createElement: () => canvas(1, 1),
  addEventListener: noop,
  removeEventListener: noop,
  visibilityState: "visible",
  body: stub(),
});
g.localStorage = storage;
g.sessionStorage = storage;
g.matchMedia = () => ({ matches: false, addEventListener: noop });
g.requestAnimationFrame = () => 0;
g.cancelAnimationFrame = noop;
g.addEventListener = noop;
g.removeEventListener = noop;
g.devicePixelRatio = 3;
g.location = { search: "?debug=1", href: "http://bench/?debug=1" };
g.navigator ??= { userAgent: "node" };
g.OffscreenCanvas = undefined;
g.Image = class {
  onload = noop;
  onerror = noop;
  src = "";
  width = 1;
  height = 1;
  decode() {
    return Promise.resolve();
  }
};

const { Combat } = await import("../../src/game/combat.ts");
const { BASE_CONFIG } = await import("../../src/game/meta/modes.ts");

type Result = {
  enemies: number;
  stepMs: number;
  worstRoundMs: number;
  aliveMobs: number;
  aliveBullets: number;
};

function makeRun(mech: string, cfg: Record<string, unknown> = {}): any {
  const save = { selected: mech, inventory: [], equipped: {} } as any;
  const input = stub({
    sample: () => ({
      moveX: 0,
      moveY: 0,
      aimX: 0,
      aimY: 0,
      skill: false,
      pause: false,
      squad: null,
      hasAim: false,
      stickAim: false,
    }),
  });
  new Combat(canvas(), input, stub(), save, stub(), { ...BASE_CONFIG, ...cfg } as any);
  return g.__controlsTest;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

export function crowd(mech: string, n: number, steps = 60, rounds = 30): Result {
  Math.random = rng(1234 + n);
  // tough enemies so the crowd stays at size while it is under fire
  const t = makeRun(mech, { sector: 1, enemyHp: 60, scripted: false });
  t.god(true);
  for (const [id, v] of [
    ["fork", 3],
    ["overclock", 5],
    ["pierce", 2],
    ["drone", 2],
    ["explosive", 3],
  ] as const)
    t.setPerk(id, v);
  const kinds = ["walker", "drone", "swarm", "crawler"];
  const r = rng(99);
  const top = () => {
    const need = Math.max(0, n - t.state().mobs);
    for (let i = 0; i < need; i++) {
      const a = r() * Math.PI * 2;
      const d = 140 + r() * 360;
      t.spawnOffset(Math.cos(a) * d, Math.sin(a) * d, kinds[i % kinds.length]);
    }
  };
  top();
  t.benchSteps(120); // warm up the JIT
  const out: { stepMs: number; mobs: number; bullets: number }[] = [];
  for (let i = 0; i < rounds; i++) {
    top();
    out.push(t.benchSteps(steps));
  }
  const avg = (k: "stepMs" | "mobs" | "bullets") => out.reduce((a, b) => a + b[k], 0) / out.length;
  // median round: one slow round (GC, a busy machine) should not move the result
  const sorted = out.map((o) => o.stepMs).sort((a, b) => a - b);
  return {
    enemies: n,
    stepMs: +sorted[Math.floor(sorted.length / 2)]!.toFixed(3),
    worstRoundMs: +Math.max(...out.map((o) => o.stepMs)).toFixed(3),
    aliveMobs: Math.round(avg("mobs")),
    aliveBullets: Math.round(avg("bullets")),
  };
}

/** Normal spawning for `seconds` of game time; returns the spawner's count vs the real one. */
export function spawnerDrift(mech: string, seconds: number) {
  Math.random = rng(77);
  const t = makeRun(mech);
  t.god(true);
  t.skipTo(90);
  t.benchSteps(60 * seconds);
  return { seconds, ...t.trash() };
}
