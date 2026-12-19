# Agency & Readability — design (approved 2026-12-19)

## Intent
Blind playtesters must feel their input matters in the first minute, and must
see threats clearly. A play-test audit showed a no-aim, no-skill bot that only
circle-strafes wins First Sortie untouched and kills the Elite boss; enemies
and enemy bullets are dim and tiny, contradicting docs/tester-submission.md.

## Approaches considered
- A. First Sortie itself losable by a passive player — strongest hook, newcomer bounce risk.
- B. First Sortie stays a gentle tutorial; pressure only in Sortie/Elite — safe, keeps the "nothing matters" first impression.
- **C. Chosen (in-between):** autopilot survives First Sortie but badly hurt; loses Sortie/Elite; careful pilot wins everywhere.

## Goals / acceptance (measured in balance-sim)
- New "autopilot" pilot profile (moves, never aims manually, never uses Skill or squad orders).
- First Sortie: autopilot mean end hull <= 50%.
- Sector 1 sortie: autopilot clear rate <= 25%; careful pilot clear rate stays >= 75% for every suit (existing test).
- Elite boss not killable by auto-fire alone (play-test bot loses or times out).
- Amended 2026-12-19 (user): in the real game First Sortie only needs to leave the autopilot
  "clearly hurt": mean end hull <= 80% over 3 runs (`npm run playtest:autopilot`). The sim keeps
  the <= 50% target; the gap is healing the sim does not model (hull drops, Siphon Coil, perks).

## Levers (builder's call on exact numbers)
Lower passive hull regen; wave pressure (alive count rises and falls instead of a flat cap);
stronger squad orders and Skill payoff; Elite boss retune.

## Readability
Match tester sheet: enemy bullets ~3x larger, bright magenta with white core;
enemies warm orange/red with light outline; slightly darker floor; ships ~15% larger on desktop.

## Non-goals / anti-goals
No new modes, no monetization changes, no Android-only changes. Failure even if "harder":
careful pilot can't clear, or First Sortie kills newcomers who move.

## Verification
Sim numbers before/after, newcomer play-test bot rerun, full test suite, phone and desktop
screenshots before/after. Work on branch feat/agency-readability; no push/merge without approval.
