# Agency & Readability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make player input decide outcomes (option C: an autopilot survives First Sortie badly hurt and loses later modes, while a careful pilot wins), and make enemies and their shots read clearly.

**Architecture:** Add an "autopilot" pilot to the deterministic balance sim, so acceptance is measured, not guessed. Tune only shared balance modules that both the sim and `combat.ts` import, so the two cannot drift apart. Readability colors and sizes move into one `palette.ts` module, with a contrast test.

**Tech Stack:** TypeScript, `node --experimental-strip-types --test`, Canvas 2D, Playwright (already a devDependency).

**Spec:** `docs/superpowers/specs/2026-12-19-agency-readability-design.md`

## Global Constraints

- Branch `feat/agency-readability`; no push or merge without user approval.
- Autopilot, First Sortie (60 s, spawnRate 0.9): mean end hull <= 50% of max.
- Autopilot, Sector 1 sortie (100 s sim): clear rate <= 0.25.
- Careful pilot: existing `balance-sim.test.ts` assertions all still pass (clear rate >= 0.75 for every suit).
- Elite boss is not killed by auto-fire alone (in-game autopilot bot loses or times out).
- Enemy shots: bright magenta glow with a white core, drawn radius about 3x the current one; enemies warm orange/red with a light outline; slightly darker floor; ships about 15% larger on desktop.
- Do not change `firstSortieConfig()` duration, label, or win rule (`first-sortie.test.ts`).
- Windows shell: run npm with `npm_config_script_shell="C:/Program Files/Git/bin/bash.exe"` and `MSYS_NO_PATHCONV=1`. Run game tests with `node --experimental-strip-types --test <files>`, because `npm test` stops early on the 2 known Windows symlink failures.

## Review Focus

1. **Careful pilot on the weakest suit (aether) after tuning.** Expected: still >= 0.75. Pinned by the existing roster test, which Task 2 must keep green.
2. **Storm two-thumb pilot.** Expected: still >= 0.75 after the regen and wave changes. Pinned by the existing storm test.
3. **Crowd mode (`this.crowd`) on a phone.** Expected: enemy shots never shrink. Task 3 adds a test that the enemy-shot draw radius does not depend on crowd.
4. **Sector 3 floor (`#1c1412`, warm).** Expected: magenta shots still contrast with it. Task 3's contrast test covers all three floor bases, not just sector 1.
5. **Wave pressure.** Expected: the field must not jump past the readable cap in Sector 1. Task 2 keeps the existing `aliveCap` test, with the new peak value updated deliberately.

---

### Task 1: Autopilot pilot in the balance sim

**Files:**
- Modify: `src/game/balance-sim.ts`
- Test: `src/game/balance-sim.test.ts`

**Interfaces:**
- Produces:
  - `export type PilotStyle = "careful" | "autopilot";`
  - `export type RunOptions = { pilot?: PilotStyle; duration?: number; spawnRate?: number };`
  - `simulateCarefulRun(id, seed, profile, stormKit = "current", opts: RunOptions = {})`, where defaults reproduce today's behaviour exactly (careful, 100 s, spawnRate 1).
  - `reportSuit(id, profile, seeds = 20, opts: RunOptions = {})`.
  - `reportRoster(profile, seeds = 20, opts: RunOptions = {})`.
- Autopilot model: keeps moving but never kites to range, never dodges telegraphs, never casts its skill (`skillCd` never fires), and Storm uses no net or coil cast. Auto-fire uses the same nearest-target damage as careful.
- `cleared` means `time >= duration`.

- [ ] **Step 1: Write the failing tests.** Add these to `balance-sim.test.ts`:
  - `test("defaults are unchanged by RunOptions")`: for aether and storm, seed 997, assert `deepEqual(simulateCarefulRun(id, 997, "current"), simulateCarefulRun(id, 997, "current", "current", {}))`.
  - `test("autopilot takes more damage than a careful pilot")`: for every suit, `reportSuit(id, "current", 12, { pilot: "autopilot" }).meanEndHp < reportSuit(id, "current", 12).meanEndHp`.
  - `test("first sortie length is honoured")`: a run with `{ duration: 60, spawnRate: 0.9 }` that clears reports `cleared === true` when its loop ends at 60 s.
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `node --experimental-strip-types --test src/game/balance-sim.test.ts`
  - Expected: the new tests FAIL (unknown option / no difference).
- [ ] **Step 3: Implement `RunOptions`, `PilotStyle` and the autopilot branches in `balance-sim.ts`.** Replace the literal `100` in the loop and in the `cleared` check with `duration`. Multiply the spawn interval divisor by `spawnRate`.
- [ ] **Step 4: Run the tests and see them pass.**
  - Same command. Expected: all PASS, including the four existing tests.
- [ ] **Step 5: Record the baseline.** Run `scripts/sim-report.mjs` (new; prints `reportRoster` for careful, autopilot @100 s, and autopilot @60 s/0.9 as a table) and save its output to `docs/playtests/sim-baseline-2026-12-19.txt`.
- [ ] **Step 6: Commit.** `git commit -m "sim: autopilot pilot style and run length options"` with the trailer.

### Task 2: Tune so input decides outcomes

**Files:**
- Modify: shared balance modules only: `src/game/sector-balance.ts`, `src/game/abilities.ts`, `src/game/data.ts`, and `src/game/meta/modes.ts` (spawnRate only).
- Test: `src/game/balance-sim.test.ts`, `src/game/sector-balance.test.ts`

**Interfaces:**
- Consumes: `RunOptions` and `reportRoster` from Task 1.
- Levers (the builder picks the values):
  - lower passive regen (`ABILITY.aether.glide*`, `cross.mend*`, the `repair` perk rate);
  - wave pressure, meaning `aliveCap` oscillates by about ±3 around its ramp instead of a flat 12;
  - stronger Skill payoff in `ABILITY.*` for the cast skills.
- Wingman order strength lives in `squad.ts`. Change it only if the levers above can't reach the targets; if you do, add its test in `squad.test.ts`.

- [ ] **Step 1: Write the failing acceptance tests.**
  - `test("autopilot loses sector 1")`: for every suit, `reportSuit(id, "current", 12, { pilot: "autopilot" }).clearRate <= 0.25`.
  - `test("autopilot ends first sortie badly hurt")`: for every suit, `meanEndHp <= 0.5 * MECH_MAP[id].stats.hp` with `{ pilot: "autopilot", duration: 60, spawnRate: firstSortieConfig().spawnRate }`.
- [ ] **Step 2: Run the tests and see them fail against current balance.**
  - Run: `node --experimental-strip-types --test src/game/balance-sim.test.ts src/game/sector-balance.test.ts`
  - Expected: the 2 new tests FAIL; the existing ones PASS.
- [ ] **Step 3: Tune the levers until all tests in both files pass.** If wave pressure changes Sector 1's peak, update the `aliveCap` test's expected values, keeping the peak at or below 16 (`meanPeak <= 16` stays).
- [ ] **Step 4: Run the full game suite.**
  - Run: `node --experimental-strip-types --test src/game/*.test.ts src/game/meta/*.test.ts src/lib/app-data/app-data.test.ts src/lib/auth/gate-identity.test.ts`
  - Expected: all PASS.
- [ ] **Step 5: Save the after-numbers.** Rerun `scripts/sim-report.mjs` and save its output to `docs/playtests/sim-after-2026-12-19.txt`.
- [ ] **Step 6: Commit.** `git commit -m "balance: autopilot loses, careful pilot still clears"`.

### Task 3: Threat readability palette

**Files:**
- Create: `src/game/palette.ts`, `src/game/palette.test.ts`
- Modify:
  - `src/game/combat.ts`: the `enemyShot` default color (line ~1712) and its 3 explicit colors; the enemy-shot draw radius (~2737); the sector `tex.base` values (~173-177).
  - `src/game/mecha.ts`: enemy body fills and outline.
  - `src/game/hud-layout.ts`: ship scale.
  - `package.json`: add the two new test files to the `test` script.

**Interfaces:**
- Produces, from `palette.ts`:
  - `THREAT = { shotGlow: string; shotCore: "#ffffff"; shotDrawMul: number; enemyBody: string; enemyOutline: string }`
  - `contrastRatio(a: string, b: string): number` (WCAG relative-luminance formula)
  - `SECTOR_FLOORS: readonly string[]`, which `combat.ts` imports for `tex.base`.
- Produces, from `hud-layout.ts`: `shipScale(viewportW: number): number`, returning 1 below 768 px and 1.15 at 1024 px and wider (linear in between). It applies to player, wingmen and enemy sprite draws.

- [ ] **Step 1: Write the failing tests** in `palette.test.ts`:
  - `test("enemy shots are magenta with a white core")`: the hue of `THREAT.shotGlow` is within 290°–330°, and `shotCore === "#ffffff"`.
  - `test("shots stand out on every sector floor")`: for each floor in `SECTOR_FLOORS`, `contrastRatio(THREAT.shotGlow, floor) >= 4.5`.
  - `test("enemies stand out on every sector floor")`: `contrastRatio(THREAT.enemyBody, floor) >= 3`.
  - `test("floors are darker than before")`: each floor's luminance is below its old value (`#15171c`, `#131826`, `#1c1412`).
  - `test("shot draw size is about 3x and ignores crowd")`: `THREAT.shotDrawMul >= 8 && <= 10` (the current drawn radius is `b.r * 3`; 3x is about 9).
  - `test("ships grow ~15% on desktop")` in `hud-layout.test.ts`: `shipScale(390) === 1`, `shipScale(1366) === 1.15`, and `shipScale(900)` lies between them.
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `node --experimental-strip-types --test src/game/palette.test.ts src/game/hud-layout.test.ts`
  - Expected: FAIL (module missing).
- [ ] **Step 3: Implement `palette.ts` and `shipScale`, then wire them into `combat.ts` and `mecha.ts`.** Enemy shots draw `glowSprite(THREAT.shotGlow)` plus a white core disc. Keep each special shot's distinct color only as its trail tint, so every hostile shot reads magenta.
- [ ] **Step 4: Run the full game suite.** Same command as Task 2 Step 4, plus the new files. Expected: all PASS. Also run `npm run typecheck` and `npm run lint`: exit 0, with no new warnings beyond today's 6.
- [ ] **Step 5: Commit.** `git commit -m "readability: magenta shots, warm enemies, darker floors, desktop ship scale"`.

### Task 4: In-game autopilot check and Elite boss

**Files:**
- Create: `scripts/autopilot-playtest.mjs` (ported from the audit bot at `C:\Users\mscof\AppData\Local\Temp\claude\s\207964569026\scratchpad\wing-audit\playtest.mjs` and `modes.mjs`; it uses `window.__controlsTest`, which is dev or `?debug` only).
- Modify:
  - `package.json`: add the script `"playtest:autopilot": "node scripts/autopilot-playtest.mjs"`. Not part of `npm test`, because it needs a running server.
  - Elite boss values in `src/game/data.ts` or `src/game/meta/modes.ts`, only if the check fails.

**Interfaces:**
- CLI: `node scripts/autopilot-playtest.mjs --url http://127.0.0.1:8090/ --modes first,sortie,elite`.
- Prints JSON `{ mode, won, endHp, maxHp, minHp, seconds }[]`.
- Exits 1 if the First Sortie `endHp > 0.5 * maxHp`, or if `elite.won === true`.

- [ ] **Step 1: Write the script and run it against the dev server** (`VITE_AUTH_ENABLED=false npx vite dev --host 127.0.0.1 --port 8090 --strictPort`). Expected: if Tasks 2–3 did their job, `first` is hurt and `sortie` is lost; `elite` may still be won.
- [ ] **Step 2: If `elite.won`, raise the Elite boss's hull or damage until the script exits 0.** Rerun the Task 2 Step 4 suite to confirm the careful-pilot tests still pass.
- [ ] **Step 3: Commit.** `git commit -m "playtest: in-game autopilot check; elite boss needs real play"`.

### Task 5: Before/after evidence

**Files:**
- Create: `docs/playtests/2026-12-19-agency-readability.md`

- [ ] **Step 1: Take screenshots.** Capture phone (390×844) and desktop (1366×768) combat screenshots at t≈20 s on `master` (via `git stash` or a worktree) and on the branch, saved under `docs/playtests/shots/`.
- [ ] **Step 2: Write the report.** It holds the sim tables (baseline vs after), the autopilot script JSON before and after, the screenshots, and the test-suite results with exact pass counts.
- [ ] **Step 3: Run the verification commands.** `npm run typecheck`, `npm run lint`, the full game suite, `PWA_BASE=/wing-protocol/ npm run build:pwa`, and `npm run test:smoke`. All exit 0, except that test:smoke may take a second, warm run.
- [ ] **Step 4: Commit.** `git commit -m "docs: agency & readability before/after"`. Then stop and report to the user. Do not push.
