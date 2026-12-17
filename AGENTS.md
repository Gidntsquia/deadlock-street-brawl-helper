# AGENTS.md: Street Brawl Helper mod

A Panorama mod for Deadlock's Street Brawl draft screen. `main` is the mod; the old Electron app is on `electron-app`.

How the call works and where each file sits: `ARCHITECTURE.md`.

## Stack (do not switch)

npm, Node 20+, TypeScript run through tsx, tests on `node:test` (`tsx --test`), esbuild for the bundle, oxlint, Prettier. No backend, no secrets.

## Commands

- `npm run check`: `tsc --noEmit`, `tsc --noEmit -p tsconfig.src.json` (`src/` with `noUnusedLocals` and `noUnusedParameters`), oxlint (`--deny-warnings`; `.oxlintrc.json` limits depth, parameters, function and file length with no per-file override), `prettier --check`, `npm run tells`, `npm run unused`, `npm run duplicates`, tests. CI runs it on every push to `main`. It needs no game install.
- `npm run tells`: exits 1 when a tracked `src/` or `scripts/` file holds more than 1 comment or a comment over 2 lines (`scripts/check/comments.ts` finds them). `npm run unused` is knip (`knip.json`: unused exports, files and dependencies); `npm run duplicates` is jscpd (repeated blocks of 70 tokens or more outside tests).
- `npm run golden [-- --diff]`: replays every `logs/console-*.log` and writes or compares each draft's call, plate cells, hover lines, re-roll lines and `SBH draft` / `SBH pips` lines in `build/golden.json`. `--diff` exits 1 on any difference. Run it after any change under `src/draft/`.
- `npm run call:time`: calls every logged draft of `logs/` on the game's path and prints the drafts, the sets with a re-roll left, the estimates made (equal to those sets when the cache works) and, on the last line, the mean ms a draft. Run it after a change to the call's cost.
- `npm run setup`, `npm run extract`, `npm run build`: need a Deadlock install (path in `scripts/paths.ts`). The build writes two vpks from the same sources: `build/pak06_dir.vpk` with minified scripts (cap 6,055,488 bytes) into `dist/sb-helper-<version>.zip` and `dist/gamebanana/`, and `build/plain/pak06_dir.vpk` with plain scripts (cap 7,557,186 bytes, the game's) into `dist/sb-helper-<version>-plain.zip`. It stops unless each vpk decompiles back to its sources. `npm run imbue:fetch` refreshes the imbue data.
- `npm run report [-- <saved log>]`, `npm run pictures`, `npm run log:watch`: after or during a match. The report's Lag table gives per match the call's work and wall time, the slowest tick, the idle ticks and how many drafts an event opened, beside the 0.5.20 figures. The report replays drafts of the current rules and reads the calls of older builds from `data/old-log-calls.json` (frozen when the old rules were deleted); it writes `REPORT.md`, `report/screen-*.png` and `report/high-elo-drafts.md`.
- `npx tsx scripts/report/boxes-page.ts <saved log> [out dir] [heroes]`: draws every logged draft's boxes and heroes' ability orders and exits 1 when a box's `Best card now` is not the suggested card's total.
- `npm run yardstick`: the quick check, about 15 s from committed files only. Calls the 300 Test sets of `data/yardstick-sample.json` with the shipped call and compares each with its stored call; exits 1 on any change. `-- --update` rewrites the stored calls after an intended change.
- `npm run yardstick:full`: every frozen and fresh Test set (`build/train/`), the shipped call, match-cluster bootstrap SE, into `data/yardstick.json`. About 7 min in `SBH_WORKERS` processes (default the cores less one, at most 3; `scripts/train/workers.ts`).
- `npm run yardstick:sample`: redraws the 300-set sample from `build/train/` (seed 14).
- `npm run drafts:fetch`: the drafts of high-elo Street Brawl matches from replays (deadlock-api demo query, at most 200 an hour) into `build/train/drafts.jsonl.gz` and `drafts-fresh.jsonl.gz`; `SBH_WINDOW=new` fetches up to 1,500 demos of later matches into `drafts-new.jsonl.gz`. Caches and the restart state are in `build/train/drafts/` (a restart polls a query in flight, never sends it again). `SBH_DEADLINE=<ISO time>` stops new demo queries. Account ids stay in `build/`. Hero-stats and metadata calls share the API's 65,000 MB per IP per hour; `get` honours `next_request_in`.
- `npm run drafts:read`: rebuilds the drafts files (old, fresh and new windows) from the caches with no network, repairing option slots that hold a bonus or part id (`replays/repair.ts`) and marking the sets it cannot repair `bad`; it prints the counts. What a replay yields is read in `scripts/train/replays/read-match.ts`; change that, then rerun this, not the fetch.
- `npm run qualifying:meta`: every qualifying player-match of the drafts window into `build/train/qual-meta.jsonl.gz`, with no account id.
- `npm run rounds:fetch`: the Street Brawl rows of public matches after the Nov 30 patch from the deadlock-api data lake (parquet over https, read with `uv run --with duckdb`, one file at a time) into `build/train/rounds/`, then one line per match in `matches.jsonl.gz`; it prints the match count. `-- --no-pull` rebuilds the matches from the files already pulled. Account ids stay in `build/`.
- `npm run duel`: `data/duel-values.json` from the extracted vdata: per hero and item the log of gun DPS times effective health with the item over without. Needs `npm run extract`.
- `npm run constants`: lists every numeric constant of the call's files with its source from `data/constant-sources.json` (data count, derivation, game rule, display only, computing limit) and exits 1 on one without.
- `npm run rounds:fit`: the round-win model (`scripts/train/rounds/fit.ts`). Fit is matches below the first Test match 149643942 with the replay-draft matches left out, Tune from there to Dec 10, Held-out after (`windowOf`, `rounds/read.ts`). It picks the player L2 and then the item L2 on Tune, tries the rank-8 hero against enemy item terms, bootstraps the card spreads (24 refits, 6 of them also at 240 iterations) and writes `data/win-table.json` as `{made, facts, table}` (at most 40,000 bytes, no player terms, with `reach`) and `data/win-se.json`. `-- --bootstrap-only` redoes the bootstrap and both files from the stored fit; refits already in `build/train/rounds/boot/` are not redone.
- `npm run win:report`: writes `report/win-model.md`: Held-out log-loss against a hero-only model, calibration, and the slope of the win gap on predicted gain on the replay drafts. It reads Held-out; no number stops it.
- `npm run qualifying`: refits the pick model (`scripts/train/fit-tables.ts`) on the repaired Fit sets into `data/fit-table.json`, doubling the iteration cap until it converges, then computes the keep values per round from the pick gaps of the Fit sets with a re-roll left. The mod packs this table for the re-roll call. About 2 h.
- `npm run abilities`: writes `data/ability-orders.json`: per hero the order with the highest player-adjusted round-win rate among orders in 2,500 or more Fit matches of `build/train/rounds/matches.jsonl.gz`; a hero with none keeps the leading high-elo order of `build/train/qual-meta.jsonl.gz`.
- `npm run install:direct`, `npm run uninstall`: copy or remove the vpk in the game's addons folder. The user installs builds himself; agents do not start the game or install.
- The loop and review tools (`loop:score`, `calls:proof`, `named`, `loop:end`, the judged and fresh pages) and their data live on the local branch `loop-tools`, not on `main`.

## Code policy

- At most 1 comment a file, of at most 2 lines, for a reason the code cannot show at the place a reader would ask; `npm run check` fails on more under `src/` or `scripts/`. Everything else code cannot show (game or API behaviour, a crash, where a number comes from) goes in the Code-Notes page for its folder at `/home/jaxon/files/dsbh-wiki`, in the same change: `Code-Notes-src.md` (`src/`), `Code-Notes-scripts.md` (`scripts/`), `Code-Notes-scripts-train.md` (`scripts/train/`, Python included), `Code-Notes-tests.md` (both `__tests__` folders). Read the page for a folder before changing its code.
- No version history, rule numbers or plan tags in identifiers or notes; that history is in git and the wiki.
- No helper used once that only renames a call; no export nobody imports (knip); no repeated block (jscpd); no probe or debug code in a release.
- Validate at the boundaries (logs, game panels, API answers, files); trust typed values inside.
- One copy of each piece of logic: shared code goes in the module that owns the idea.
- Files stay under 500 lines (`src/` under 400).
- Whole-word names for fields and parameters that cross a function; no fallback (`??`) on a value its type already guarantees.
- Commit subjects: imperative, at most 72 characters.

## Rules

- Releases are tagged `mod-v<version>`, never `v` (that prefix triggers the app's release workflow on `electron-app`).
- Never listen to `CitadelPurchaseModItem` or `CitadelShopModIconClickedInPurchasePanel`, and never call `SetFocus`: all crashed the game. The build refuses them.
- Every `SBH` log line stays until the full release; `npm run report` reads them.
- The draft tick is started by the game's draft events (`CitadelOpenItemDraft`, `CitadelItemDraftEnterState`), never by a timer that waits for a draft; with the draft closed only the pip timer may run. Work over 25 ms goes in slices (`src/draft/core/slices.ts`).
- Shipped scripts make no network call and carry one version, the mod's.
- Texts for users: no `!`, em dashes, arrows or middle dots.
- Docs for users live in the wiki (`Mod-*` pages).
