# What the probe confirmed

Every read below was seen working in the game, in the 11:06 ET match on 2026-12-07 (probe 0.2.0, build 10:49 ET,
Shiv, 23 drafts, 12 picks, no crash). Source: `PROBE2.md` and the `SBP2` lines of that match's `console.log`. The advice
mod 0.3.0 uses only these reads, plus the three marked "not confirmed" at the end.

## Reads, with the panel path

| Read | Panel path | What was seen |
| --- | --- | --- |
| Own hero | `TopBar` > the player entry with class `LocalPlayer` (was `TopBarPlayer3`) > `CitadelHeroBadge`, attribute `heroid` | `heroid` 19, label "SHIV". Same ids as the app's `heroes.json` |
| Enemy heroes | `TopBar` > `TeamEnemy` > `PlayersContainer` children > `CitadelHeroBadge`, attribute `heroid` | 66, 17, 35, 81, each matching its label |
| Not a hero read | The shop header ("Infernus's Recommended Mods", heroid 1) | Wrong hero: never used |
| Card name | `OptionsContainer` > `DraftOption1..3` > label `ItemName` | English item name. 33 unique names over 23 drafts, each matching exactly one `name` in the app's `items.json`, case ignored |
| Card marks | Classes on `DraftOption1..3` | `ModTier<n>`, `isEnhanced`, `isRare`, `isArmor` / `isTech` / `isWeapon`, `selected` |
| Round | Label `DraftTitle` in the draft panel | Text `ROUND 2` |
| Choice | Label `CountLabel` | Text `CHOICE 3 OF 3` |
| Re-roll count | Label `ReRollCount`; class `depleted` on `ReRollPanel` | Text `1 Re-Roll Remaining` |
| Re-roll button | `ReRollPanel` > `ReRollDescArea` > `ReRollButton` | In the layout; a re-roll itself was not seen |
| Pick | Class `selected` on the card, plus its `ItemName` | Named 12 of 12 picks with slot and ms |
| Enhanced at pick time | Class `isEnhanced` on the picked card | Disarming Hex and Restorative Locket |
| Owned item grid | `CitadelModsPurchasedPanel#ModPurchasedPanelUniversal` > `#ModIconsContainer` > `CitadelModIcon#ModIcon0..14` > `Panel#modIconContainer` | Icon classes `hasAbility` (filled), `isTier0` (empty), `isArmor` / `isTech` / `isWeapon`, `isActiveItem`, `isEnhanced`; tier on `TierContainer` > `mod_tier_label.ModTierLevel<n>` |
| Owned item class | The item's own class on `#modIconContainer` | Equals the item's top-level `m_strCSSClass` in the local `scripts/abilities.vdata`. Seen: `healthStealingTech`, `debuffReducer`, `durationExtender`, `restorativeLocket`, `megaSpirit`, `disarm`, `bulletArmorReductionAura`, `pointBlank`, `spellslingerHeadshots`, `leech`, `juggernaut`. An item with no class shows `item_passive` (Express Shot) |
| Ability pips | `abilities` > `slot_signature_1..4` > `AbilityButton` > `AbilityUpgradePips` > `AbilityUnlock1..3.abilityUpgradeContainer` > `.abilityLevelPip` | 12 containers, cost labels 1, 2, 5; classes `canUnlock`, `hasAbilityUpgrade` (bought), `canAffordUpgrade` |
| Card panels are reused | `SetAttributeString` on `DraftOption<n>` | A tag set in one draft read back in the next |

## Script limits

- The app's `adviseDraft`, bundled by esbuild, runs in the game in 14 to 33 ms. The engine script loaded in 79 ms; a
  15 MB script loaded in 672 ms.
- Scripts of different includes do not share scope.
- `$.Msg` lines reach `console.log`. `$.Schedule`, `$.CreatePanel`, `$.Localize`, `$.GetContextPanel`,
  `$.RegisterEventHandler`, `SetPanelEvent` and `SetAttributeString` exist. `$.AsyncWebRequest` and `BLoadLayoutAsync`
  do not.
- Event `CitadelItemDraftEnterState` fires (states 0, 1, 2).
- Never listen to `CitadelPurchaseModItem` or `CitadelShopModIconClickedInPurchasePanel`: both crashed the game.
- The draft script loaded again 3 times in the match.
- HUD 2560x1440 at uiscale 1.33 is 1920x1080 layout px. Cards are 400x400 layout px at 334,475 / 760,229 / 1186,475
  inside the draft panel. A sample plate above card 2 showed where it was placed.

## Not confirmed by the probe (the 0.3.0 match settles these)

- A re-roll: the count going to 0 and the cards changing.
- Anything drawn on the ability bar, and whether the bar shows while the draft is up.
- `$.Localize('{s:mod_name}', icon)` naming an owned icon, and a script in the tooltip, sell popup or quickbuy layout
  storing a name the draft script can read.
