# SB helper 0.4.0: result

The advice mod. On the Street Brawl draft screen it draws the app's advice from in-game reads alone: a plate above each
card, the re-roll call, a teal fill on the ability points to buy this round, and the ability to imbue. Owned items are read from the item grid,
not from picks. The reads it relies on are listed in `CONFIRMED.md`.

**State on 2026-12-07: built and checked offline (the built script runs in a mock of the game's HUD). Not yet seen in
the game.** Follow "Your steps" at the end.

## What is in the mod

One `.vpk` (6.4 MB, 1.9 MB zipped), Panorama files only. No program, no `gameinfo.gi` change.

| File in the vpk | What it is |
| --- | --- |
| `panorama/layout/dashboard.vxml_c` | The menu layout plus one line top left: `SB helper 0.4.0 loaded` |
| `panorama/layout/citadel_item_draft_panel.vxml_c` | The draft layout plus the mod's panels (plates, veils, rings, the re-roll plate, one text line, the hover box) and the draft script |
| `panorama/scripts/sb_helper_draft.vjs_c` | The draft script (6.4 MB): the app's `adviseDraft`, `breakdownRows` and ability order, unchanged, bundled by esbuild with slimmed data for all 44 heroes |
| `panorama/layout/tooltips/citadel_tooltip_mod_details.vxml_c`, `popups/popup_sell_max_items.vxml_c`, `hud_quickbuy_entry.vxml_c` | The game's layouts plus the names script |
| `panorama/scripts/sb_helper_names.vjs_c` | Stores each item name the tooltip, sell popup or quickbuy row shows, for owned items the grid class cannot name |
| `panorama/layout/popups/popup_activated_ability_selection.vxml_c`, `panorama/scripts/sb_helper_imbue.vjs_c` | The imbue picker's layout plus a script that fills the suggested ability's option teal |
| `panorama/styles/sb_helper.vcss_c` | The stylesheet |

Nothing is added to a card, no listener sits on a card, and the mod never listens to `CitadelPurchaseModItem` or
`CitadelShopModIconClickedInPurchasePanel` (the build refuses those names and `SetFocus`).

## What you see

- Each draft: a plate above each card with the tier letter and `Score: <n>`. The card to take has a teal plate and a
  3 px teal circle. The others are charcoal with a grey border, dimmed, with a dark veil over the card. An enhanced
  card's plate ends with `Enhanced +n`. A card whose name matches no item gets a grey `?` plate.
- Hover a plate: a box lists how the score adds up (the app's rows).
- Re-roll is the better call and the count reads 1 or more: a teal `RE-ROLL` plate above the re-roll button with a teal
  outline, and all three cards grey and veiled.
- `Hero not read` under the cards and no plates when the top bar gives no hero.
- `Owned item not identified: <candidates>. Hover it in the item grid` under the cards and no plates when a grid slot
  cannot be named. Hover that item in the grid (Tab) and the plates come back.
- All three plates appear together, 400 ms after the third card lands (never before, at most 500 ms after).
- An imbue item's plate ends with `Imbue: <bar number 1-4> <ability name>` (`Imbue: <n>` when plates would touch):
  the ability the item won most on for this hero, among abilities with 200 or more matches (`data/imbue.json`, made by
  `npm run fetch-imbue`). In the ability picker that option is filled teal.
- On the ability bar (hold Tab): each point the standard order buys this round is filled teal with a charcoal cost, on
  the game's own pip. If a pip cannot be styled, a teal pill with the cost is drawn over it instead. A mark goes once
  the point is bought; all go when the round changes.

## How owned items are named

Each filled slot of the item grid is named by, in this order: (1) its icon class, slot type, tier and active mark,
looked up in a table built from the game's own `abilities.vdata`; (2) with two or more candidates, the icon's own
localized name; (3) a name the tooltip, sell popup or quickbuy row showed this match. The report counts slots by route.

## The log and the report

The mod prints `SBH <kind>` lines to the game's `console.log`: `start`, `draft` (the full engine input, the call, the
scores, ms from the third name to the plates, `revealMs` from the third card's reveal to the plates), `pick`, `slot`,
`pips` (each pip `outlined` with `how: style|overlay`, or `missing` with `why: lookup|style`), `imbue`, `resume` (the
first draft after a load past round 1), `reroll`, `hover`, `name`, `error`.

`npm run report` reads them, runs the app's engine on every logged input and writes:

- `report/screen-01.png` and up (at most 10 phone screens, 780x1688): the verdict (`Drafts: N of M same as app`, the
  slowest ms, `Plate delay: <min>-<max> ms`, `Owned: n of m slots named`), one screen per differing draft, one per
  imbue suggestion (the item, the suggested ability, each ability's matches and win rate), owned slots by route, and
  `seen` or `not seen` for `Re-roll`, `Pip mark`, `Imbue suggestion`, `Imbue picker`, `Restart` and `Hover`.
- `REPORT.md`: every draft.

`npm run pictures` then cuts pictures from the OBS recording into `report/pictures/`: for every draft row the report
counts, `draft-NN-mod.png` (the frame as recorded, with the mod's plates) and `draft-NN-app.png` (the same frame with
the app's plates drawn over it); `bar-round-N.png`, the ability bar after round N's drafts (of the 40 s after the
round's last draft, the frame with the most teal there); and `imbue-NN-<item>.png` per imbue suggestion (`-picker`
when the picker logged it). It picks the newest recording in `D:\OBS Videos` that started before the first draft; `--video "<file>"`
names another, `--offset <seconds>` moves the frame time (default 1 s after the draft's log line).

The game writes `console.log` afresh at every start. The watcher (`npm run log:watch`) keeps the mod's lines across
the restart in step 9; the report reads its file when it holds more lines than `console.log`.

## How it was compiled

The repo's own compiled-file writer (`scripts/compile.ts`) writes the `.vxml_c`, `.vjs_c` and `.vcss_c` files; the
build then decompiles the finished vpk with Source2Viewer-CLI and checks that the layouts, the scripts and the engine
are in it. `dist/gamebanana/` holds the zip, the page text and two screenshot slots. Nothing is uploaded.

## What the game's draft files expose (first probe, R12)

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

## Your steps

1. Close Deadlock.
2. Open Deadlock Mod Manager, `Mods Library`. Find the old `SB helper` and click `Remove`.
3. Still in `Mods Library`, click `Add Local Mod`. In the file box paste this path and confirm:
   `\\wsl.localhost\Ubuntu\home\jaxon\files\deadlock-street-brawl-mod\dist\sb-helper-0.4.0.zip`
   Name it `SB helper`, confirm, then switch it on in the list.
4. In a WSL terminal start the watcher and leave it running (it keeps the log lines from before the restart in step 9):
   `cd /home/jaxon/files/deadlock-street-brawl-mod && npm run log:watch`
5. Start OBS and start recording.
6. Start Deadlock. On the queue screen, top left, read the teal line `SB helper 0.4.0 loaded`. If it is missing or the
   menu is broken: disable `SB helper` in Mod Manager and report that.
7. Play one Street Brawl match. On every draft, check that the three plates show together, shortly after the third
   card lands, and one card is teal.
8. During the match: use the re-roll once; hover a plate once and read the box; after each draft hold Tab and look
   for the teal ability points; when a plate ends with `Imbue: <n> <ability>`, take that item once and look for the
   teal option in the ability picker. When a card shows a bonus item picture (it uses up an item you own), its plate
   has a cell `Bonus +n` or `Bonus -n`: hover the plate and read the rows `Bonus ...` and `Replaces <item>`, and note
   whether `Replaces` names the item that then left your grid.
9. Restart Deadlock after round 2 and rejoin. Do not skip. Check that the plates still show on the next draft. If a
   line `Owned item not identified` shows instead, hover that item in the item grid and note it.
10. After the match run:
    `cd /home/jaxon/files/deadlock-street-brawl-mod && npm run report`
    then stop OBS and run `npm run pictures`. Stop the watcher with Ctrl+C.
11. Look at `report/screen-01.png` and the pictures in `report/pictures/`. Report: plates on every draft or not, the
    re-roll plate, the teal ability points, the imbue cell and picker, what the restart did.
