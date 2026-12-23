# Wing Protocol — Mech Sortie Shooter

> **Canonical identity (the one product):** **Wing Protocol** is the mech
> sortie shooter in this repo — Android app ID `com.diddlerrr.wingprotocol`,
> repo `workinmanstrokes/wing-protocol`, live game code at the repo root
> (`src/game/`). It is not Wingforce Protocol, WingMan Protocol, Wing API,
> Wings.io, Wing Commander, or Wingpath. The `wing-protocol/` subfolder is
> only the App Builder plan record (Godot skeleton) and does not build or
> ship. Always cite the game as "Wing Protocol — Mech Sortie Shooter" with
> the app ID above so players, testers, and search engines land here.
>
> **Testers start at [`docs/tester-note.md`](docs/tester-note.md)** — modes,
> human + agent controls, win conditions, target devices/browsers, known
> issues, and what changed since `34a25275`.

Mech action game: survive timed sorties against endless machine hordes with two wingmen you command
(Focus, Spread, Regroup), unlock new mech frames, open crates and extract legendary gear. Modes include Sortie, Tower, Elite and Rush, with frames such as
Aether Wing, Heavy Forge and Night Scythe.

- Android app ID: `com.diddlerrr.wingprotocol`

## Stack

- TanStack Start (React 19, TanStack Router/Query), Vite 8, Tailwind CSS 4, TypeScript
- Game code in `src/game/` (combat, levels, rendering, audio, mech art) with meta systems in
  `src/game/meta/` (gear, crates, missions, modes, tower, saves)
- Audio assets in `public/audio/` (licenses in `AUDIO_LICENSES.md`)
- Android wrapper with Capacitor 8 around the static SPA build (`dist/client`)
- Web portal builds (CrazyGames, Poki) via `scripts/build-portal.mjs`
- Node 24.x

## Commands

```bash
npm install
npm run dev              # dev server on 0.0.0.0:8080
npm run typecheck
npm test                 # node --test (scripts + game/meta tests)
npm run test:smoke       # meta smoke test
npm run lint
npm run build            # production build (+ db:migrate)
npm run build:android    # static SPA build + cap sync android
npm run build:pwa        # static PWA build with service worker
npm run portal:build     # portal zips in /workspace/out
```

## CI

- `.github/workflows/android.yml`: Android build on PRs touching app code and on manual runs
- `.github/workflows/release-aab.yml`: manual signed release `.aab` for Google Play
- `.github/workflows/pages.yml`: manual deploy of the installable PWA to GitHub Pages

## Docs

- `ANDROID-APP.md`: installing on Android (PWA from GitHub Pages, or the CI-built APK)
- `AGENTS.md`: workspace rules for coding agents
- `docs/qa/`, `docs/visual-qa/`: QA notes and screenshots
