/**
 * Skill-gap check: does playing well beat playing badly? Runs the dev build with
 * three pilots (idle, random, dodge) and prints how long each lasts and how it scores.
 * The dev server must be running. Runs are fast-forwarded (a 5-minute sortie takes
 * seconds) unless a screenshot folder is given, which plays them in real time.
 *
 *   CHROMIUM_PATH=/usr/bin/google-chrome node scripts/skill-gap.mjs [first|sortie] [runs] [shot-dir]
 *   MECH=forge STYLES=dodge node scripts/skill-gap.mjs sortie 6
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [mode = "first", runs = "2", shots = ""] = process.argv.slice(2);
const url = process.env.GAME_URL ?? "http://127.0.0.1:8080/?debug";
const PERK_ORDER = ["apcore", "overclock", "fork", "pierce", "plating", "repair", "crit", "explosive", "vampire", "static", "haste", "drone", "barrier", "afterburner"];
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
});

/** Runs in the page: one steering decision every 100 ms, about a human's reaction rate. */
function startPilot({ style, perks, fast }) {
  const KEYS = [["KeyD", 1, 0], ["KeyA", -1, 0], ["KeyS", 0, 1], ["KeyW", 0, -1]];
  let randomDir = 0;
  let n = 0;
  let last = [1, 0];
  const log = (window.__log = { hp: [], seen: [], levels: [], maxMobs: 0, state: null, bossT: {} });
  const decide = () => {
    const t = window.__controlsTest;
    if (!t?.state) return;
    const s = t.state();
    log.state = s;
    if (s.boss) log.bossT[s.boss] = Math.round(((log.bossT[s.boss] ?? 0) + 0.1) * 10) / 10;
    if (s.leveling && fast) {
      const pool = [...t.offered()];
      const order = (id) => perks.indexOf(id) + 1 || 99;
      if (log.levels.length < s.level - 1) log.levels.push(Math.round(s.time));
      t.pick(style === "dodge" ? pool.sort((a, b) => order(a) - order(b))[0] : pool[0]);
      return;
    }
    if (s.leveling) {
      const cards = [...document.querySelectorAll("[data-perk]")];
      if (!cards.length) return;
      const rank = (c) => (perks.indexOf(c.dataset.perk) + 1 || 99);
      (style === "dodge" ? cards.sort((a, b) => rank(a) - rank(b))[0] : cards[0]).click();
      if (log.levels.length < s.level - 1) log.levels.push(Math.round(s.time));
      return;
    }
    const sec = Math.floor(s.time / 10);
    if (log.hp.length <= sec) {
      log.hp.push(Math.round((s.hp / s.maxHp) * 100));
      log.seen.push(s.seen);
    }
    log.maxMobs = Math.max(log.maxMobs, s.mobs);
    if (style === "idle") return;
    if (style === "random") {
      if (n++ % 4 === 0) randomDir = Math.floor(Math.random() * 4);
      t.setKeys(Math.random() < 0.05 ? [KEYS[randomDir][0], "ShiftLeft"] : [KEYS[randomDir][0]]);
      return;
    }
    const w = t.threats();
    let best = -Infinity;
    let dir = [0, 0];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let score = 0.5 * (dx * last[0] + dy * last[1]); // people keep drifting the way they were going
      for (const ahead of [0.25, 0.6]) {
        const x = w.x + dx * 240 * ahead;
        const y = w.y + dy * 240 * ahead;
        for (const m of w.mobs) {
          const d = Math.hypot(m.x + m.vx * ahead - x, m.y + m.vy * ahead - y) - m.r - 16;
          score -= (m.boss ? 5 : 1) * Math.max(0, 1 - d / (m.boss ? 240 : 130)) ** 2 * 6;
          if (m.kind === "charger" && m.tele > 0) {
            const along = (x - m.x) * m.ax + (y - m.y) * m.ay;
            const off = Math.abs(-(x - m.x) * m.ay + (y - m.y) * m.ax);
            if (along > 0 && along < 280 && off < 40) score -= 5;
          }
        }
        for (const b of w.shots) if (Math.hypot(b.x + b.vx * ahead - x, b.y + b.vy * ahead - y) < 42) score -= 4;
        for (const z of w.blasts) if (Math.hypot(z.x - x, z.y - y) < z.r + 24) score -= 5;
        for (const p of w.picks) {
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < 260) score += (p.kind === "xp" ? 0.12 : 0.5) * (1 - d / 260);
        }
        const edge = Math.min(x, y, 3400 - x, 3400 - y);
        if (edge < 300) score -= (300 - edge) / 60;
        if (w.uplink) score -= Math.max(0, Math.hypot(w.uplink.x - x, w.uplink.y - y) - 60) / 260;
      }
      if (score > best) {
        best = score;
        dir = [dx, dy];
      }
    }
    last = dir;
    // dash out when every direction is bad, the way a pressed player does
    const panic = best < -3.5 && s.dashCd <= 0;
    const keys = KEYS.filter(([, kx, ky]) => dir[0] * kx + dir[1] * ky > 0.38).map(([k]) => k);
    if (panic) keys.push("ShiftLeft");
    if (s.skillCd <= 0 && w.mobs.length > 2) keys.push("Space");
    t.setKeys(keys);
  };
  if (!fast) {
    setInterval(decide, 100);
    return;
  }
  const t = window.__controlsTest;
  t.hold(true);
  const chunk = () => {
    for (let i = 0; i < 60; i++) {
      decide();
      if (log.state.over) return;
      t.tick(6);
    }
    setTimeout(chunk, 0);
  };
  chunk();
}

async function play(style, run) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("wp-controls-briefed-3", "1"));
  if (process.env.MECH) await page.addInitScript((m) => (window.__forceMech = m), process.env.MECH);
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  await page.click(`[data-mode="${mode}"]`);
  await page.getByRole("button", { name: /^deploy/i }).first().click();
  await page.waitForFunction(() => window.__controlsTest?.threats);
  await page.evaluate(startPilot, { style, perks: PERK_ORDER, fast: !shots });
  const until = Date.now() + (mode === "first" ? 150 : 520) * 1000;
  let shot = 6;
  while (Date.now() < until && !(await page.locator('[data-testid="results"]').count())) {
    const s = await page.evaluate(() => window.__log.state);
    if (shots && run === 0 && s && s.time >= shot) {
      await page.screenshot({ path: `${shots}/${mode}-${style}-${String(Math.round(s.time)).padStart(3, "0")}.png` });
      shot += mode === "first" ? 6 : 15;
    }
    await page.waitForTimeout(150);
  }
  const log = await page.evaluate(() => window.__log);
  const text = await page.locator('[data-testid="results"]').innerText().catch(() => "");
  if (shots && run === 0) await page.screenshot({ path: `${shots}/${mode}-${style}-end.png` });
  await ctx.close();
  return {
    style,
    won: /mission complete/i.test(text),
    time: Math.round(log.state?.time ?? 0),
    kills: log.state?.kills,
    level: log.state?.level,
    hp: log.hp.join(" "),
    levelAt: log.levels.slice(0, 6).join(" "),
    maxMobs: log.maxMobs,
    uplinks: log.state?.uplinks,
    grazes: log.state?.grazes,
    seen: log.seen.join(" "),
    bossT: log.bossT,
    evo: (log.state?.evo ?? []).join(" "),
    errors: errors.length,
  };
}

const jobs = [];
for (let r = 0; r < Number(runs); r++) for (const style of (process.env.STYLES ?? "idle,random,dodge").split(",")) jobs.push([style, r]);
const rows = [];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) rows.push(await play(...j));
  }),
);
rows.sort((a, b) => a.style.localeCompare(b.style));
for (const r of rows) console.log(JSON.stringify(r));
for (const style of new Set(rows.map((r) => r.style))) {
  const of = rows.filter((r) => r.style === style);
  const mid = (k) => of.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(of.length / 2)];
  console.log(`${style}: won ${of.filter((r) => r.won).length}/${of.length}, median ${mid("time")}s, ${mid("kills")} kills, level ${mid("level")}`);
}
await browser.close();
