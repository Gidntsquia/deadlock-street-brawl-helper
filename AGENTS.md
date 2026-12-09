# AGENTS.md: Street Brawl Helper mod

A Panorama mod for Deadlock's Street Brawl draft screen. `main` is the mod; the old Electron app is on `electron-app`.

## Stack (do not switch)

npm, Node 20+, TypeScript run through tsx, tests on `node:test` (`tsx --test`), esbuild for the bundle, oxlint, Prettier. No backend, no secrets.

## Commands

- `npm run check`: `tsc --noEmit`, oxlint, `prettier --check`, tests. CI runs it on every push to `main`. It needs no game install.
- `npm run setup`, `npm run extract`, `npm run build`: need a Deadlock install (path in `scripts/lib.ts`). The build writes `build/pak06_dir.vpk`, `dist/sb-helper-<version>.zip` and `dist/gamebanana/`, and stops unless the vpk decompiles back to the sources.
- `npm run report [-- <saved log>]`, `npm run pictures`, `npm run log:watch`: after or during a match.
- `npm run heldout`: reads `build/train/picks.jsonl.gz` (from `npm run train:fetch`) and writes `data/heldout.json` (0.5.8's old M-numbers; the report no longer prints them). `npm run report` also replays every `logs/console-*.log` under the last build's scoring rules and this one's (`withRules` in `core.ts`).
- `npm run drafts:fetch`: the drafts of 500 high-elo Street Brawl matches from replays (deadlock-api demo query, at most 200 an hour, about 3 h) into `build/train/drafts.jsonl.gz`; caches and the restart state in `build/train/drafts/` (a restart polls a query in flight, never sends it again). Account ids stay in `build/`. Needs Node 22.15+ for zstd (else the `zstd` CLI). Hero-stats and metadata calls share the API's budget of 65,000 MB read per IP per hour (624k accounts of hero stats take about 70,000 MB), so a fresh fetch waits out the budget once; `get` honours `next_request_in`.
- `npm run yardstick`: Y1 and Y2 on those drafts into `data/yardstick.json`, which the report prints under `High-elo drafts`.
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
