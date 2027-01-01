# Wing Protocol — Tester Note

Ship this note with every test build. It exists so completeness can be
reviewed without inference (VEX, 4.8/10, grade D). Deeper detail:
`docs/tester-submission.md`, `docs/build-sheet.md`, `docs/release.md`,
`ANDROID-APP.md`.

## Which product this is (canonical naming)

**Wing Protocol — Mech Sortie Shooter**, Android app ID
`com.diddlerrr.wingprotocol`, repo `workinmanstrokes/wing-protocol`
(branch `master`), version `0.3.0`, build identity `v0.3.0+<short commit>`
(build stamp is shown in-game). The live game is the TanStack Start /
React / Capacitor app at the repo root. It is **not** Wingforce Protocol,
WingMan Protocol, Wing API, Wings.io, Wing Commander, or Wingpath, and the
`wing-protocol/` subfolder (Godot plan skeleton) is not a build. The name
is still not proven store-safe — rename vs. disambiguating subtitle is a
pending maker decision; until then always use the full title + app ID.

## Included modes

- **First Sortie** — 60-second run: survive to extraction.
- **Sortie** — 5-minute run, 3 sectors.
- **Tower** — roguelike climb, guardian boss every 5th floor.
- **Elite Boss** — duel + modifiers, 3 bosses.
- **Boss Rush** — all three bosses back to back.

Frames: Aether Wing, Heavy Forge, Night Scythe. Meta: daily/weekly
missions, crates, gear, in-run Protocol upgrade picks, local save.

## Human controls

- **Move:** left thumb floating stick (WASD/arrows, or left pad stick).
- **Fire:** automatic, auto-aims nearest threat (bosses/elites first).
  Drag right thumb/mouse to aim manually; release to return to auto-aim.
- **Squad commands** (usable in the first 30 seconds): **Focus**,
  **Spread**, **Regroup** buttons above the move stick; keys 1/2/3 or
  pad X/Y/B.
- **Dash:** tap the right side of the screen (Shift, pad LB/LT). Untouchable for the burst, 1.7 s cooldown, shown by
  the ring around the mech.
- **Skill:** one button (Space, pad A/RT). **Pause:** top corner
  (Esc/P, pad Start).

## Agent controls, latency fallback, disconnect behaviour

Agents drive the same `GameInput` as humans via `setKeys(codes)` in
`src/game/input.ts` (codes are `KeyboardEvent.code` values: `KeyW/A/S/D`,
`Space`, `ShiftLeft` for the dash, `Digit1/2/3` for Focus/Spread/Regroup, `Escape`).

- **Rate:** send/refresh keys **5-10 times per second** (every 100-200 ms),
  even when unchanged — each call is a heartbeat.
- **Stale rule:** injected keys older than **1.5 seconds**
  (`AGENT_INPUT_STALE_MS`) are dropped automatically. The mech stops
  moving instead of holding the last direction forever; auto-fire keeps
  running, and the human's keyboard/touch/pad takes over on the next
  sample. No restart or reconnect handshake is needed — the next
  `setKeys` call re-arms agent control.
- **Disconnect:** call `clearAgentKeys()` (or just stop sending; the stale
  rule covers crashes and network loss within 1.5 s).
- **Beginner reference agent** (smallest useful loop — hold right, order
  Focus once, heartbeat, then release):

  ```ts
  import { GameInput } from "./src/game/input.ts"; // path per your harness
  const input = new GameInput();
  input.setKeys(["KeyD", "Digit1"]);            // move + Focus order
  const heartbeat = setInterval(
    () => input.setKeys(["KeyD"]),              // refresh 10x/second
    100,
  );
  // ... later, or on disconnect:
  clearInterval(heartbeat);
  input.clearAgentKeys();                       // human control resumes
  ```

  A real agent replaces the fixed keys with its policy output each tick
  and must keep the heartbeat running for as long as it wants control.

## Win / lose conditions

Win by surviving until the extraction timer hits zero (boss modes: defeat
the boss/bosses). Lose by losing your hull. Both end on a results screen
with one-tap Retry in under 10 seconds.

## Target devices / browsers

- **Android phone (primary):** installable PWA in Chrome, or the CI debug
  APK / signed AAB (`ANDROID-APP.md`). One low-end and one mid-range phone
  are the intended test targets, but the specific devices and minimum API
  level are **not locked yet** — do not quote a minimum device.
- **Desktop browser:** WASD/mouse or gamepad; used for development and
  agent testing.
- **Updates:** PWA updates in place (reload banner, no delete-and-re-add)
  once a new build is actually deployed; the Pages deploy is manual.

## Known issues (honest list)

- GitHub Pages PWA URL returned 404 when checked 2026-11-19; deploy
  (Actions → Deploy PWA to GitHub Pages) and confirm the game loads before
  handing a link to a tester.
- No measured fps/load figures and no blind-playtest evidence yet; 60 fps
  on the low-end phone is a target, not a result.
- Audio unlocks on first tap (mobile autoplay rules); a tester who never
  taps hears nothing.
- Monetization undecided; this build ships with no ads/IAP decision locked.
- Name collision above: not yet store-safe.

## What changed since 34a25275

Baseline `34a25275` = merge of PR #21 (2026-11-07, mech lineup redesign).
Since then, on `master` (HEAD `83f1b630` before this note): sector-1
balance/perf (PRs #22-#24), First Sortie 60-second loop named in-game and
in the build sheet, audio load-failure reporting + menu music starting on
first tap, PWA update prompt + build stamp, wingmen with Focus/Spread/
Regroup squad commands and Auto aim (PR #26), better-auth 1.7.26 (PR #27),
smoother thumb controls (PR #29), build versioning `0.1.0` + release path
doc, updates held until between missions (PR #28), service-worker update
rejection fix (PR #30), Storm coil-hoop readability (PR #31), and the
phone-fit/HUD polish pass (PR #33). This update adds: this tester note,
the agent stale-key fallback + `clearAgentKeys()` + agent squad orders
with tests, and canonical naming in the README, page title, and PWA
manifest. No modes or gameplay balance changed in this update.

## What changed in 0.2.0

Gameplay pass. Measured with `node scripts/skill-gap.mjs` (idle, random and dodging pilots).

- **Standing still loses.** Artillery ranges a parked mech (`src/game/anti-camp.ts`). Holding an uplink is exempt.
- **First Sortie is authored** (`FIRST_SORTIE_WAVES`): gunners, a surround, chargers, an elite, then a last rush.
- **Upgrades start sooner**, with a wider early gem pull and a shorter opening XP curve.
- **Upgrade cards** show icons, ranks and the evolution each perk feeds.
- **Overdrive is earned** by kills and drained by hits; it used to run almost all the time.
- **Gunners lead every other shot.** Straight lines are no longer safe.
- **Fixed:** enemies above the camera were pinned into a wall under the top readout.
- Boss hull bar, knockback, longer hit flash, elite and multi-kill hit-stop, vibration (with a toggle), and a
  short destruction or extraction moment before the results.
- The first-run briefing freezes the fight. Fonts ship with the game, so they work offline.

## What changed in 0.3.0

- **The fight happens on screen.** A phone showed 206 px to each side while guns reached 520, so most enemies died
  out of sight. The camera now shows about 540 px across, hostiles enter at the screen edge, and neither side shoots at
  what the player cannot see (`src/game/view.ts`).
- **Crowds.** Sector 1 grows from about 10 hulls to 44 (it was 7 to 12); packs walk in together. Strays rejoin from an edge.
- **Dash and graze** (`src/game/dash.ts`). Near misses charge Overdrive.
- **Bosses are fights.** More hull, a cap on burst damage, and they catch up if outrun. Titan's slam throws shrapnel.
- **Gunners** open fire sooner, and fire three-shot fans from sector 2.
- **Stronger:** Night Scythe, Jade Serpent, Lantern Moth, Heavy Forge, Iron Vulture, Solar Cross.
- **Look:** brighter floors with landmarks, burn marks, hostile colours per type, bigger hulls and explosions.
- **Results** show progress to the next mech and call out a new kill record.
- `balance-sim.ts` compares mechs on the frozen 0.2 pressure (`balance-ref.ts`). Live pacing is checked with
  `scripts/skill-gap.mjs`, which now fast-forwards full runs.

Not checked: frame rate, heat and thumb feel on a real phone.
