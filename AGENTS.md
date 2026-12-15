# AGENTS.md: Street Brawl Helper mod

A Panorama mod for Deadlock's Street Brawl draft screen. `main` is the mod; the old Electron app is on `electron-app`.

## Stack (do not switch)

npm, Node 20+, TypeScript run through tsx, tests on `node:test` (`tsx --test`), esbuild for the bundle, oxlint, Prettier. No backend, no secrets.

## Commands

- `npm run check`: `tsc --noEmit`, `tsc --noEmit -p tsconfig.src.json` (`src/` with `noUnusedLocals` and `noUnusedParameters`), oxlint (`--deny-warnings`, rules in `.oxlintrc.json`; its per-file overrides are a ratchet for `src/draft/main.ts` and friends and only ever shrink), `prettier --check`, `npm run tells`, tests. CI runs it on every push to `main`. It needs no game install.
- `npm run tells [-- --list]`: counts the signs of unreviewed code (comments in tracked `src/` and `scripts/` files, version strings, probe scaffolding, unused exports, unreachable scripts, duplicate blocks, numbered names, test weight, emoji) and exits 1 above 0. `npm run check` runs it. `scripts/comments.ts` finds the comments (the TypeScript parser's ranges, `/* */` in css, `#` outside strings in Python).
- `npm run golden [-- --diff] [-- --logs <n>]`: replays every `logs/console-*.log` and writes or compares each draft's call, plate cells, hover lines, re-roll lines and `SBH draft` / `SBH pips` lines. `--diff` exits 1 on any difference from `build/golden-0514.json` (recorded from 0.5.14's code, 21 logs). Run it after any change under `src/draft/`.
- `npm run setup`, `npm run extract`, `npm run build`: need a Deadlock install (path in `scripts/lib.ts`). The build writes `build/pak06_dir.vpk`, `dist/sb-helper-<version>.zip` and `dist/gamebanana/` (the zip, the three pictures of `media/` and the GIF), and stops unless the vpk decompiles back to the sources. The vpk cap is 7,557,186 bytes; 0.5.14 is 7,542,120.
- `npm run report [-- <saved log>]`, `npm run pictures`, `npm run log:watch`: after or during a match. The report replays each log under the scoring rules of the build that wrote it (`appEngine` in `scripts/report-engine.ts`) and writes `REPORT.md`, `report/screen-*.png` and `report/high-elo-drafts.md` (check with `~/.claude/local-tools/md2screens.py --check`).
- `npm run yardstick`: the quick check, about 15 s from committed files only. Calls the 300 Test sets of `data/yardstick-sample.json` with the shipped call and compares each with its stored call (take, tie, re-roll, plate scores in cents); prints sets, heroes, Y1 and either-card rate with binomial SE, the changed calls (first 5) and seconds; exits 1 on any change. `-- --update` rewrites the stored calls after an intended change.
- `npm run yardstick:full`: for major releases. Every frozen and fresh Test set (`build/train/`), the shipped call, match-cluster bootstrap SE, into `data/yardstick.json` (0.5.14: frozen Y1 70.34, fresh 71.43). About 7 min in `SBH_WORKERS` processes (default the cores less one, at most 3).
- `npm run yardstick:sample`: redraws the 300-set sample from `build/train/` (seed 14, in proportion across heroes and rounds).
- `npm run drafts:fetch`: the drafts of high-elo Street Brawl matches from replays (deadlock-api demo query, at most 200 an hour) into `build/train/drafts.jsonl.gz` and `drafts-fresh.jsonl.gz`; caches and the restart state in `build/train/drafts/` (a restart polls a query in flight, never sends it again). `SBH_DEADLINE=<ISO time>` stops new demo queries, `SBH_FRESH_PARTIAL=1` ranks the fresh window on cached hero stats, `SBH_FRESH_FIRST=<n>` queries the first n fresh demos first. Account ids stay in `build/`. Needs Node 22.15+ for zstd (else the `zstd` CLI). Hero-stats and metadata calls share the API's 65,000 MB per IP per hour; `get` honours `next_request_in`.
- `npm run drafts:read`: rebuilds the two drafts files from the caches with no network (`SBH_DRAFTS=<n>` reads the first n). What a replay yields (pawns, game time, kept card, round, choice, owned items, re-rolls) is read in `readMatch` (`scripts/train/drafts.ts`); change that, then rerun this, not the fetch.
- `npm run qualifying:meta`: every qualifying player-match of the drafts window into `build/train/qual-meta.jsonl.gz`, with no account id (fetches only the missing badges, then reads offline).
- `npm run qualifying`: the fits on the Fit sets (old-window matches below the first Test match 149643942) into `build/train/fit-0510.json`; the paired logit is `scripts/train/fit-pairs.ts`, the trees `scripts/train/trees.py` (`uv run --offline --with lightgbm`). About 45 min. `data/fit-059.json` and `data/fit-0510.json` are the shipped tables and are not rewritten by it.
- `npm run abilities`: reads `build/train/qual-meta.jsonl.gz` and writes `data/ability-orders.json` (per hero the most common 12-point order as five round sets; heroes under 30 matches stay on the model's marking). `slim.ts` packs it; `orderPlan` in `pips.ts` walks it.
- `LOOP_OUT=<dir> npx tsx scripts/judge-capture.ts`: the code judge's input; each `src/draft/*.ts` into its own folder under `<dir>`, lines numbered, at most 60,000 characters a file (the judge drops the rest).
- `npm run install:direct`, `npm run uninstall`: copy or remove the vpk in the game's addons folder. The user installs builds himself; agents do not start the game or install.

## How the call works

- `callFor` (`src/draft/call.ts`) makes the rule call (`rule.ts`), then `callOn` reorders the cards by fitted utility when the data carries a fitted table (`fitted.ts`; `pairedCardsOf` reads the enemy-hero and owned-item pair terms), keeping the rule's rows and re-roll call.
- Each plate gets a sign (`signOf`, `display.ts`), a letter for the played hero (`heroTiersOf`, `tiers.ts`; `plate.general` keeps the all-hero letter) and a three-line hover box (`bucketRows`: Base item value, Context, Extra).
- The re-roll plate's box (`rerollOnModel`, `call.ts`) compares the suggested card's score with the mean best score over 600 re-rolled sets dealt by `redraws` (`draw.ts`).
- Older scoring rules (5 to 13) live in the dev module `scripts/old-rules.ts` so the report can replay old logs; the mod ships rules 14 only.
- `npx tsx scripts/boxes-page.ts <saved log> [out dir] [heroes]` draws every logged draft's boxes and heroes' ability orders into `report/boxes-0514/` and exits 1 when a box's `Best card now` is not the suggested card's total.

## Layout

- `src/draft/`: `main.ts` runs the tick; `step.ts` follows the set and makes the call, `plates.ts` draws it, `bonus-ask.ts` reads bonus names from the tooltip, `pip-find.ts` and `pip-marks.ts` read and mark the ability pills, `hud.ts` reads the game's HUD, `panel.ts` holds the panel helpers, `state.ts` the one state object, `shipped.ts` the packed data, `panorama.d.ts` the game's script API as the mod uses it. The pure, tested modules are `rule.ts`, `call.ts`, `scoring.ts`, `fitted.ts`, `tiers.ts`, `display.ts`, `bonus.ts`, `reroll.ts`, `draw.ts`, `items.ts`, `pips.ts`, `slots.ts`, `imbue.ts`, `model.ts`, `data.ts`, `types.ts`. `src/names/`, `src/imbue/` the other two scripts; `src/layout/` the snippets and stylesheet.
- `scripts/`: the build (`build.ts`, `compile.ts`, `draft-build.ts`, `slim.ts` packs the data, `patch.ts`, `resource.ts`, `zip.ts`; `kv3.ts` with `kv3-read.ts`, `kv3-write.ts`, `kv3-lz4.ts`, `kv3text.ts`), the report (`report.ts` the CLI; `report-log.ts` parses, `report-engine.ts` replays, `report-analyse.ts`, `report-choices.ts`, `report-marks.ts` and `report-drafts.ts` work out, `report-md.ts` writes), `golden.ts`, `tells.ts` with `comments.ts`.
- `scripts/train/`: `sets.ts` reads the Test and Fit sets every train script shares; `drafts.ts` and `drafts-sets.ts` read replays, `drafts-fetch.ts` and `drafts-read.ts` drive them; `fit.ts` and `fit-pairs.ts` the logits (one loss, `logitLoss`); `yardstick-quick.ts`, `yardstick.ts`, `yardstick-sample.ts`.
- `vendor/app/`: copies of the app's engine and data from the `electron-app` branch. `@app/*` and `APP` point there. Refresh by copying the same files again; never edit them here.
- `media/`, `docs/`: the pictures of the upload folder and the README GIF.
- `extracted/`, `tools/`, `build/`, `dist/`, `report/`, `logs/`, `plans/` are gitignored. Nothing of Valve's is committed.

## Code policy

- No comments in code: `npm run check` fails on any comment under `src/` or `scripts/`. What code cannot show (a reason, game or API behaviour, a crash, where a number comes from) goes in the Code-Notes page for its folder at `/home/jaxon/files/dsbh-wiki`, in the same change: `Code-Notes-src.md` (`src/`), `Code-Notes-scripts.md` (`scripts/`), `Code-Notes-scripts-train.md` (`scripts/train/`, Python included), `Code-Notes-tests.md` (both `__tests__` folders). Read the page for a folder before changing its code.
- No version history, rule numbers or plan tags in identifiers or notes; that history is in git and the wiki.
- No helper used once that only renames a call; no export nobody imports; no probe or debug code in a release.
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
