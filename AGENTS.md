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
- `npm run drafts:read`: rebuilds the drafts files from the caches with no network. What a replay yields is read in `scripts/train/replays/read-match.ts`; change that, then rerun this, not the fetch.
- `npm run qualifying:meta`: every qualifying player-match of the drafts window into `build/train/qual-meta.jsonl.gz`, with no account id.
- `npm run qualifying`: the refit (`scripts/train/fit-tables.ts`). Fit is the old window from the patch on and below the first Test match 149643942; matches after Dec 10 are New Test and never fitted on (`windowsOf`, `sets.ts`). It fits the recipe (`fitRecipe`: `L2`, `PAIR_SCALE`), works out the tie margin on the newest fifth of Fit, and writes `data/fit-table.json` as `{made, facts, table}`; the refit ships unless its fresh-Test Y1 is below the earlier table's by more than 2 paired SE. About 9 min.
- `npm run loop:score [-- --slices <dir> | --guard]`: the number of the agreement loop. Scores HEAD on 5 folds of Fit (Y1) and 1,000 fold-0 sets (re-roll agreement), paired with the nearest ancestor stored in `build/loop-score/`; the last line is the score. About 1 min, 3 min when `src/draft/core`, `vendor/app` or `scripts/train/fit-sets.ts` changed. `--guard` exits 1 when a score script or the drafts file changed since the start commit, the re-roll rate left 0.5 to 2 times the players', or the table grew over 40,000 bytes. A change to the fit is judged here, not on golden or the yardstick.
- `npm run calls:proof`: writes `report/calls-proof.md`: the call before (`data/calls-before.json`, the last release's calls on the same sets and on the logged drafts) against the call now, on frozen, fresh and New Test, two slices, calibration, re-roll agreement on 1,000 sets, and the user's logged drafts. Exits 1 when a check of the proof fails. About 7 min.
- `npm run abilities`: reads `build/train/qual-meta.jsonl.gz` and writes `data/ability-orders.json`.
- `npm run install:direct`, `npm run uninstall`: copy or remove the vpk in the game's addons folder. The user installs builds himself; agents do not start the game or install.

## How the call works

- `callFor` (`src/draft/core/call.ts`) makes the rule call (`ruleCall`, `rule.ts`), turns its plates into fitted scores (`fit-table.ts`) and makes the final call in `fittedCall`: the best fitted score is the take, a second card within `TIE_MARGIN` of it is a tie, and with a re-roll left the call is re-roll when the expected best of 600 dealt sets (`redealt`, dealt by `card-deal.ts`) is above the best card now by more than `rerollMargin` (0.25 with one re-roll left, 0.05 with two).
- `TIE_MARGIN` must equal `facts.tie` of `data/fit-table.json`; `npm run calls:proof` fails when it does not.
- Each plate gets a sign, a letter for the played hero (`hero-grades.ts`) and a three-line hover box (Base item value, Context, Extra); the texts are in `plate-text.ts`.
- With no fitted table or an unread card the rule call stands.

## Layout

- `src/draft/main.ts` runs the tick. `src/draft/core/` is pure and tested: `types.ts`, `hero-input.ts`, `scoring.ts`, `rule.ts`, `fit-table.ts`, `card-deal.ts`, `call.ts`, `plate-text.ts`, `hero-grades.ts`, `bonus-value.ts`, `items.ts`, `slot-names.ts`, `imbue.ts`, `pip-plan.ts`, `sequence-model.ts`. `src/draft/panorama/` touches the game: `draft-screen.ts` follows the set and asks for the call, `plates.ts` draws it, `bonus-tooltip.ts` reads bonus names, `pip-read.ts` and `pip-marks.ts` read and mark the ability pills, `hud.ts` reads the HUD, `panels.ts` and `log.ts` hold the panel reads and the `SBH` log, `state.ts` the one shared state object, `bundled-data.ts` the packed data, `api.d.ts` the game's script API as the mod uses it. Nothing in `core/` imports from `panorama/`.
- `src/names/`, `src/imbue/`: the two plain scripts; `src/shared/panel_walk.js` is bundled into both. `src/layout/`: the snippets and stylesheet.
- `scripts/build/`: `main.ts` the build, `bundle-mod.ts` and `bundle-data.ts` the scripts and packed data, `compile.ts`, `patch.ts`, `resource.ts`, `zip.ts`, `kv3/`, `vdata-text.ts`, `deal-rules.ts`, `setup.ts`, `extract.ts`, `install.ts`, `uninstall.ts`.
- `scripts/report/`: `main.ts` the CLI; `log.ts` parses, `replay.ts` replays, `analyse.ts`, `choices.ts`, `marks.ts` and `high-elo.ts` work out, `markdown.ts` writes; `golden.ts`, `pictures.ts`, `boxes-page.ts`, `log-watch.ts`.
- `scripts/check/`: `tells.ts` with `comments.ts`. `scripts/paths.ts`: folders and the version.
- `scripts/train/`: `sets.ts` reads the Test and Fit sets every train script shares; `replays/` reads and fetches replays; `fit.ts`, `fit-pairs.ts` and `lbfgs.ts` the logit, `fit-sets.ts` the fit's inputs, `fit-tables.ts` the refit; `loop-score.ts` with `loop-stats.ts` the agreement loop's number; `yardstick.ts`, `yardstick-full.ts`, `yardstick-sample.ts`; `calls-proof.ts` with `proof-stats.ts` and `proof-text.ts`; `workers.ts`; `ability-orders.ts`; `qualifying-players.ts`.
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
