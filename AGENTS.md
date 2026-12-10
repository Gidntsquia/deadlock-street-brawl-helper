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
- `npm run qualifying`: 0.5.9's fitted scorer from qualifying high-elo players only, nothing from the first Test match on: a conditional logit over each Fit set's cards with the kept card as target (`scripts/train/fit059.ts`, in TypeScript; L2 picked among 0.1, 0.5 and 2 on the newest 20% of Fit matches, then fitted on all of them, plus the per-card fit and 10 fits on shuffled kept cards) into `build/train/fit-059.json`, and the packed table the mod carries into `data/fit-059.json` (committed, about 75 kB). Also the pick and win tables into `build/train/qualifying.json`; the earlier table-swap build-fit model (`train-qual.py`) only with `SBH_TABLE_SWAP=1`. No network, about 12 min on `SBH_DRAFTS=1228`. A fit that does not converge stops the run.
- `npm run yardstick`: random, 0.5.8, the per-card fit and 0.5.9 with Y1, either-card and Y2 (ties for first at 2 decimals count as hits) and bootstrap SEs, on all Test sets and on the covered sets (each card 50+ Fit offers; one line for 100+), per hero with 30+ covered sets, the solid verdict (Y1 5.0+ points above 0.5.8 on all Test sets and over 2 SE above on the covered sets), the shuffled fits against a random pick, and two checks on every Test set: `port.ts` (a copy of 0.5.8's scorer) against `callFor`, and the mod's own 0.5.9 call (`callFor` under rules 9 on `data/fit-059.json`) against the 0.5.9 row. Into `data/yardstick.json` (about 13 min on 1,228 replays); it stops when `data/fit-059.json` is not from the same fit as `build/train/fit-059.json`. `npm run report` turns it into at most 10 screens in `report/high-elo-drafts.md` (the screens format of the config repo's `docs/report-style.md`; check with `~/.claude/local-tools/md2screens.py --check`; a screen taller than a phone splits and counts twice) and the same screens one heading lower in REPORT.md.
- Scoring rules: `core.ts` runs rules 9 (0.5.9): `callFor` makes 0.5.8's call (rules 8), then `callFitted` reorders the cards by fitted utility when the data carries a fitted table, keeping 0.5.8's rows and re-roll calls; with no table it is 0.5.8's call. The 0.5.9 vpk is 7,509,402 bytes, 47,784 under the cap of 1 MB over the 0.4.0 vpk.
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
