# AGENTS.md: Street Brawl Helper mod

A Panorama mod for Deadlock's Street Brawl draft screen. `main` is the mod; the old Electron app is on `electron-app`.

## Stack (do not switch)

npm, Node 20+, TypeScript run through tsx, tests on `node:test` (`tsx --test`), esbuild for the bundle, oxlint, Prettier. No backend, no secrets.

## Commands

- `npm run check`: `tsc --noEmit`, `tsc --noEmit -p tsconfig.src.json` (`src/` with `noUnusedLocals` and `noUnusedParameters`), oxlint (`--deny-warnings`; `.oxlintrc.json` limits depth, parameters, function and file length with no per-file override), `prettier --check`, `npm run tells`, `npm run unused`, `npm run duplicates`, tests. CI runs it on every push to `main`. It needs no game install.
- `npm run tells`: counts comments in tracked `src/` and `scripts/` files and exits 1 above 0 (`scripts/check/comments.ts` finds them). `npm run unused` is knip (`knip.json`: unused exports, files and dependencies); `npm run duplicates` is jscpd (repeated blocks of 70 tokens or more outside tests).
- `npm run golden [-- --diff]`: replays every `logs/console-*.log` and writes or compares each draft's call, plate cells, hover lines, re-roll lines and `SBH draft` / `SBH pips` lines in `build/golden.json`. `--diff` exits 1 on any difference. Run it after any change under `src/draft/`.
- `npm run setup`, `npm run extract`, `npm run build`: need a Deadlock install (path in `scripts/paths.ts`). The build writes `build/pak06_dir.vpk`, `dist/sb-helper-<version>.zip` and `dist/gamebanana/`, and stops unless the vpk decompiles back to the sources. The vpk cap is 7,557,186 bytes.
- `npm run report [-- <saved log>]`, `npm run pictures`, `npm run log:watch`: after or during a match. The report replays drafts of the current rules and reads the calls of older builds from `data/old-log-calls.json` (frozen when the old rules were deleted); it writes `REPORT.md`, `report/screen-*.png` and `report/high-elo-drafts.md`.
- `npx tsx scripts/report/boxes-page.ts <saved log> [out dir] [heroes]`: draws every logged draft's boxes and heroes' ability orders and exits 1 when a box's `Best card now` is not the suggested card's total.
- `npm run yardstick`: the quick check, about 15 s from committed files only. Calls the 300 Test sets of `data/yardstick-sample.json` with the shipped call and compares each with its stored call; exits 1 on any change. `-- --update` rewrites the stored calls after an intended change.
- `npm run yardstick:full`: every frozen and fresh Test set (`build/train/`), the shipped call, match-cluster bootstrap SE, into `data/yardstick.json`. About 7 min in `SBH_WORKERS` processes (default the cores less one, at most 3; `scripts/train/workers.ts`).
- `npm run yardstick:sample`: redraws the 300-set sample from `build/train/` (seed 14).
- `npm run drafts:fetch`: the drafts of high-elo Street Brawl matches from replays (deadlock-api demo query, at most 200 an hour) into `build/train/drafts.jsonl.gz` and `drafts-fresh.jsonl.gz`; `SBH_WINDOW=new` fetches up to 1,500 demos of later matches into `drafts-new.jsonl.gz`. Caches and the restart state are in `build/train/drafts/` (a restart polls a query in flight, never sends it again). `SBH_DEADLINE=<ISO time>` stops new demo queries. Account ids stay in `build/`. Hero-stats and metadata calls share the API's 65,000 MB per IP per hour; `get` honours `next_request_in`.
- `npm run drafts:read`: rebuilds the drafts files (old, fresh and new windows) from the caches with no network, repairing option slots that hold a bonus or part id (`replays/repair.ts`) and marking the sets it cannot repair `bad`; it prints the counts. What a replay yields is read in `scripts/train/replays/read-match.ts`; change that, then rerun this, not the fetch.
- `npm run qualifying:meta`: every qualifying player-match of the drafts window into `build/train/qual-meta.jsonl.gz`, with no account id.
- `npm run rounds:fetch`: the Street Brawl rows of public matches after the Nov 30 patch from the deadlock-api data lake (parquet over https, read with `uv run --with duckdb`, one file at a time) into `build/train/rounds/`, then one line per match in `matches.jsonl.gz`; it prints the match count. `-- --no-pull` rebuilds the matches from the files already pulled. Account ids stay in `build/`.
- `npm run duel`: `data/duel-values.json` from the extracted vdata: per hero and item the log of gun DPS times effective health with the item over without. Needs `npm run extract`.
- `npm run named`: replays the user's named calls (`data/named-calls.json`) under seeds 1 to 10, prints pass or miss for each and the score, exits 1 on a miss.
- `npm run constants`: lists every numeric constant of the call's files with its source from `data/constant-sources.json` (data count, derivation, game rule, display only, computing limit) and exits 1 on one without.
- `npx tsx scripts/report/judged-drafts.ts <dir>`: the judged loop's capture: one text file per draft, the rejected page's ten at the top and 20 fresh ones in `fresh/`.
- `npm run loop:end`: writes `report/loop-end-0518.md` (named-call score, the loop's rounds, faults left) and, when every named call passes, `report/fresh-0518/index.html`.
- `npm run rounds:fit`: the round-win model (`scripts/train/rounds/fit.ts`). Fit is matches below the first Test match 149643942 with the replay-draft matches left out, Tune from there to Dec 10, Held-out after (`windowOf`, `rounds/read.ts`). It picks the player L2 and then the item L2 on Tune, tries the rank-8 hero against enemy item terms, bootstraps the card spreads (24 refits, 6 of them also at 240 iterations) and writes `data/win-table.json` as `{made, facts, table}` (at most 40,000 bytes, no player terms, with `reach`) and `data/win-se.json`. `-- --bootstrap-only` redoes the bootstrap and both files from the stored fit; refits already in `build/train/rounds/boot/` are not redone.
- `npm run win:report`: writes `report/win-model.md`: Held-out log-loss against a hero-only model, calibration, the slope of the win gap on predicted gain on the replay drafts, and each logged draft whose call differs from the last release's (`data/calls-before.json`). It reads Held-out; no number stops it.
- `npm run qualifying`: refits the pick model (`scripts/train/fit-tables.ts`) on the repaired Fit sets into `data/fit-table.json`, doubling the iteration cap until it converges, then computes the keep values per round from the pick gaps of the Fit sets with a re-roll left. The mod packs this table for the re-roll call. About 2 h.
- `npm run loop:score [-- --slices <dir> | --guard]`: agreement of the shipped call with what high-elo players kept, on the Fit replay sets in 5 folds (Y1) and on 1,000 fold-0 sets (re-roll agreement), paired with the nearest ancestor stored in `build/loop-score/`. Reported, not enforced: `--guard` prints its checks and exits 0.
- `npm run calls:proof`: writes `report/calls-proof.md`: the call before (`data/calls-before.json`, the last release's calls on the same sets and on the logged drafts) against the call now, on frozen, fresh and New Test, two slices, calibration, re-roll agreement on 1,000 sets, and the user's logged drafts. A check that is not met is printed as reported and not enforced; it exits 0. About 7 min.
- `npm run abilities`: writes `data/ability-orders.json`: per hero the order with the highest player-adjusted round-win rate among orders in 2,500 or more Fit matches of `build/train/rounds/matches.jsonl.gz`; a hero with none keeps the leading high-elo order of `build/train/qual-meta.jsonl.gz`.
- `npm run install:direct`, `npm run uninstall`: copy or remove the vpk in the game's addons folder. The user installs builds himself; agents do not start the game or install.

## How the call works

- `callFor` (`src/draft/core/call.ts`) makes the rule call (`ruleCall`, `rule.ts`) for the plates' names and reads, then gives each card a win value (`cardValue`, `card-value.ts`): `winScore` (`win-table.ts`) is the hero-item term plus the item's round term, plus the Enhanced term on an Enhanced card, plus the item's term against each enemy hero (rank 8), summed over the current and later rounds, each round weighted by the share of Fit matches at the current round that reach it (the table's `reach`). A card that uses up an owned part counts the main item less the part plus the bonus (the named bonus, or the average free item of the part's tier).
- The take is the highest win value. The runner-up is marked close when it is within the pair's own standard error (`win-se.ts`, `data/win-se.json`: bootstrap spreads per hero, item and round).
- The re-roll call is the pick model's (`data/fit-table.json`, fitted on what high-elo players kept): re-roll when the expected best pick utility over 600 dealt sets (`dealtSets`, dealt by `card-deal.ts`) less the best held utility (`pickGap`) is above the keep value of the round and set (`keepValue`; the table's `keep`, 0 on set 3, and 0 on sets 2 and 3 with two re-rolls left). A set whose best card has the sign `++` or `+++` (`GOOD_SIGNS`) is never re-rolled. No pick table: never re-roll.
- `data/win-table.json` and `data/win-se.json` come from `npm run rounds:fit`; `data/fit-table.json` with its keep values from `npm run qualifying`. No number in the call is set by hand: `npm run constants` lists each with its source.
- Each plate gets a sign (`winSign`: the win value per weighted round left against the table's `cuts`), a letter for the played hero (`winLetters`) and a hover box: `Win value`, `On this hero`, `Rounds left`, and for a card that uses a part the `Uses up` and `Bonus` rows (`plate-text.ts`). Values are logits of round-win chance, shown at 2 decimals. The re-roll box adds the pick gain and the keep value.
- With one card unread, or one the table lacks, the take is the better of the two read cards by win value; the unread plate keeps its `?` and no re-roll is called. With no win table, or fewer than two read cards, the rule call stands.
- The pick table packs its card, hero and pair terms at 2 decimals (`FIT_TERM_STEP`) to keep the vpk under its cap.

## Layout

- `src/draft/main.ts` runs the tick. `src/draft/core/` is pure and tested: `types.ts`, `hero-input.ts`, `scoring.ts`, `rule.ts`, `win-table.ts`, `fit-table.ts` (the pick model), `card-deal.ts`, `card-value.ts`, `win-se.ts`, `call.ts`, `plate-text.ts`, `bonus-value.ts`, `items.ts`, `slot-names.ts`, `imbue.ts`, `pip-plan.ts`, `sequence-model.ts`. `src/draft/panorama/` touches the game: `draft-screen.ts` follows the set and asks for the call, `plates.ts` draws it, `bonus-tooltip.ts` reads bonus names, `pip-read.ts` and `pip-marks.ts` read and mark the ability pills, `hud.ts` reads the HUD, `panels.ts` and `log.ts` hold the panel reads and the `SBH` log, `state.ts` the one shared state object, `bundled-data.ts` the packed data, `api.d.ts` the game's script API as the mod uses it. Nothing in `core/` imports from `panorama/`.
- `src/names/`, `src/imbue/`: the two plain scripts; `src/shared/panel_walk.js` is bundled into both. `src/layout/`: the snippets and stylesheet.
- `scripts/build/`: `main.ts` the build, `bundle-mod.ts` and `bundle-data.ts` the scripts and packed data, `compile.ts`, `patch.ts`, `resource.ts`, `zip.ts`, `kv3/`, `vdata-text.ts`, `deal-rules.ts`, `setup.ts`, `extract.ts`, `install.ts`, `uninstall.ts`.
- `scripts/report/`: `main.ts` the CLI; `log.ts` parses, `replay.ts` replays, `analyse.ts`, `choices.ts`, `marks.ts` and `high-elo.ts` work out, `markdown.ts` writes; `golden.ts`, `pictures.ts`, `boxes-page.ts` with `boxes-html.ts`, `judged-drafts.ts`, `loop-end.ts`, `log-watch.ts`.
- `scripts/check/`: `tells.ts` with `comments.ts`, `constants.ts`. `scripts/paths.ts`: folders and the version.
- `scripts/train/`: `sets.ts` reads the Test and Fit sets every train script shares; `replays/` reads, repairs and fetches replays; `fit.ts`, `fit-pairs.ts` and `lbfgs.ts` the logit, `fit-sets.ts` the fit's inputs, `fit-tables.ts` the pick model's refit and keep values; `named.ts` the named calls; `rounds/` the round-win model: `lake.py` and `fetch.ts` pull, `build.ts` makes rounds, `read.ts` and `data.ts` load them, `model.ts` the loss, `fit.ts` the fit, `stats.ts`, `report.ts` the report, `orders.ts` the ability orders by round wins; `duel-values.ts` the damage model; `loop-score.ts` with `loop-stats.ts` the agreement loop's number; `yardstick.ts`, `yardstick-full.ts`, `yardstick-sample.ts`; `calls-proof.ts` with `proof-stats.ts` and `proof-text.ts`; `workers.ts`; `ability-orders.ts`; `qualifying-players.ts`.
- Tests sit in `__tests__` beside the code and run the shipped call; no test replays an older build.
- `vendor/app/`: copies of the app's engine and data from the `electron-app` branch. `@app/*` and `APP` point there. Refresh by copying the same files again; never edit them here.
- `media/`, `docs/`: the pictures of the upload folder and the README GIF.
- `extracted/`, `tools/`, `build/`, `dist/`, `report/`, `logs/`, `plans/` are gitignored. Nothing of Valve's is committed.

## Code policy

- No comments in code: `npm run check` fails on any comment under `src/` or `scripts/`. What code cannot show (a reason, game or API behaviour, a crash, where a number comes from) goes in the Code-Notes page for its folder at `/home/jaxon/files/dsbh-wiki`, in the same change: `Code-Notes-src.md` (`src/`), `Code-Notes-scripts.md` (`scripts/`), `Code-Notes-scripts-train.md` (`scripts/train/`, Python included), `Code-Notes-tests.md` (both `__tests__` folders). Read the page for a folder before changing its code.
- No version history, rule numbers or plan tags in identifiers or notes; that history is in git and the wiki.
- No helper used once that only renames a call; no export nobody imports (knip); no repeated block (jscpd); no probe or debug code in a release.
- Validate at the boundaries (logs, game panels, API answers, files); trust typed values inside.
- One copy of each piece of logic: shared code goes in the module that owns the idea.
- Files stay under 500 lines (`src/` under 400).

## Rules

- Releases are tagged `mod-v<version>`, never `v` (that prefix triggers the app's release workflow on `electron-app`).
- Never listen to `CitadelPurchaseModItem` or `CitadelShopModIconClickedInPurchasePanel`, and never call `SetFocus`: all crashed the game. The build refuses them.
- Every `SBH` log line stays until the full release; `npm run report` reads them.
- Shipped scripts make no network call and carry one version, the mod's.
- Texts for users: no `!`, em dashes, arrows or middle dots.
- Docs for users live in the wiki (`Mod-*` pages).
