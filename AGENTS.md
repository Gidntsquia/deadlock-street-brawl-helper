# AGENTS.md: Street Brawl Helper mod

A Panorama mod for Deadlock's Street Brawl draft screen. `main` is the mod; the old Electron app is on `electron-app`.

## Stack (do not switch)

npm, Node 20+, TypeScript run through tsx, tests on `node:test` (`tsx --test`), esbuild for the bundle, oxlint, Prettier. No backend, no secrets.

## Commands

- `npm run check`: `tsc --noEmit`, oxlint, `prettier --check`, tests. CI runs it on every push to `main`. It needs no game install.
- `npm run setup`, `npm run extract`, `npm run build`: need a Deadlock install (path in `scripts/lib.ts`). The build writes `build/pak06_dir.vpk`, `dist/sb-helper-<version>.zip` and `dist/gamebanana/`, and stops unless the vpk decompiles back to the sources.
- `npm run report [-- <saved log>]`, `npm run pictures`, `npm run log:watch`: after or during a match.
- `npm run heldout`: reads `build/train/picks.jsonl.gz` (from `npm run train:fetch`) and writes `data/heldout.json` (0.5.8's old M-numbers; the report no longer prints them). `npm run report` also replays every `logs/console-*.log` under the last build's scoring rules and this one's (`withRules` in `core.ts`).
- `npm run drafts:fetch`: the drafts of 500 high-elo Street Brawl matches from replays (`SBH_DRAFTS=<n>` for more, in the same rank order; deadlock-api demo query, at most 200 an hour, about 3 h for 500) into `build/train/drafts.jsonl.gz`; caches and the restart state in `build/train/drafts/` (a restart polls a query in flight, never sends it again). Account ids stay in `build/`. Needs Node 22.15+ for zstd (else the `zstd` CLI). Hero-stats and metadata calls share the API's budget of 65,000 MB read per IP per hour (624k accounts of hero stats take about 70,000 MB), so a fresh fetch waits out the budget once; `get` honours `next_request_in`.
- `npm run drafts:read`: rebuilds `build/train/drafts.jsonl.gz` from the caches in `build/train/drafts/` with no network (about 20 s; `SBH_DRAFTS=<n>` reads the first n with a demo, as the fetch did), naming any missing cache file. The caches hold 1,228 matches (the 2,000 fetch was stopped on 2026-12-10), so the current tables come from `SBH_DRAFTS=1228`. Pawns, game time, kept card, round, choice, owned items and re-rolls are read there (`readMatch` in `scripts/train/drafts.ts`); change the rules, then rerun this, not the fetch.
- `npm run qualifying:meta`: every qualifying player-match of the drafts window's metadata (484k matches; accounts, hero stats and badges from the `build/train/drafts/` caches, picks from `build/train/picks.jsonl.gz` joined on match and hero) into `build/train/qual-meta.jsonl.gz`, with no account id. Fetches only the badges the replays never needed (`/v1/players/rank`, into `build/train/drafts/qual-ranks.json`; 67k accounts took about 10 min), then reads offline (about 2 min).
- `npm run qualifying`: 0.5.9's tables from qualifying high-elo players only, nothing from the first Test match on: picks over offers per card (enhanced copies apart) from the Fit replays, wins over picks per item, enemy, pair and enhanced copy from `qual-meta.jsonl.gz` below the first Test match; the 50 rules applied where they are read. Into `build/train/qualifying.json`, and the build-fit model retrained on the same metadata's qualifying winners for heroes with 50 or more (`scripts/train/train-qual.py`, torch from the uv cache offline) into `build/train/model-059.json`. No network.
- `npm run yardstick`: random, 0.5.8 and 0.5.9 (`scripts/train/score059.ts` on `port.ts`, a copy of `callFor` under rules 8 that the yardstick checks against `callFor` on every Test set) with Y1, either-card and Y2 (ties for first at 2 decimals count as hits) and bootstrap SEs, on the full Test and on the sets whose cards each have 50+ Fit offers, per hero with 200+ Test sets and the ship checks, into `data/yardstick.json` (about 15 min on 1,228 replays). `npm run report` turns it into at most 10 screens in `report/high-elo-drafts.md` (the screens format of the config repo's `docs/report-style.md`; check with `~/.claude/local-tools/md2screens.py --check`) and the same screens one heading lower in REPORT.md.
- `npm run install:direct`, `npm run uninstall`: copy or remove the one vpk in the game's addons folder. The user installs builds himself; agents do not start the game or install.

## Layout

- `src/draft/` the draft script (`core.ts` is pure and tested), `src/names/`, `src/layout/` the snippets and stylesheet.
- `vendor/app/` copies of the app's engine and data from the `electron-app` branch. `@app/*` and `APP` point there. Refresh by copying the same files again; never edit them here.
- `gamebanana/`, `media/`, `docs/`: sources of the upload folder and the README GIF.
- `extracted/`, `tools/`, `build/`, `dist/`, `report/`, `logs/`, `plans/` are gitignored. Nothing of Valve's is committed.

## Rules

- Releases are tagged `mod-v<version>`, never `v` (that prefix triggers the app's release workflow on `electron-app`).
- Never listen to `CitadelPurchaseModItem` or `CitadelShopModIconClickedInPurchasePanel`, and never call `SetFocus`: all crashed the game. The build refuses them.
- Every `SBH` log line stays until the full release; `npm run report` reads them.
- Texts for users: no `!`, em dashes, arrows or middle dots.
- Docs for users live in the wiki (`Mod-*` pages).
