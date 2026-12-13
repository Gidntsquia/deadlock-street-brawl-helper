# Deadlock Street Brawl Helper 🃏

<p align="center">
  <img alt="One Street Brawl draft: the three cards land, a plate fades in above each one, and the card to take glows in its category colour." src="docs/mod-draft.gif">
</p>

A mod for [Deadlock](https://store.steampowered.com/app/1422450/Deadlock/)'s Street Brawl mode. On the draft screen it grades the three item cards, marks the one to take, and says when the set is worth a re-roll. The picks follow a model fitted on the cards high-elo players kept in replays, with match data from [deadlock-api.com](https://deadlock-api.com), for all 44 heroes. This page describes version 0.5.14, a pre-release.

The older Electron app, which read the draft from the screen and drew an overlay, lives on the [`electron-app`](https://github.com/Gidntsquia/deadlock-street-brawl-helper/tree/electron-app) branch.

## Quickstart 🚀

Requires Windows and the English game client. Get `sb-helper-<version>.zip` from the [releases page](https://github.com/Gidntsquia/deadlock-street-brawl-helper/releases).

1. Close Deadlock.
2. Unzip `pak06_dir.vpk` into `game/citadel/addons` in your Deadlock folder, or add the zip in [Deadlock Mod Manager](https://deadlockmods.app/) with Add Local Mod.
3. Start Deadlock. The queue screen shows `SB helper <version> loaded` in the top left corner.
4. Play a Street Brawl match. The plates show on the first draft.

IMPORTANT: if another mod already uses `pak06_dir.vpk`, rename this one to the next free number, like `pak07_dir.vpk`.

To work on it (needs [Node.js](https://nodejs.org) 20 or newer and your own Deadlock install):

```
npm install
npm run setup      # Downloads Source2Viewer-CLI into tools/
npm run extract    # Copies the game's own layouts into extracted/
npm run build      # Makes build/pak06_dir.vpk and dist/sb-helper-<version>.zip
npm run report     # After a match: replays every logged draft and writes REPORT.md
npm run check      # Typecheck, lint, formatting and tests
```

## Features 🔬

- Draws a plate above each card with a tier letter for the item on your hero (`S`, `A`, `B`, `C` or `D`) and a sign for the card's score in this draft (`−`, `~`, `+`, `++` or `+++`). The card to take gets a ring and a filled plate in its category's colour, and the others dim.
- Shows how a card's score adds up when you hover its plate, in three rows that sum to the score: `Base item value` (the item on your hero), `Context` (your build, your items and the enemy team) and `Extra` (an enhanced copy or a bonus item).
- Marks two cards when the second is within 0.10 of the first, and each hover box names the other card as a close call.
- Shows a gold `RE-ROLL THIS SET` plate and a gold frame on the re-roll button when a re-roll is the better call, while the game says one is left. The re-roll is worked out on the game's own draw, read from the game's files.
- Explains the re-roll when you hover that plate, on the same scale as the cards (new in 0.5.14): `Best card now` is the score of the card to take, `Expected best after a re-roll` is the average best card over 600 dealt re-rolls, and `Gain` is the second less the first, with its sign. Two more lines give what keeping the re-roll for later sets is worth and the chance of a better card.
- Marks every ability point you can buy this round, in the order high-elo players on your hero most often buy them, and keeps the marks up until you buy them.
- Names the ability to put an imbue item on, and fills that option in the ability picker.
- Counts a card's bonus item, and the owned item the card uses up, in the score.
- Stays nearly idle outside the draft screen: one check 4 times a second.
- Writes a line per draft to the game's `console.log`, which `npm run report` replays after a match.

## What it reads 👀

The mod is a set of scripts inside the game's own UI. From the game's HUD it reads your hero, the enemy heroes, the three card names, the round, the re-roll count, your owned items and your ability points. It reads no memory and no game files while you play, and it never clicks or picks for you.

It makes no network call and sends nothing. The game's script engine has no web request for a mod to use, and all the data the mod needs is packed inside the one vpk file.

## How it was built 🛠️

[Claude Code](https://claude.com/claude-code) wrote the code. I designed the mod, tested it in my own matches and decided what it does. Every change is in the [commit history](https://github.com/Gidntsquia/deadlock-street-brawl-helper/commits/main), and the script the game runs is built from `src/` by `npm run build`, which stops unless the packed file decompiles back to those sources.

## Fair play ⚖️

The mod gives you no better cards than the game deals. It helps you choose among the three you were offered the way a skilled player already does from experience, and anyone can learn the same choices by playing. Street Brawl is a for-fun mode, and the mod is most useful when you try a hero you've never played and don't know its items or ability order yet.

## Documentation 📚

More details in the
[wiki](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki):

- [Mod Install](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Install): the zip, both ways to install it, how to check it loaded
- [Mod How It Works](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-How-It-Works): what is in the vpk, one draft step by step, the scoring
- [Mod What A Script Can Read](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-What-A-Script-Can-Read): the HUD reads that work and the ones that don't
- [Mod Confirmed In Game](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Confirmed-In-Game): what has been seen in a real match
- [Street Brawl Advisor](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Street-Brawl-Advisor): the mode's rules and the rule-based card scoring

## License 📄

[MIT](LICENSE). Match data comes from [deadlock-api.com](https://deadlock-api.com);
Deadlock is Valve's.
