# Deadlock Street Brawl Helper 🃏

<p align="center">
  <img alt="One real Street Brawl draft: the cards land and a score plate fades in above each one, and the card to take glows in its category colour. The 0.5.0 plates are drawn over a recording of a 0.4.0 match" src="docs/mod-draft.gif">
</p>

A mod for [Deadlock](https://store.steampowered.com/app/1422450/Deadlock/)'s Street Brawl mode. It grades the three item cards of every draft on the draft screen itself, marks the one to take, and says when the set is worth a re-roll. Scores are built from Street Brawl matches since the 2026-11-26 patch from [deadlock-api.com](https://deadlock-api.com), for all 44 heroes. I built it with [Claude Code](https://claude.com/claude-code).

This is a pre-release. The older Electron app, which read the draft from the screen and drew an overlay, lives on the [`electron-app`](https://github.com/Gidntsquia/deadlock-street-brawl-helper/tree/electron-app) branch.

## Quickstart 🚀

Requires Windows and the English game client. Get `sb-helper-<version>.zip` from the [latest pre-release](https://github.com/Gidntsquia/deadlock-street-brawl-helper/releases).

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
npm run report     # After a match: compares every logged draft with the app's engine
npm run check      # Typecheck, lint, formatting and tests
```

## Features 🔬

- Draws a plate above each card with a tier letter for how good the item is on your hero (`S`, `A`, `B`, `C` or `D`: the top 10% of your hero's items get S, the next 20% A, the next 40% B, the next 20% C and the last 10% D; `-` for an item the high-elo data does not hold) and a sign for the card's model score in this draft (`−`, `~`, `+`, `++` or `+++`, low to high; `?` with no score), fading in as that card lands, in the game's own fonts and colours. The card to take gets a ring and a filled plate in its category's colour (orange, green or purple), and the others dim.
- Weighs an item's pick rate at a fifth of what the app does, and less again when neither wins nor your hero's kit back it, so a popular item does not beat a better one on popularity alone.
- Takes off popularity that neither a better win rate nor the hero's kit backs, so Ricochet no longer rates high on Infernus just for being picked a lot.
- Adds a Build fit score: a small model, trained on the order winners picked their items in, rates how well each card follows your picks so far.
- Shows a large gold RE-ROLL THIS SET plate and a pulsing gold frame on the re-roll button when a re-roll is the better call, with all three cards dimmed. It only does that while the game says a re-roll is left.
- Works the re-roll out on the game's own draw, read from the game's files: each slot keeps its rarity and enhanced state, the three cards it replaces and your items are never dealt, and enemy heroes change the odds the way the game says. It calls a re-roll when over half of re-rolls bring a better card and the gain beats keeping the re-roll for the round's later sets. Every hover box shows `Better card on a re-roll: n%`.
- Reads your hero, the enemy heroes, the card names, the round and your owned items from the game's own HUD.
- Marks two cards when the second is within 0.10 of the first and no re-roll is called: both get the ring and the filled plate, and each hover box says `Close call with` the other card.
- Weighs a card's win rate on your hero against your hero's average item, on both sides: 0.3 on the plate per point of win rate over or under that average, shown as `Wins above <hero> average` or `Wins below <hero> average`. Rates from few matches are pulled toward the average first. Three ways of scoring were tried on matches the scores were not built from, and this one was kept. Builds are now measured against the drafts high-elo players made in replays (wiki: Mod How It Works).
- Shows how the model score adds up when you hover a plate: the card's win rate on your hero against your hero's average item and the matches it rests on, the share of high-elo players expected to keep the card, the model score, and rows that sum to it to the cent. The first row is `<Hero> tier <letter>` with the number behind the letter, which is the same for that item on that hero in every draft. The rows after it hold only what this draft adds (`Enhanced`, `Vs enemy team`, `With your items`, `Build fit`, `Round and cost`, `Other`), so when the card to take has a lower letter than the card beside it, the rows show what made up the gap. An enhanced card's plate reads `Enhanced` and keeps its plain item's letter, and its weight is in the `Enhanced` row.
- Adds an `Enhanced +n` cell to an enhanced card's plate.
- Scores an enhanced card above the card beside it when the enhanced copy wins more matches on your hero, even a card one tier up. A copy with few matches counts for little.
- Names the ability to put an imbue item on, and fills that option in the ability picker.
- Marks every ability point the game has handed you by this round (6, 6, 5, 5, 10 per round), in the order winners on your hero buy them, and keeps the marks up after the draft closes until you buy them.
- Counts a card's bonus item, and the owned item the card uses up, in the score. The game gives a script only the bonus picture, so the mod reads the item's name from the game's own tooltip: it asks the game for that picture's tooltip, keeps it unseen, and scores the card with that exact item. Your mouse is not used. Until the name is read the score uses the average of the items it can be.
- Stays nearly idle outside the draft screen: one check 4 times a second, plus a look at the 12 ability pills while points are still to buy.
- Writes a line per draft to the game's `console.log`, which `npm run report` checks against the app's engine after a match.

## Documentation 📚

More details in the
[wiki](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki):

- [Mod Install](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Install): the zip, both ways to install it, how to check it loaded
- [Mod How It Works](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-How-It-Works): what is in the vpk, one draft step by step, the build
- [Mod What A Script Can Read](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-What-A-Script-Can-Read): the HUD reads that work and the ones that don't
- [Mod Confirmed In Game](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Confirmed-In-Game): what has been seen in a real match
- [Street Brawl Advisor](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Street-Brawl-Advisor): the mode's rules, card scoring, re-roll maths
- [Tier List](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Tier-List): how the app's all-hero S/A/B/C grades are worked out (the mod's plate letter is per hero from 0.5.12, see Mod How It Works)

## License 📄

[MIT](LICENSE). Match data comes from [deadlock-api.com](https://deadlock-api.com);
Deadlock is Valve's.
