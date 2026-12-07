# Deadlock Street Brawl mod (probe 2)

A probe mod for the Street Brawl draft screen: one match that settles every read and limit the advice mod depends on. Read `RESULT.md` for what it tests, how to install it and what to do.

- `npm run setup`: Source2Viewer-CLI into `tools/` (gitignored)
- `npm run extract`: the game's `panorama/` into `extracted/` (gitignored; nothing of Valve's is committed)
- `npm run build`: `build/pak06_dir.vpk` and `dist/sb-probe-<version>.zip`. Reads the app repo next to this one (`../deadlock-street-brawl-helper`, or `APP_DIR`) for the engine and its data
- `npm run log:watch`: follows the game's `console.log` while the game runs and keeps every probe line in `logs/sbp2-live.log` and every line in `logs/sbp2-live-raw.log`, across game restarts and crashes
- `npm run report`: after a match, copies the game's `console.log` to `logs/console-<date>-<time>.log` (ET), then writes `PROBE2.md`; `npm run report -- <saved log>` reads a copy
- `npm run hooks`: rewrites the hooks section of `RESULT.md` from the extracted files
- `npm run hashes`, `npm run install:direct`, `npm run uninstall`: the direct install route, with hash logs in `logs/`
- `npm run check`: typecheck and unit tests (a mock of the game's HUD runs the probe script)

Mod sources are in `src/` (layout snippets, stylesheet, scripts, engine entry). The test list is `scripts/probe-tests.ts`. The game is found at the path in `scripts/lib.ts`.
