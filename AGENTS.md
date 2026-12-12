# AGENTS.md: Street Brawl Helper mod

A Panorama mod for Deadlock's Street Brawl draft screen. `main` is the mod; the old Electron app is on `electron-app`.

## Stack (do not switch)

npm, Node 20+, TypeScript run through tsx, tests on `node:test` (`tsx --test`), esbuild for the bundle, oxlint, Prettier. No backend, no secrets.

## Commands

- `npm run check`: `tsc --noEmit`, oxlint, `prettier --check`, tests. CI runs it on every push to `main`. It needs no game install.
- `npm run setup`, `npm run extract`, `npm run build`: need a Deadlock install (path in `scripts/lib.ts`). The build writes `build/pak06_dir.vpk`, `dist/sb-helper-<version>.zip` and `dist/gamebanana/`, and stops unless the vpk decompiles back to the sources.
- `npm run report [-- <saved log>]`, `npm run pictures`, `npm run log:watch`: after or during a match.
- `npm run heldout`: reads `build/train/picks.jsonl.gz` (from `npm run train:fetch`) and writes `data/heldout.json` (0.5.8's old M-numbers; the report no longer prints them). `npm run report` also replays every `logs/console-*.log` under the last build's scoring rules and this one's (`withRules` in `core.ts`).
- `npm run drafts:fetch`: the drafts of high-elo Street Brawl matches from replays: the old window's whole candidate pool, then a fresh window from 2026-12-07 00:00 ET to the fetch's first start, into `build/train/drafts-fresh/` (no demo query after `SBH_DEADLINE=<ISO time>`; `SBH_FRESH_PARTIAL=1` ranks the fresh window on the hero stats already in the cache, `SBH_FRESH_FIRST=<n>` queries the first n fresh demos before the rest of the old pool; deadlock-api demo query, at most 200 an hour, about 3 h for 500) into `build/train/drafts.jsonl.gz`; caches and the restart state in `build/train/drafts/` (a restart polls a query in flight, never sends it again). Account ids stay in `build/`. Needs Node 22.15+ for zstd (else the `zstd` CLI). Hero-stats and metadata calls share the API's budget of 65,000 MB read per IP per hour (624k accounts of hero stats take about 70,000 MB), so a fresh fetch waits out the budget once; `get` honours `next_request_in`.
- `npm run drafts:read`: rebuilds `build/train/drafts.jsonl.gz` and `drafts-fresh.jsonl.gz` from the caches with no network, as far down each ranking as the fetch worked (`read.json`; `SBH_DRAFTS=<n>` reads the first n with a demo), naming any missing cache file. Pawns, game time, kept card, round, choice, owned items and re-rolls are read there (`readMatch` in `scripts/train/drafts.ts`); change the rules, then rerun this, not the fetch.
- `npm run qualifying:meta`: every qualifying player-match of the drafts window's metadata (484k matches; accounts, hero stats and badges from the `build/train/drafts/` caches, picks from `build/train/picks.jsonl.gz` joined on match and hero) into `build/train/qual-meta.jsonl.gz`, with no account id. Fetches only the badges the replays never needed (`/v1/players/rank`, into `build/train/drafts/qual-ranks.json`; 67k accounts took about 10 min), then reads offline (about 2 min).
- `npm run qualifying`: 0.5.10's fits from the Fit sets (old-window matches below the first Test match 149643942): the refit of 0.5.9's scorer, the logit with the new inputs and pair terms (`scripts/train/fit0510.ts`; L2 among 0.1 to 16 on the newest 20%), the all-inputs offline logit, the learning-curve logits, 10 fits on shuffled kept cards and the LightGBM trees (`scripts/train/trees.py`, `uv run --offline --with lightgbm`; install once with the network) into `build/train/fit-0510.json`. `data/fit-059.json` is the 0.5.9 table and is not rewritten. About 45 min on 1,844 replays. The withdrawn table-swap tables and model only with `SBH_TABLE_SWAP=1` (needs `npm run qualifying:meta`).
- `npm run yardstick`: random, 0.5.8, 0.5.9 as shipped, refit, logit, trees and the offline logit with Y1, either-card, Y2 (ties for first at 2 decimals count as hits) and bootstrap SEs, on the frozen Test sets and the fresh sets (judged from 100 fresh matches), the verdict (candidate over 2 paired SE above 0.5.9 on both; trees packed larger than the room under the vpk cap leave the logit the candidate), the learning curve, covered sets, per hero, the shuffled fits, `port.ts` against `callFor` and the mod's call, into `data/yardstick.json`. It writes the logit's packed table to `data/fit-0510.json` and removes it again unless the verdict ships it; the mod carries that file when it exists, else `data/fit-059.json` (`fittedFile` in `scripts/slim.ts`). `npm run report` turns it into at most 10 screens in `report/high-elo-drafts.md` (check with `~/.claude/local-tools/md2screens.py --check`; a screen taller than a phone splits and counts twice) and the same screens one heading lower in REPORT.md.
- Scoring rules: `core.ts` runs rules 11 (0.5.11), which is rules 10's call shown another way: `callFor` makes 0.5.8's call (rules 8), then `callFitted` reorders the cards by fitted utility when the data carries a fitted table, keeping 0.5.8's rows and re-roll calls; with no table it is 0.5.8's call. A table with `pair` (0.5.10) reads two more inputs and the pair terms of the enemy heroes and owned items (`cardsOf10`); rules 9 is the same code handed the 0.5.9 table. Rules 11 changes the display only (`explained` in `core.ts`): each plate gets `sign` (`signOf`, cuts in `SIGN_CUTS`) and `model` (`modelRows`, rows that sum to `plate.score` in cents), `plateCells` and `tipLines` give the plate's and the hover box's texts, and `plate.score`, take, tie and re-roll stay rules 10's (the yardstick checks it on every Test set and tallies signs and row sums into `display` of `data/yardstick.json`). `npx tsx scripts/signs-page.ts <saved log>` draws the plates and a hover box into `report/signs-0511.html`. The 0.5.10 vpk is 7,526,531 bytes, 30,655 under the cap of 7,557,186 (1 MB over the 0.4.0 vpk).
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
