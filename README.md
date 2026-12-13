# Deadlock Street Brawl Helper 🃏

<p align="center">
  <img alt="One Street Brawl draft: the three cards land, a plate fades in above each one, and the card to take glows in its category colour." src="docs/mod-draft.gif">
</p>

A mod for [Deadlock](https://store.steampowered.com/app/1422450/Deadlock/)'s Street Brawl mode. When you're picking items, it rates the three cards, shows which one to take and tells you when you should re-roll. The picks are based on what high-elo players took in their replays, using data from [deadlock-api.com](https://deadlock-api.com). It works for all 44 heroes. The current version is 0.5.14, which is still a pre-release.

I also made an older [desktop app](https://github.com/Gidntsquia/deadlock-street-brawl-helper/tree/electron-app) that does this with an overlay.

## Quickstart 🚀

You need Windows and the game set to English. Download `sb-helper-<version>.zip` from the [releases page](https://github.com/Gidntsquia/deadlock-street-brawl-helper/releases).

1. Close Deadlock.
2. Unzip `pak06_dir.vpk` into the `game/citadel/addons` folder in your Deadlock folder. You can also add the zip in [Deadlock Mod Manager](https://deadlockmods.app/) with Add Local Mod.
3. Start Deadlock. You should see `SB helper <version> loaded` in the top left while in the menu.
4. Play a Street Brawl match. The ratings show up on your first item pick.

IMPORTANT: If another mod is already using `pak06_dir.vpk`, rename this one to the next free number, like `pak07_dir.vpk`.

If you want to work on the code, you'll need [Node.js](https://nodejs.org) 20 or newer and Deadlock installed.

```
npm install
npm run setup      # Downloads Source2Viewer-CLI
npm run extract    # Copies some layout files out of your game
npm run build      # Makes the vpk and the zip
npm run report     # After a match, writes up each draft in REPORT.md
npm run check      # Runs the tests and lint
```

## Features 🔬

- Each card gets a letter from S to D for how good the item is on your hero, and a sign from − to +++ for how good it is right now.
- The card you should take is highlighted.
- If you hover a card's rating, you can see where its score comes from. There's the item's base value, the context (your build, your items and the enemy team) and any extra for enhanced or bonus items.
- When two cards are about as good as each other, both get marked.
- A gold RE-ROLL THIS SET label shows up when you're better off re-rolling.
- New in 0.5.14, hovering that label shows the best card you have now, the best you can expect after re-rolling and the difference. These use the same scores as the cards.
- Your ability points for the round are marked in the order high-elo players usually buy them.
- For imbue items, it suggests which ability to put it on.

## What it reads

While you play, the mod reads what's already on your screen through the game's HUD. That's your hero, the enemy heroes, the names on the three cards, the round, how many re-rolls you have, the items you own and your ability points. It doesn't read the game's memory or files, and it won't click or pick anything for you.

It doesn't send anything anywhere. Mods like this can't make web requests, so all the item data comes packed inside the mod.

## How it was built

I had [Claude Code](https://claude.com/claude-code) write the code. I came up with how the mod should work, decided what went in and tested it in my own matches. You can see all the changes in the [commit history](https://github.com/Gidntsquia/deadlock-street-brawl-helper/commits/main).

## Is it fair?

You get the same three cards you'd get without it. The mod helps you pick the way good players already pick, and you could learn all of it yourself by playing enough. Street Brawl is mostly a for-fun mode anyway. I like the mod for trying a hero I've never played, since I don't have to know the right items or ability order yet.

## Documentation 📚

More details in the
[wiki](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki):

- [Mod Install](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Install): how to install it
- [Mod How It Works](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-How-It-Works): how the picks and scores work
- [Mod What A Script Can Read](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-What-A-Script-Can-Read): notes on what a mod can see
- [Mod Confirmed In Game](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Mod-Confirmed-In-Game): what has been tested in matches
- [Street Brawl Advisor](https://github.com/Gidntsquia/deadlock-street-brawl-helper/wiki/Street-Brawl-Advisor): the mode rules and scoring math

## License 📄

[MIT](LICENSE). Match data is from [deadlock-api.com](https://deadlock-api.com). Deadlock belongs to Valve.
