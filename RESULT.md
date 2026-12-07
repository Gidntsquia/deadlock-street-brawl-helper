# SB proof 0.1.0: result

A test mod that shows what a Deadlock Mod Manager mod can draw and read on the Street Brawl draft screen. It is one
`.vpk` of Panorama files (three changed layouts, one stylesheet, one script). No program, no `gameinfo.gi` change.

**State on 2026-12-06: built and checked offline. Not yet seen in the game.** The two things only the game can answer
(does the menu line show; does the script run and what can it read) are yours to check with the steps at the end.

## What is in the mod

| File in the vpk | What it is |
| --- | --- |
| `panorama/layout/dashboard.vxml_c` | The main menu layout (the one with the Play button, `id="matchmakePartyPlay"`), plus one teal label `SB proof 0.1.0 loaded` top left |
| `panorama/layout/citadel_item_draft_panel.vxml_c` | The draft layout, plus the probe panel at the left screen edge and a script include |
| `panorama/layout/citadel_item_draft_option.vxml_c` | The card layout, plus a teal 20 px square and a plate (`A`, `Score: 0.00`) per card; the stylesheet shows the plate on the middle card only |
| `panorama/styles/sb_proof.vcss_c` | The mod's stylesheet |
| `panorama/scripts/sb_proof.vjs_c` | The mod's script (the probes) |

Everything the layouts show without the script is the "no script" answer: `script: did not run`, each probe line
`not tested (no script)`, last line `Real mod: no go (app stays the product)`. The script overwrites them when it runs.

Two lines are extra to the plan: `plate` (says what to look for above the middle card) and `api` (which script
objects exist: `GameUI`, `Players`, `Entities` and so on).

## How it was compiled (R3)

Valve's resource compiler from the CSDK was downloaded but not run: the session's permission check refused to start
that downloaded program, twice. So the plan's second route is used. `scripts/kv3.ts`, `scripts/resource.ts` and
`scripts/compile.ts` read a copy of the game's own compiled layout, add our nodes to its layout tree, and write it
back; the stylesheet and the script are wrapped in the same container.

Checks done on this:

- Re-encoding the game's own files (4 layouts, a script, 2 stylesheets) and an existing mod's 3 files gives identical data blocks.
- Source 2 Viewer decompiles the built vpk to exactly the patched layouts, the stylesheet and the script (`npm run build` fails otherwise).
- 16 unit tests (`npm run check`).

What that does not prove: that the game accepts the files. Open risks, most likely first: the game may want the
stylesheet's dependency block or CRC field as its own compiler writes them; the layouts include our files under their
`_c` names (as a working mod on this PC does), the game's own layouts use names without `_c`.

## Install

Mod Manager 2.3.0 has a local import. Clicks:

1. Open Deadlock Mod Manager. Go to `Mods Library` (the installed mods page).
2. Click `Add Local Mod`.
3. Drop or select `dist\sb-proof-0.1.0.zip` (in WSL: `/home/jaxon/files/deadlock-street-brawl-mod/dist/sb-proof-0.1.0.zip`; from Windows: `\\wsl$\Ubuntu\home\jaxon\files\deadlock-street-brawl-mod\dist\sb-proof-0.1.0.zip`). The `.vpk` inside works too.
4. Name it `SB proof`, confirm, then enable it in the list.

Without the manager: `npm run install:direct` copies the vpk to `game\citadel\addons\pak06_dir.vpk` and logs the
folder's hashes before and after.

Remove: in the manager, the mod's Remove button. After a direct install, `npm run uninstall` (removes exactly
`pak06_dir.vpk`, and only if it is this mod's file).

Checked on 2026-12-06: direct install then uninstall changed only `pak06_dir.vpk`; `pak01` to `pak05` and `.dmm.json`
are byte-identical to the baseline (`logs/addons-*.json`, `npm run hashes` prints `identical to the baseline`). The
mod is not installed right now.

No installed mod (`pak01` to `pak05`) holds any of the three layouts, so nothing overrides or is overridden.

## What the game's draft files expose (R12)

Made by `npm run hooks` from the extracted game files (game build of 2026-12-06).

<!-- hooks:start -->

### The card panel (`panorama/layout/citadel_item_draft_option.xml`, whole file)

```xml
<root>
	<styles>
		<include src="s2r://panorama/styles/citadel_base_styles.vcss" />
		<include src="s2r://panorama/styles/citadel_item_draft_option.vcss" />
	</styles>
	<CitadelItemDraftOption>
		<Panel id="Rings">
			<Panel id="RingBackground" />
			<Panel id="RingInnerNormal" />
			<Panel id="RingInnerRare" />
			<Panel id="RingOuterRare" />
			<Panel id="RingOuterEnhanced" />
		</Panel>
		<Image id="Item" hittest="false">
			<Panel class="HighlightEnhanced" />
			<Panel class="IconEnhanced" hittest="false" />
		</Image>
		<Label id="ItemName" text="{s:mod_name}" hittest="false" />
		<Label id="RareIndicator" text="#Citadel_ItemDraft_Rare" hittest="false" />
		<Label id="LegendaryIndicator" text="#Citadel_ItemDraft_Legendary" hittest="false" />
		<Panel id="TierAndEnhancedContainer" hittest="false">
			<Panel id="TierLabels">
				<Label class="tier_1" text="Tier 1" />
				<Label class="tier_2" text="Tier 2" />
				<Label class="tier_3" text="Tier 3" />
				<Label class="tier_4" text="Tier 4" />
			</Panel>
			<Panel id="EnhancedIndicator" hittest="false">
				<Label text="#Citadel_ItemDraft_Enhanced" />
				<Panel class="enhancedIcon" />
			</Panel>
		</Panel>
		<Image id="BonusItem2" class="BonusItem" hittest="false">
			<Panel class="IconEnhanced" hittest="false" />
		</Image>
		<Image id="BonusItem1" class="BonusItem" hittest="false">
			<Panel class="IconEnhanced" hittest="false" />
		</Image>
		<Label id="BonusIndicator" text="#Citadel_ItemDraft_Bonus" hittest="false" />
	</CitadelItemDraftOption>
</root>
```

### Its ancestors

The cards are created by game code inside `#OptionsContainer`; no layout file places them. Chain from the card up, quoted with line numbers:

```
panorama/layout/citadel_item_draft_panel.xml:27: <Panel id="OptionsContainer" />
panorama/layout/citadel_item_draft_panel.xml:22: <Panel id="DraftPanelContents">
panorama/layout/citadel_item_draft_panel.xml:8: <GlobalClassListener classes="gPVE gStreetBrawl" />
panorama/layout/citadel_item_draft_panel.xml:7: <CitadelItemDraftPanel>
panorama/layout/hud.xml:242: <CitadelItemDraftPanel id="ItemDraft" />
```

Above that, in the HUD layout:

```
panorama/layout/hud.xml:54: <Panel class="HudCore" hittest="false" disallowedstyleflags="hover,descendantfocus">
panorama/layout/hud.xml:53: <CitadelHud class="WindowRoot" hittest="false" disallowedstyleflags="hover,descendantfocus">
panorama/layout/hud.xml:2: <root>
```

### On the card

Ids in `panorama/layout/citadel_item_draft_option.xml`: `Rings`, `RingBackground`, `RingInnerNormal`, `RingInnerRare`, `RingOuterRare`, `RingOuterEnhanced`, `Item`, `ItemName`, `RareIndicator`, `LegendaryIndicator`, `TierAndEnhancedContainer`, `TierLabels`, `EnhancedIndicator`, `BonusItem2`, `BonusItem1`, `BonusIndicator`

Classes written in the layout: `HighlightEnhanced`, `IconEnhanced`, `tier_1`, `tier_2`, `tier_3`, `tier_4`, `enhancedIcon`, `BonusItem`

Classes only the stylesheet names (`panorama/styles/citadel_item_draft_option.css`), so game code sets them at run time. Each with the first selector that uses it:

```css
.isActiveItem    /* #Item.isActiveItem,.BonusItem.isActiveItem */
.isWeapon    /* .isWeapon #Item,.isWeapon .BonusItem */
.isArmor    /* .isArmor #Item,.isArmor .BonusItem */
.isTech    /* .isTech #Item,.isTech .BonusItem */
.ModTier5    /* .ModTier5 #Item */
.isIconEnhanced    /* .isIconEnhanced .IconEnhanced */
.ModTier3    /* .ModTier3 #ItemName,.ModTier4 #ItemName,.ModTier5 #ItemName */
.ModTier4    /* .ModTier3 #ItemName,.ModTier4 #ItemName,.ModTier5 #ItemName */
.hasBonus1    /* .hasBonus1 #BonusItem1 */
.hasBonus2    /* .hasBonus2 #BonusItem2 */
.isRare    /* .isRare #RareIndicator */
.ModTier1    /* .ModTier1 #TierLabels .tier_1 */
.ModTier2    /* .ModTier2 #TierLabels .tier_2 */
.reveal    /* .reveal #EnhancedIndicator */
.isEnhanced    /* .isEnhanced #EnhancedIndicator */
.isLegendary    /* .isLegendary #LegendaryIndicator */
.DraftOption    /* .DraftOption.isWeapon:hover #Rings */
```

Dialog variables: `{s:mod_name}` (19: <Label id="ItemName" text="{s:mod_name}" hittest="false" />)

Text tokens: `#Citadel_ItemDraft_Rare`, `#Citadel_ItemDraft_Legendary`, `#Citadel_ItemDraft_Enhanced`, `#Citadel_ItemDraft_Bonus`

Image sources in the layout: none. Image panels: `<Image id="Item" hittest="false">`, `<Image id="BonusItem2" class="BonusItem" hittest="false">`, `<Image id="BonusItem1" class="BonusItem" hittest="false">` (no `src`: game code sets the picture)

Image sources in the stylesheet:

```
s2r://panorama/images/shop/enhanced_arrow_png.vtex    /* .IconEnhanced */
s2r://panorama/images/shop/enhanced_arrow_png.vtex    /* #EnhancedIndicator .enhancedIcon */
s2r://panorama/images/hud/brawl/rings/ring_background_psd.vtex    /* #Rings #RingBackground */
s2r://panorama/images/hud/brawl/rings/ring_outer_rare_psd.vtex    /* #Rings #RingOuterRare */
s2r://panorama/images/shop/catalog/backer_star_test_png.vtex    /* #BackgroundTexture */
s2r://panorama/images/shop/catalog/pricetag_normal_psd.vtex    /* #BackgroundTexture */
s2r://panorama/images/shop/catalog/backer_star_test_png.vtex    /* #BackgroundTexture2 */
s2r://panorama/images/shop/catalog/pricetag_normal_psd.vtex    /* #BackgroundTexture2 */
s2r://panorama/images/shop/catalog/pricetag_rare_psd.vtex    /* .isRare #BackgroundTexture2 */
s2r://panorama/images/shop/catalog/pricetag_legendary_psd.vtex    /* .isLegendary #BackgroundTexture2 */
```

### On the draft panel (ancestor)

Ids in `panorama/layout/citadel_item_draft_panel.xml`: `Blur`, `LogoContainer`, `NameContainer`, `WheelBackground`, `draft_center_wheel`, `draft_inner_wheel_blur`, `draft_inner_wheel`, `draft_outer_wheel`, `DraftPanelContents`, `TitleContainer`, `DraftTitle`, `CountLabel`, `OptionsContainer`, `ReRollPanel`, `ReRollDescArea`, `ReRollButton`, `ReRollCount`, `SkipPanel`, `SkipDescArea`, `SkipButton`, `Enhancements`, `NoDraftContainer`, `NoDraftLabel`

Classes written in the layout: `gPVE`, `gStreetBrawl`, `logo`, `pt1`, `pt2`, `inner_wheel`, `InputButtonBorderRadius`, `Large`, `Bottom`, `Background`, `Top`, `Content`, `Warning`

Classes only the stylesheet names (`panorama/styles/citadel_item_draft_panel.css`), so game code sets them at run time. Each with the first selector that uses it:

```css
.ShowLogo    /* CitadelItemDraftPanel.ShowLogo */
.Waiting    /* CitadelItemDraftPanel.Waiting,CitadelItemDraftPanel.Finish */
.Finish    /* CitadelItemDraftPanel.Waiting,CitadelItemDraftPanel.Finish */
.NoDraftsAvailable    /* .NoDraftsAvailable #OptionsContainer */
.DraftOption    /* .DraftOption */
.isWeapon    /* .DraftOption.isWeapon:hover */
.isArmor    /* .DraftOption.isArmor:hover */
.isTech    /* .DraftOption.isTech:hover */
.hidden    /* .hidden.DraftOption */
.dismiss    /* .dismiss.DraftOption */
.anticipation    /* .anticipation.DraftOption */
.reveal    /* .reveal.DraftOption */
.selected    /* .selected.DraftOption */
.isLegendary    /* .reveal.DraftOption.isLegendary.isWeapon,.reveal.DraftOption.isLegendary.isArmor,.reveal.DraftOption.isLegendary.isTech */
.isRare    /* .reveal.DraftOption.isRare.isWeapon,.reveal.DraftOption.isRare.isArmor,.reveal.DraftOption.isRare.isTech */
.isEnhanced    /* .reveal.DraftOption.isEnhanced.isWeapon,.reveal.DraftOption.isEnhanced.isArmor,.reveal.DraftOption.isEnhanced.isTech */
.AspectRatio16x10    /* .AspectRatio16x10 #TitleContainer */
.HasEnhancements    /* .HasEnhancements #Enhancements */
.depleted    /* #ReRollPanel.depleted */
.CanSkip    /* .CanSkip #SkipPanel */
```

Dialog variables: `{d:enhancements}` (59: <Label id="Enhancements" text="Enhancements: {d:enhancements}" />)

Text tokens: `#Citadel_Play_Street_Brawl_Logo_Part1`, `#Citadel_Play_Street_Brawl_Logo_Part2`, `#Citadel_StreetBrawl_Draft_Title`, `#Citadel_StreetBrawl_Draft_Choice`, `#Citadel_StreetBrawl_Draft_ReRoll_Btn`, `#Citadel_StreetBrawl_Draft_ReRoll_Desc:f`, `#Citadel_StreetBrawl_Draft_Skip_Btn`

Image sources in the layout: none. Image panels: none

Image sources in the stylesheet:

```
s2r://panorama/images/hud/brawl/brawl_sigil_inner_psd.vtex    /* #draft_inner_wheel */
s2r://panorama/images/hud/brawl/brawl_sigil_inner_blurred_psd.vtex    /* #draft_inner_wheel_blur */
s2r://panorama/images/hud/brawl/brawl_sigil_outer_psd.vtex    /* #draft_outer_wheel */
s2r://panorama/images/hud/brawl/brawl_sigil_center_psd.vtex    /* #draft_center_wheel */
s2r://panorama/images/hud/brawl/rings/ring_reveal_mask_psd.vtex    /* .DraftOption */
s2r://panorama/images/hud/brawl/rings/ring_reveal_mask_psd.vtex    /* 0% */
s2r://panorama/images/hud/brawl/rings/ring_reveal_mask_psd.vtex    /* 60% */
s2r://panorama/images/hud/brawl/rings/ring_reveal_mask_psd.vtex    /* 70% */
s2r://panorama/images/hud/brawl/rings/ring_reveal_mask_psd.vtex    /* 100% */
s2r://panorama/images/masks/wipe_alpha_test_01_white_png.vtex    /* CitadelItemDraftPanel.ShowLogo */
s2r://panorama/images/masks/wipe_alpha_test_01_white_png.vtex    /* 0% */
s2r://panorama/images/masks/wipe_alpha_test_01_white_png.vtex    /* 100% */
```

### Events in the draft layout

```
onactivate="CitadelItemDraftReroll()"
onmouseactivate="CitadelItemDraftSkip()"
```

### Script files under `panorama/`

Decompiled (6):

```
panorama/scripts/async.js
panorama/scripts/post_game/citadel_db_page_post_game_new.js
panorama/scripts/post_game/citadel_db_post_game_progress_hero_release_vote_results.js
panorama/scripts/post_game/citadel_db_post_game_progress_local_player.js
panorama/scripts/post_game/citadel_db_post_game_progress_mvp.js
panorama/scripts/post_game/citadel_db_post_game_progress_ranked.js
```

As packed in the game's `pak01_dir.vpk` (6):

```
panorama/scripts/async.vts_c
panorama/scripts/post_game/citadel_db_page_post_game_new.vts_c
panorama/scripts/post_game/citadel_db_post_game_progress_hero_release_vote_results.vts_c
panorama/scripts/post_game/citadel_db_post_game_progress_local_player.vts_c
panorama/scripts/post_game/citadel_db_post_game_progress_mvp.vts_c
panorama/scripts/post_game/citadel_db_post_game_progress_ranked.vts_c
```

Layouts that include a script (9); neither draft layout is among them:

```
panorama/layout/post_game/citadel_db_page_post_game_new.xml: s2r://panorama/scripts/post_game/citadel_db_page_post_game_new.vts
panorama/layout/post_game/citadel_db_post_game_progress_hero_release_vote_results.xml: s2r://panorama/scripts/async.vts
panorama/layout/post_game/citadel_db_post_game_progress_hero_release_vote_results.xml: s2r://panorama/scripts/post_game/citadel_db_post_game_progress_hero_release_vote_results.vts
panorama/layout/post_game/citadel_db_post_game_progress_local_player.xml: s2r://panorama/scripts/async.vts
panorama/layout/post_game/citadel_db_post_game_progress_local_player.xml: s2r://panorama/scripts/post_game/citadel_db_post_game_progress_local_player.vts
panorama/layout/post_game/citadel_db_post_game_progress_mvp.xml: s2r://panorama/scripts/async.vts
panorama/layout/post_game/citadel_db_post_game_progress_mvp.xml: s2r://panorama/scripts/post_game/citadel_db_post_game_progress_mvp.vts
panorama/layout/post_game/citadel_db_post_game_progress_ranked.xml: s2r://panorama/scripts/async.vts
panorama/layout/post_game/citadel_db_post_game_progress_ranked.xml: s2r://panorama/scripts/post_game/citadel_db_post_game_progress_ranked.vts
```

<!-- hooks:end -->

### What this means for a real mod

- Readable without script: nothing. A stylesheet can only react to classes the game sets (`.isEnhanced`, `.isRare`, `.isLegendary`, `.ModTier1` to `.ModTier5`, `.isWeapon`, `.isArmor`, `.isTech`, `.hasBonus1`, `.hasBonus2`), so a style-only mod can mark "enhanced" or "tier 4" cards but cannot score an item: the item's identity is only in the `{s:mod_name}` text and the picture game code sets.
- With script: the card's name label text, its classes and the image source are the things to read. Enemies, owned items, round and re-roll count are not in the draft files at all; the script looks for them elsewhere in the HUD tree (scoreboard, inventory, `#CountLabel`, `#ReRollCount`). Whether those reads work is what the draft screenshots show.
- The game ships only 6 scripts and none on the draft screen, so "does a mod's script run there" is not answered by the files. A mod on this PC already ships a script for the HUD (`panorama/scripts/rejuvnbufftimer.vjs_c`), which is a good sign.

## For the next plan

Carried over from the app, in the user's words, as must-haves for the real mod:

- "Score number": every plate shows `Score: <n>` with the tier letter, as the proof plate does. Needs the card's item id and the hero (probe lines `cards`, `hero`).
- "Re-roll rule of thumb": a re-roll call only when the count is read and is 1 or more (the app's 0.7.0 rule). Needs `rerolls`. A fixed rule of thumb per round can be baked into the data file if the count cannot be read.
- "Enhanced value": the enhanced bonus is part of the score and shown on the plate (`Enhanced +n`). Needs `enhanced` (the `.isEnhanced` class is on the card, so this one is likely).
- Enemy and owned-item adjustments ("They are a must-have"): need `enemies` and `owned`. These two plus `cards` decide go or no go.
- "Same advice as the app": the mod must give the app's call for the same hero, round, cards, enemies and owned list. Route: port `src/brawl/engine.ts` to the mod's script unchanged in its math, ship the app's `public/data` as one generated script file, and run the app's own test vectors (`npm run brawl -- --explain` output for the labelled sets) against the port in this repo's tests.
- "As fast as the app": line `ms` shows the cost of the reads; the engine itself is arithmetic on a few hundred rows.
- `http`: if a mod script can reach deadlock-api.com, data could refresh without a new upload. If not, data ships inside the vpk and each data refresh is a new mod version.

GameBanana upload package ("Local first, upload package ready"). Nothing was uploaded. For the real mod the package is:

- `dist/sb-<name>-<version>.zip` holding the one `.vpk` (the manager installs the vpk from the zip and numbers it itself, so the name inside does not matter).
- Title, one-paragraph description, the category Deadlock > Mods > HUD (or the closest), 2 or more screenshots of the draft screen with plates, version and changelog, a credit line for deadlock-api.com data.
- A note that it changes only Panorama layout, style and script files.
- Not verified: GameBanana's submission rules (the page needs JavaScript). Read them in a browser before the upload.

Where the user repo keeps this: build with `npm run build`, the zip is the upload.

## Your steps (R13)

1. Install with the clicks above, with Deadlock closed.
2. Start Deadlock. On the main menu look top left for the teal line `SB proof 0.1.0 loaded`. If it is there, the mod loads and layouts and styles work. If the menu is broken or the game will not start: remove the mod (Remove in the manager) and report that; nothing else was changed.
3. Make the folder `C:\Users\Jaxon\Pictures\sb-proof`.
4. Play one Street Brawl match. On every draft screen take one screenshot while the three cards are up (F12 in Steam, or Win+Shift+S) and save it to `C:\Users\Jaxon\Pictures\sb-proof`. On each look for:
   - the charcoal panel at the left edge, and its last line: `Real mod: go` or `Real mod: no go (app stays the product)`
   - line 1: `script: ran` or `script: did not run`
   - a small teal square above each card, and a plate `A` `Score: 0.00` above the middle card
   - whether the panel covers a card or the re-roll button (it should not)
5. Remove the mod when done, or leave it: it changes nothing but those labels.
