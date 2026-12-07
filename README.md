# Deadlock Street Brawl mod (proof)

A test mod for the Street Brawl draft screen. Read `RESULT.md` for what it shows, how to install it and what to check.

- `npm run setup`: Source2Viewer-CLI into `tools/` (gitignored)
- `npm run extract`: the game's `panorama/` into `extracted/` (gitignored; nothing of Valve's is committed)
- `npm run build`: `build/pak06_dir.vpk` and `dist/sb-proof-<version>.zip`
- `npm run hooks`: rewrites the R12 section of `RESULT.md` from the extracted files
- `npm run hashes`, `npm run install:direct`, `npm run uninstall`: the direct install route, with hash logs in `logs/`
- `npm run check`: typecheck and unit tests

Mod sources are in `src/` (layout snippets, stylesheet, script). The game is found at the path in `scripts/lib.ts`.
