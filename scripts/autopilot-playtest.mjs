#!/usr/bin/env node
// In-game autopilot check: a pilot that circle-strafes but never aims, casts or orders the squad.
// First Sortie: averaged over --first-runs runs (default 3) it must end clearly hurt
// (mean end hull <= 80% of max). Elite: it must not beat the boss.
// Needs a running dev server (the __controlsTest hook is dev / ?debug only):
//   VITE_AUTH_ENABLED=false npx vite dev --host 127.0.0.1 --port 8090 --strictPort
//   node scripts/autopilot-playtest.mjs --url http://127.0.0.1:8090/ --modes first,sortie,elite
import { chromium } from "playwright";
import { verdict } from "./autopilot-verdict.mjs";

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const url = new URL(arg("url", "http://127.0.0.1:8090/"));
url.searchParams.set("debug", "1");
const modes = arg("modes", "first,sortie,elite").split(",");
const capS = Number(arg("cap", "100"));
const firstRuns = Number(arg("first-runs", "3"));
// Elite lasts 150 s of game time and perk screens pause it: run until its result, up to this much game time.
const ELITE_GAME_CAP_S = 180;

const DIRS = [["KeyW"], ["KeyW", "KeyD"], ["KeyD"], ["KeyS", "KeyD"], ["KeyS"], ["KeyS", "KeyA"], ["KeyA"], ["KeyW", "KeyA"]];
const visible = (loc) => loc.isVisible().catch(() => false);

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
await page.goto(url.href);
await page.locator('[data-testid="main-menu"][data-ready="1"]').waitFor({ timeout: 60000 });
await page.evaluate(() => localStorage.setItem("wp-controls-briefed-2", "1"));

const rows = [];
const queue = modes.flatMap((m) => (m === "first" ? Array(firstRuns).fill(m) : [m]));
for (const mode of queue) {
  await page.locator('[data-tab="play"]').click();
  await page.locator(`[data-mode="${mode}"]`).click();
  if (mode === "elite") await page.locator('[data-boss="titan"]').click();
  await page.locator('[data-testid="deploy"]').click();
  await page.locator('[data-testid="combat"]').waitFor({ timeout: 60000 });
  if (!(await page.evaluate(() => typeof window.__controlsTest?.state === "function"))) {
    console.error("window.__controlsTest is missing: run against the dev server (or a build with ?debug).");
    await browser.close();
    process.exit(2);
  }
  const wallCapMs = (mode === "elite" ? ELITE_GAME_CAP_S * 2 : capS) * 1000;
  let i = 0;
  let minHp = Infinity;
  let last = null;
  const t0 = Date.now();
  while (Date.now() - t0 < wallCapMs) {
    await page.evaluate((k) => window.__controlsTest?.setKeys?.(k), DIRS[i++ % DIRS.length]);
    await page.waitForTimeout(500);
    const perk = page.locator("[data-perk]").first();
    if (await visible(perk)) await perk.click().catch(() => {});
    const s = await page.evaluate(() => window.__controlsTest?.state?.());
    if (s) {
      last = s;
      minHp = Math.min(minHp, s.hp);
    }
    if (await visible(page.locator('[data-testid="results"]'))) break;
    if (mode === "elite" && last && last.time >= ELITE_GAME_CAP_S) break;
  }
  const results = page.locator('[data-testid="results"]');
  const ended = await visible(results);
  const won = ended && (await results.getAttribute("data-survived")) === "1";
  rows.push({
    mode,
    won,
    ended,
    endHp: last ? Math.max(0, Math.round(last.hp)) : null,
    maxHp: last?.maxHp ?? null,
    minHp: Number.isFinite(minHp) ? Math.max(0, Math.round(minHp)) : null,
    seconds: last ? Math.round(last.time) : null,
  });
  await page.evaluate(() => window.__controlsTest?.setKeys?.([]));
  if (!ended) {
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByRole("button", { name: "Abort run" }).click();
  }
  if (await visible(results)) await page.locator('[data-testid="to-menu"]').click();
  await page.locator('[data-testid="main-menu"]').waitFor({ timeout: 15000 });
}
await browser.close();

console.log(JSON.stringify(rows, null, 1));
const { fails, notes } = verdict(rows);
for (const n of notes) console.log(n);
if (fails.length) {
  console.error(fails.join("\n"));
  process.exit(1);
}
