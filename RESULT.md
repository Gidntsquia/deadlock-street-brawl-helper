# SB probe 0.2.0: result

The second probe mod. It gives no advice. In one Street Brawl match it tries every way to read owned items, the hero
and everything else the advice mod will depend on, prints each result to the game's `console.log` as `SBP2` lines and
shows them on a panel at the right screen edge of the draft screen. `npm run report` turns the log into `PROBE2.md`.

**State on 2026-12-06: built and checked offline (33 tests, a mock HUD). Not yet seen in the game.** Everything the
probe is for is answered only by your match: follow "Your steps" at the end.

## What is in the mod

One `.vpk` (18.4 MB, 2.8 MB zipped), Panorama files only. No program, no `gameinfo.gi` change.

| File in the vpk                                                                | What it is                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `panorama/layout/dashboard.vxml_c`                                             | The menu layout plus the teal line `SB probe 0.2.0 loaded, build <date and time, ET>` top left (the stamp tells two 0.2.0 builds apart; the `script` line in the log prints it too), and two scripts: `sb_probe_pre` (notes the time) and `sb_probe_big` |
| `panorama/scripts/sb_probe_big.vjs_c`                                          | A 15 MB script (15,728,640 bytes, the app's data plus padding) that prints ms at its first and last line: can the game load a script the size of the full advice data                                                                                    |
| `panorama/layout/citadel_item_draft_panel.vxml_c`                              | The draft layout plus the probe panel (34 rows), the right-card cover, and two scripts: `sb_probe_engine`, `sb_probe`                                                                                                                                    |
| `panorama/scripts/sb_probe_engine.vjs_c`                                       | The app's `adviseDraft`, bundled unchanged by esbuild with Infernus data (2.6 MB). Runs once per draft on a fixed input. Offline it answers `Disarming Hex+` 3.58, the same as the app                                                                   |
| `panorama/scripts/sb_probe.vjs_c`                                              | The probe itself: 13 test groups                                                                                                                                                                                                                         |
| `panorama/layout/citadel_item_draft_option.vxml_c`                             | The card layout plus one sample plate (`A`, `Score: 0.00`), shown above the middle card only, not clickable                                                                                                                                              |
| `panorama/layout/sb_probe_lazy.vxml_c`, `panorama/scripts/sb_probe_lazy.vjs_c` | A second layout the probe loads at run time; its script prints `lazy: ran`                                                                                                                                                                               |
| `panorama/styles/sb_probe.vcss_c`                                              | The stylesheet                                                                                                                                                                                                                                           |
| `resource/localization/sb_probe/sb_probe_english.txt`                          | One text token, to see whether a mod can ship its own texts (the first run: not read)                                                                                                                                                                    |
| `resource/localization/citadel_vdata/econ_items/econ_items_english.txt`        | A second token under a path the game asks for at every start and does not ship (its log says the file failed to load)                                                                                                                                    |

## What the panel shows

A charcoal panel with a teal border at the right screen edge, bottom, 352 px wide, 16 px text. Row 1 reads
`d<draft> <HH:MM:SS> <page>/14 <group>`: the draft number and the PC's clock, the same clock the game stamps on
`console.log` lines, so a moment in the recording can be found in the log. The probe prints the same text once per
draft as `SBP2 sync`. The clock ticks every second. It shows one test group per page and turns the page every 4 s. If row 1 reads
`SB probe 0.2.0: script did not run`, the layout loaded but the script did not.

| Page | Group               | Plan   |
| ---- | ------------------- | ------ |
| 1    | run                 | R14    |
| 2    | owned: grid         | R1     |
| 3    | owned: icon classes | R2     |
| 4    | owned: shop         | R3     |
| 5    | owned: pick log     | R4     |
| 6    | owned: events       | R5     |
| 7    | hero                | R6     |
| 8    | item identity       | R7     |
| 9    | engine fit          | R8, R9 |
| 10   | drawing             | R10    |
| 11   | right card, round 1 | R11    |
| 12   | rebuild and timing  | R12    |
| 13   | points, memory      | R13    |

Every value is also printed as `SBP2 <test> <n>/<of>: <value>`, at most 500 characters a line; a long value is split
over several lines and the report joins them.

The right-card click tests are off since build 2026-12-07 00:55 ET: the probe puts no cover and no listener on any
card. The live match of 2026-12-07 00:52 ET answered them. The see-through cover over the right card saw the mouse
and the clicks and blocked the pick (10 clicks, none reached the card). Once the cover was taken off, the next click
reached the card, the three `Activated` handlers the probe had added to it with `$.RegisterEventHandler` fired, and
the game crashed at once (`v8.dll+0x409821`, read of address 0). There is no `$.UnregisterEventHandler`, so such a
handler cannot be taken off a card again. For the advice mod: no click handler on a game card, and no panel over one.

## Crashes with the probe installed (2026-12-07)

| Time (ET) | Where                        | Fault                                       | What the stack shows                                                                                               |
| --------- | ---------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 00:39     | replay                       | `engine2.dll+0x1074a0`, read of 0x600000005 | a network thread, no Panorama or script frame; did not repeat in the next replay; cause unknown                    |
| 00:52     | live match, round 1 choice 1 | `v8.dll+0x409821`, read of 0                | main thread: mouse input, Panorama event dispatch, a `client.dll` handler, a second dispatch, a call into a script |
| 01:15     | live match, round 1 choice 1 | `v8.dll+0x409821`, read of 0                | the same stack, frame for frame                                                                                    |

### Cause (read from the dumps and the game's own code; not yet confirmed by a match)

Picking a card sends the event `CitadelPurchaseModItem`. Its one argument is the item as a `CUtlStringToken`. The game
function that builds the script arguments for that event type (`client.dll+0x1ca1630`) makes two slots, fills the
first with the panel and never fills the second. Panorama then calls the script handler with that empty slot and V8
reads through it: `v8.dll+0x409821`, `push [r10]` with `r10` 0, while pushing argument 2 of 2. So the game crashes
whenever any script listens to this event and a card is picked. The probe did: `$.RegisterForUnhandledEvent('CitadelPurchaseModItem', ...)`.

What shows it:

- Both dumps hold, on the main thread's stack, the `Activated` event on a `CCitadelItemDraftOption` (the card), then a
  `CUIEvent<CUtlStringToken>` whose event number is the one `client.dll` registers under the name
  `CitadelPurchaseModItem`, then the call into the script. The item name (`upgrade_mystic_regeneration`) is on the stack.
- The argument list V8 was given: slot 1 a live value, slot 2 zero.
- The same builder for `CitadelItemDraftEnterState` (an enum) and `CitadelHeroSelected` (a hero id) fills every slot;
  `CitadelItemDraftEnterState` fired many times with no harm.
- `CitadelShopModIconClickedInPurchasePanel` (`CUtlStringToken`, mouse button) has the same hole: its builder fills
  only the mouse button.
- The `Activated` listeners of the 00:52 build ran and printed before that crash, which came about 10 s later in
  the purchase event. That run used a different listener setup (a cover, one listener added per draft), so it shows
  only that an `Activated` listener can fire without a fault, not that the new one is safe.

What is not shown:

- The event's name is not in the dumps. The link is through the code: the function on the stack that makes the event
  (`client.dll+0x1c97c30`) reads its number from the global that `client.dll` registers as `CitadelPurchaseModItem`.
- The second slot is set to zero and left that way, not left unset.
- `CitadelShopModIconClickedInPurchasePanel` was never seen crashing; it is left out because its builder
  (`client.dll+0x1c175b0`) leaves the item slot zero in the same way.
- Whether returning `false` from the card's `Activated` listener leaves the pick alone is untested.
- Only a match with a card pick and no crash confirms the cause.

`scripts/crash/` holds the scripts used: `objs.py <dump> 0x1400` names the C++ objects on the crashing stack,
`regs.py <dump>` prints the registers, `evtypes.py` and `xref.py` read event names and argument types out of a copy
of `client.dll` in `bin/` (copy `client.dll` there first; nothing under the game folder is written).

### Fix (build 2026-12-07 10:49 ET)

- The probe never registers a handler for `CitadelPurchaseModItem` or `CitadelShopModIconClickedInPurchasePanel`
  (`CRASH_EVENTS` in `src/scripts/sb_probe.js`); their lines read `never registered`. Every other event is registered
  again, as before 01:53.
- In their place each card gets one read-only `Activated` listener, set once per card panel, with no cover: it prints
  `click.listener ... card <n> "<name>" clicked`. That is the pick the purchase event would have reported.
- The advice mod must follow the same rule: no script handler on an event that carries a `CUtlStringToken`.

The once-only mark is a panel attribute; the 00:46 log shows such marks stay on the card panels from draft to draft.
If the mark does not stay, no listener is set and a `click.setup` line says so.

Not run in the game yet.

## Watch lines (build 2026-12-07 01:05 ET)

Read only: nothing is set on a game panel by these lines. They print all match, not just when a draft opens.

- `state`: one line whenever the round, choice or re-roll label, the draft panel's classes or a card's name or state changes.
  Shows what a stale draft looks like (match 2 showed the replay's cards under `ROUND 1` for 6 s) and every later round.
- `own.change`: per top-bar player (F0-F3, E0-E3, `(local)` on your own), the item pictures gained and lost, by item name
  where the built-in table knows the picture class (about 90 of 221 classes, matched on picture file names), else `? [class]`.
- `own.pick`: after your pick, the picture class your entry gained and whether the table names the picked item. Each line
  is one sure class-to-item pair for the table.
- `reroll`: cards before and after a re-roll.
- `pipwatch`: an ability pip of yours whose classes changed (a point spent, a point available).
- `alive` every 10 s and `job` before each read: after a crash the last lines of `logs/sbp2-live-raw.log` say what ran last.

## What could go wrong in the game

- The 15 MB script could slow the menu or stop it loading. If the menu is broken: disable the mod in Mod Manager. That is itself the answer to "does 15 MB fit".
- The probe listens for the game's own draft events (re-roll, skip, purchase and 8 more). If the re-roll or skip button stops working, say so; that tells us listening takes the event away from the game.
- The panel covers the bottom right corner (the minimap area) while a draft is up.
- The icon class test tries 221 class names from the game's `ability_icons.css` (the plan counted 223).

## How it was compiled

As in 0.1.0: Valve's resource compiler is never run. `scripts/kv3.ts`, `scripts/resource.ts` and `scripts/compile.ts`
patch copies of the game's own compiled layouts and wrap the stylesheet and scripts in the same container; the new
lazy layout is made from the game's smallest layout. `npm run build` decompiles the built vpk with Source 2 Viewer and
fails unless every layout, script, stylesheet and the text file come back as written.

## Install

Mod Manager: see "Your steps". The zip is `dist/sb-probe-0.2.0.zip`; from Windows:
`\\wsl.localhost\Ubuntu\home\jaxon\files\deadlock-street-brawl-mod\dist\sb-probe-0.2.0.zip`.

Without the manager: `npm run install:direct` copies the vpk to `game\citadel\addons\pak06_dir.vpk` and logs the
folder's hashes before and after. `npm run uninstall` removes exactly that file, and only if it is this mod's.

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

### What this means for a real mod

- Readable without script: nothing. A stylesheet can only react to classes the game sets (`.isEnhanced`, `.isRare`, `.isLegendary`, `.ModTier1` to `.ModTier5`, `.isWeapon`, `.isArmor`, `.isTech`, `.hasBonus1`, `.hasBonus2`), so a style-only mod can mark "enhanced" or "tier 4" cards but cannot score an item: the item's identity is only in the `{s:mod_name}` text and the picture game code sets.
- With script: the card's name label text, its classes and the image source are the things to read. Enemies, owned items, round and re-roll count are not in the draft files at all; the script looks for them elsewhere in the HUD tree (scoreboard, inventory, `#CountLabel`, `#ReRollCount`). Whether those reads work is what the draft screenshots show.
- The game ships only 6 scripts and none on the draft screen, so "does a mod's script run there" is not answered by the files. A mod on this PC already ships a script for the HUD (`panorama/scripts/rejuvnbufftimer.vjs_c`), which is a good sign.

## The report

`npm run report` first copies the raw `D:\SteamLibrary\steamapps\common\Deadlock\game\citadel\console.log` to
`logs/console-<yyyy-mm-dd-hhmm>.log` (the time the game last wrote it, ET; an older copy is never written over, a
second log of the same minute gets `-2`), then writes `PROBE2.md` in this folder: the build stamp, one section per
group, one row per test with its value or `not seen`, a line saying whether every right-card line was in round 1, a
`per draft` section, any `dump_panorama_events` lines that name a draft event, and at the end the answers carried to
the advice-mod plan. With no `SBP2` line in `console.log` it reads the watcher's `logs/sbp2-live.log`; with none there
either it reads `no probe lines in console.log; read the recording`. A saved copy or another output file:
`npm run report -- <saved log> <out.md>` (nothing is copied then).

Per draft: at each draft the probe prints every test's current value again as `SBP2 snap.d<n>.<test> ...` and closes
the list with `SBP2 snap.d<n> ...`, so a draft that changed nothing still leaves lines. The report shows one table per
draft with every test's value, marked `new`, `changed` or `same` against the draft before (a long unchanged value is
shortened). A test that logs events (draft, pick, event._, time._, click.*) shows as `<count> lines so far; last: ...`.
A log with no snapshot lines (the first run) gets the table rebuilt from the plain lines.

`npm run log:watch` follows `console.log` while the game runs (it looks once a second) and appends every `SBP2` line,
every `[PanoramaScript]` line and every line naming one of the 11 events to `logs/sbp2-live.log`. When the game starts
again and writes `console.log` afresh, the watcher starts a new section with a dated header; nothing already copied is
lost. It also copies every line, probe or not, to `logs/sbp2-live-raw.log`, so after a crash the game's last lines are still there once the game has started again. Ctrl+C stops it. The copies under `logs/` are not committed.

The game writes `console.log` afresh at every start. Run the report before starting Deadlock again.

## Cheap first test: a replay

The probe also runs while you watch a Street Brawl replay (the first log, `logs/console-2026-12-07-0014.log`, came
from one): the draft screen opens for the watched player and every read prints. Open a replay, let one or two drafts
pass, close Deadlock, run `npm run report`. A replay cannot answer two things: the local hero (no top-bar entry has
`LocalPlayer` there; the watched player has `SpectatorTarget`) and the click test on the right card (you cannot pick).

## Your steps (R17)

1. Close Deadlock.
2. Open Deadlock Mod Manager, `Mods Library`. Find `SB probe` and click `Remove` (the old build has the same version
   number, so it must go first).
3. Still in `Mods Library`, click `Add Local Mod`. In the file box paste this path and confirm:
   `\\wsl.localhost\Ubuntu\home\jaxon\files\deadlock-street-brawl-mod\dist\sb-probe-0.2.0.zip`
   Name it `SB probe`, confirm, then switch it on (enable) in the list.
4. In a WSL terminal start the watcher and leave it running:
   `cd /home/jaxon/files/deadlock-street-brawl-mod && npm run log:watch`
5. Start OBS and start recording, as for the earlier matches.
6. Start Deadlock. Press F7 to open the console, type `dump_panorama_events`, press Enter once, press F7 again.
7. On the queue screen (the main menu with the Play button), top left, read the teal line. It must say
   `SB probe 0.2.0 loaded, build 2026-12-07 10:49 ET` and then `, 15 MB script ran in <n> ms`. A line without `build` is
   the old build: close Deadlock and do steps 2 and 3 again. If the line is missing or the menu is broken: disable
   `SB probe` in Mod Manager and report that.
8. Optional cheap test first: watch a Street Brawl replay through one draft and check that the panel shows.
9. Play one Street Brawl match. On each draft look at the panel at the right edge: row 1 reads
   `d<draft> <HH:MM:SS> <page>/14 <group>`, the clock ticks every second and the page turns every 4 s. Pick as you
   normally would; all three cards pick normally in this build. Use the re-roll at least once and spend ability points as usual: both are logged.
10. After the match, before starting Deadlock again, run in a second WSL terminal:
    `cd /home/jaxon/files/deadlock-street-brawl-mod && npm run report`
    It copies the raw log to `logs/console-<date>-<time>.log` and writes `PROBE2.md`. Then stop the watcher with Ctrl+C.
11. Stop OBS. Report: did the panel page on the drafts, did picking work on all three cards, did re-roll work.
12. Leave the mod on or disable it in Mod Manager; it changes nothing but those labels.
