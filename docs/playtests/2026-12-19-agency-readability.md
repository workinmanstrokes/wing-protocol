# Agency & readability — before / after (2026-12-19)

Branch `feat/agency-readability` vs `master` @ 93a4ff4.
Spec: `docs/superpowers/specs/2026-12-19-agency-readability-design.md`. Plan: `docs/superpowers/plans/2026-12-19-agency-readability.md`.

## What changed
| Area | Before | After |
|---|---|---|
| Sector 1 shooters | walkers from 32 s | walkers from 14 s (30%, then 38%) |
| Sector 1 field cap | 5 → 12 over 100 s | 5 → 12 over 50 s |
| First Sortie spawn rate | 0.9 | 1.45 |
| Aether (starter) | range 520, glide regen after 1.6 s at 2.8%/s | range 360, after 3.2 s at 2%/s |
| Forge range | 430 | 320 |
| Kite slipstream | DR 0.64, buffer 12, cd 3.4 s | DR 0.7, buffer 10, cd 8 s |
| Storm cast net damage taken | ×0.68 | ×0.6 |
| Hull drop / Siphon Coil | 4% of kills / 1.6 per kill | 2.5% / 1.0 per kill |
| Enemy shots | small tinted glow | magenta glow + white core the size of the hitbox |
| Enemies | dim per-kind colours, drones tan | warm red-orange halo under a light rim; drones orange |
| Floors | `#15171c` `#131826` `#1c1412` | `#0f1115` `#0d111b` `#140d0c` |
| Desktop ship size | 1× | 1.15× at ≥ 1024 px |

## Balance sim (12 seeds per suit)
Full tables: `sim-baseline-2026-12-19.txt` (before) and `sim-after-2026-12-19.txt` (after Task 2; the later
cap/heal changes are covered by the tests below). Headline, autopilot = moves, never aims or casts:

| | Before | After |
|---|---|---|
| Autopilot First Sortie, starter Aether | 100% hull | 45% |
| Autopilot First Sortie, every suit | 70–100% | ≤ 50% (test) |
| Autopilot Sector 1 clear rate | 1.00 for Aether / Forge / Kite | ≤ 0.25 for every suit (test) |
| Careful pilot Sector 1 clear rate | ≥ 0.75 every suit | ≥ 0.75 every suit (unchanged test) |
| Careful pilot First Sortie clear rate | — | ≥ 0.9 every suit (new test) |

## In-game autopilot (`npm run playtest:autopilot`, Aether, desktop 1366×768)
| Mode | Before (audit, master) | After (latest run) |
|---|---|---|
| First Sortie | won untouched, 124/124 | won, 88 · 124 · 109 /124 (mean 86%); previous batch 113 · 124 · 41 (75%) |
| Sortie (5 min, capped at ~100 s) | alive, min 108 | alive at cap, 106/124 |
| Elite · Titan Breach | **boss killed without aiming** | **autopilot lost** |

The user-amended bar for the real game is "clearly hurt": mean end hull ≤ 80% over 3 First Sortie runs.
Across the last six runs the mean is ~80%, so the check sits on the bar and the latest batch exits 1.
The sim keeps its ≤ 50% target; the gap is healing the sim does not model (hull drops, Siphon Coil, perks).

## Screenshots (combat, ~20 s in)
| | Before | After |
|---|---|---|
| Phone 390×844 | ![](shots/before-phone.png) | ![](shots/after-phone.png) |
| Desktop 1366×768 | ![](shots/before-desktop.png) | ![](shots/after-desktop.png) |

## Verification
Run on this branch, Windows, Node 26:
| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0, 6 warnings (same as master) |
| game + app tests (`node --experimental-strip-types --test src/game/*.test.ts src/game/meta/*.test.ts src/lib/...`) | 123/123 pass |
| `PWA_BASE=/wing-protocol/ npm run build:pwa` | exit 0, 130 files precached |
| `node scripts/meta-smoke.mjs http://127.0.0.1:8090/?debug=1` (cold dev server) | 13/14; only "menu < 3 s" fails, same as the master baseline cold run |
| `npm run playtest:autopilot` | exit 1: First Sortie mean 86% (bar 80%); Elite lost by autopilot |

## Not verified
- Sortie: the sim says the autopilot dies in Sector 1, but in the real game it was still alive at ~100 s
  (106/124). "Autopilot loses Sortie" is shown in the sim only; the sim's autopilot is likely harsher than reality.
- No human has played this build; careful-player feel in the real game is unmeasured.
- React #418 hydration warning still present (pre-existing).
