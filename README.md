# Deadlock Street Brawl Helper 🃏

<p align="center">
  <img alt="One Street Brawl draft: the three cards land, a plate fades in above each one, and the card to take glows in its category colour." src="docs/mod-draft.gif">
</p>

A mod for [Deadlock](https://store.steampowered.com/app/1422450/Deadlock/)'s Street Brawl mode. When you're picking items, it rates the three cards, shows which one to take and tells you when to re-roll. Each card gets a win value, which is how much it raises your chance to win rounds, fitted to round results of public matches. When cards are close, the mod takes the one high-elo players keep most often. The data is from [deadlock-api.com](https://deadlock-api.com) and covers all 44 heroes. I had [Claude Code](https://claude.com/claude-code) write the code.

I also made an older [desktop app](https://github.com/Gidntsquia/deadlock-street-brawl-helper/tree/electron-app) that does this with an overlay.

## Quickstart 🚀

You need Windows and the game set to English. Download `sb-helper-<version>.zip` from the newest `mod-v` entry on the [releases page](https://github.com/Gidntsquia/deadlock-street-brawl-helper/releases). New versions start as pre-releases, so the newest one can sit above the one marked Latest.

1. Close Deadlock.
2. Unzip `pak06_dir.vpk` into the `game/citadel/addons` folder in your Deadlock folder. You can also add the zip in [Deadlock Mod Manager](https://deadlockmods.app/) with Add Local Mod.
3. Start Deadlock. You should see `SB helper <version> loaded` in the top left while in the menu.
4. Play a Street Brawl match. The ratings show up on your first item pick.

IMPORTANT: If another mod is already using `pak06_dir.vpk`, rename this one to the next free number, like `pak07_dir.vpk`.

Each release also has `sb-helper-<version>-plain.zip`. It's the same mod with readable scripts, for when the smaller one doesn't load.

If you want to work on the code, you'll need [Node.js](https://nodejs.org) 20 or newer and Deadlock installed.

```
git clone https://github.com/Gidntsquia/deadlock-street-brawl-helper.git
cd deadlock-street-brawl-helper
npm install
npm run setup      # Downloads Source2Viewer-CLI
npm run extract    # Copies some layout files out of your game
npm run build      # Makes both vpks and both zips
npm run report     # After a match, writes up each draft in REPORT.md
npm run check      # Runs the tests and lint
```

## Features 🔬

- Each card gets a letter from S to D for how good the item is on your hero, and a sign from − to +++ for how good it is in this draft.
- The card to take glows in its category colour and the others dim.
- Hovering a card's rating breaks its win value into rows: `Win value`, `On this hero` and `Rounds left`. A card built from an item you own adds `Uses up` and `Bonus`.
- The hover box also shows `Pick value`, which is how often high-elo players keep that card, or `Behind on win value` on a card that's out.
- When the second card is kept nearly as often as the first, it gets a close mark.
- A gold `RE-ROLL THIS SET` label shows up when a fresh set is worth more than strong players' own choices say a re-roll is worth saving. A set whose best card is `++` or `+++` is never re-rolled.
- Hovering that label shows your best card now, the expected best after a re-roll, `Better card: n%` and the pick gain next to the number it has to beat.
- Your ability points for the round are marked in the order that wins the most rounds on your hero.
- For imbue items, it suggests which ability to put it on.
- A bonus item's name is read as soon as its card lands, wherever your cursor is.

## Documentation 📚

More details in the
[wiki](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki):

- [Mod Install](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Install) — how to install it
- [Mod How It Works](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-How-It-Works) — how the picks and scores work
- [Mod About](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-About) — what it reads and whether it's fair
- [Mod What A Script Can Read](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-What-A-Script-Can-Read) — what a mod can see
- [Mod Confirmed In Game](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Confirmed-In-Game) — what's been tested in matches
- [ARCHITECTURE.md](ARCHITECTURE.md) — the call and the layout
- Code notes for [src](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Code-Notes-src), [scripts](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Code-Notes-scripts), [scripts/train](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Code-Notes-scripts-train) and [tests](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Code-Notes-tests) — why the code is that way

## License 📄

[MIT](LICENSE). Match data is from [deadlock-api.com](https://deadlock-api.com). Deadlock belongs to Valve.
