# Deadlock Street Brawl mod (SB helper)

Draft advice on the Street Brawl draft screen: a plate above each card, the re-roll call, a teal mark on the ability points to buy and the ability to imbue, from in-game reads alone. Read `RESULT.md` for what it shows, how to install it and what to do; `CONFIRMED.md` lists the reads it relies on.

- `npm run setup`: Source2Viewer-CLI into `tools/` (gitignored)
- `npm run extract`: the game's `panorama/` and `abilities.vdata` into `extracted/` (gitignored; nothing of Valve's is committed)
- `npm run build`: `build/pak06_dir.vpk`, `dist/sb-helper-<version>.zip` and `dist/gamebanana/`. Reads the app repo next to this one (`../deadlock-street-brawl-helper`, or `APP_DIR`) for the engine and its data
- `npm run log:watch`: follows the game's `console.log` while the game runs and keeps the mod's lines in `logs/sbh-live.log` across game restarts
- `npm run report`: after a match, copies the game's `console.log` to `logs/console-<date>-<time>.log` (ET), then writes `REPORT.md` and `report/screen-NN.png`; `npm run report -- <saved log>` reads a copy
- `npm run pictures`: two pictures per draft from the OBS recording into `report/pictures/`
- `npm run hooks`: rewrites the hooks section of `RESULT.md` from the extracted files
- `npm run hashes`, `npm run install:direct`, `npm run uninstall`: the direct install route, with hash logs in `logs/`
- `npm run check`: typecheck and unit tests (a mock of the game's HUD runs the built draft script)

Mod sources are in `src/` (`draft/` the draft script, `names/` the names script, `layout/` the snippets and stylesheet). The game is found at the path in `scripts/lib.ts`.
