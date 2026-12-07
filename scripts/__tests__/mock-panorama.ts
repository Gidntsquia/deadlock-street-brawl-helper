// A small stand-in for Panorama: panels, `$`, a clock the test moves, so the built scripts run in Node.
import vm from 'node:vm';

export class P {
  id: string;
  paneltype: string;
  text = '';
  style: Record<string, string> = {};
  hittest = true;
  actuallayoutwidth = 100;
  actuallayoutheight = 50;
  actualxoffset = 0;
  actualyoffset = 0;
  actualuiscale_x = 1;
  actualuiscale_y = 1;
  classes = new Set<string>();
  attrs = new Map<string, string | number>();
  children: P[] = [];
  parent: P | null = null;
  events = new Map<string, () => void>();
  deleted = false;
  /** Called by BLoadLayoutAsync; the test decides what loading does. */
  onLoad: ((path: string, panel: P) => boolean) | null = null;

  constructor(paneltype: string, id = '', classes: string[] = [], text = '') {
    this.paneltype = paneltype;
    this.id = id;
    this.text = text;
    for (const c of classes) this.classes.add(c);
  }
  add(...kids: P[]): this {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
    return this;
  }
  at(x: number, y: number, w: number, h: number): this {
    Object.assign(this, { actualxoffset: x, actualyoffset: y, actuallayoutwidth: w, actuallayoutheight: h });
    return this;
  }
  attr(name: string, value: string | number): this {
    this.attrs.set(name, value);
    return this;
  }
  FindChildTraverse(id: string): P | null {
    for (const c of this.children) {
      if (c.id === id) return c;
      const d = c.FindChildTraverse(id);
      if (d) return d;
    }
    return null;
  }
  GetParent(): P | null {
    return this.parent;
  }
  GetChildCount(): number {
    return this.children.length;
  }
  GetChild(i: number): P | null {
    return this.children[i] ?? null;
  }
  BHasClass(c: string): boolean {
    return this.classes.has(c);
  }
  AddClass(c: string): void {
    this.classes.add(c);
  }
  RemoveClass(c: string): void {
    this.classes.delete(c);
  }
  GetAttributeString(n: string, d: string): string {
    const v = this.attrs.get(n);
    return v === undefined ? d : String(v);
  }
  GetAttributeInt(n: string, d: number): number {
    const v = this.attrs.get(n);
    return typeof v === 'number' ? v : d;
  }
  SetAttributeString(n: string, v: string): void {
    this.attrs.set(n, v);
  }
  SetAttributeInt(n: string, v: number): void {
    this.attrs.set(n, v);
  }
  SetPanelEvent(n: string, fn: () => void): void {
    this.events.set(n, fn);
  }
  ClearPanelEvent(n: string): void {
    this.events.delete(n);
  }
  DeleteAsync(): void {
    this.deleted = true;
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  BLoadLayoutAsync(path: string): boolean {
    return this.onLoad ? this.onLoad(path, this) : false;
  }
  fire(name: string): void {
    this.events.get(name)?.();
  }
}

export class World {
  clock = 1_000_000;
  lines: string[] = [];
  timers: { at: number; fn: () => void }[] = [];
  unhandled = new Map<string, ((...a: unknown[]) => void)[]>();
  handlers: { event: string; panel: P; fn: () => void }[] = [];
  refuse = new Set<string>();

  dollar(ctx: P): Record<string, unknown> {
    return {
      Msg: (s: unknown) => void this.lines.push(String(s)),
      GetContextPanel: () => ctx,
      Schedule: (s: number, fn: () => void) => void this.timers.push({ at: this.clock + s * 1000, fn }),
      CreatePanel: (type: string, parent: P, id: string) => {
        const p = new P(type, id);
        parent.add(p);
        return p;
      },
      RegisterForUnhandledEvent: (name: string, fn: (...a: unknown[]) => void) => {
        if (this.refuse.has(name)) throw new Error('unknown event');
        this.unhandled.set(name, [...(this.unhandled.get(name) ?? []), fn]);
        return this.unhandled.size;
      },
      RegisterEventHandler: (event: string, panel: P, fn: () => void) => {
        this.handlers.push({ event, panel, fn });
        return this.handlers.length;
      },
      UnregisterEventHandler: (event: string, panel: P) => {
        this.handlers = this.handlers.filter((h) => !(h.event === event && h.panel === panel));
      },
      Localize: (t: string) => (t === '#upgrade_clip_size' ? 'Extended Magazine' : t),
    };
  }
  /** The right-card click tests are off in the shipped probe; the unit tests of that code turn them on here. */
  clickTests = true;
  /** Runs a script the way a layout include would: in its own scope, with this panel as the context. */
  run(js: string, ctx: P, dollar: Record<string, unknown> = this.dollar(ctx)): vm.Context {
    // The script's clock is the test's clock: Date.now() and new Date(t) both work, as in the game.
    const world = this;
    class Clock extends Date {
      static now(): number {
        return world.clock;
      }
    }
    const sandbox = vm.createContext({ $: dollar, Date: Clock, ...(this.clickTests ? { SBP2_CLICK_TESTS: true, SBP2_ALL_EVENTS: true } : {}) });
    vm.runInContext(js, sandbox);
    return sandbox;
  }
  /** Moves the clock, running what was scheduled. */
  step(ms: number): void {
    const end = this.clock + ms;
    while (this.clock < end) {
      this.clock += 10;
      const due = this.timers.filter((t) => t.at <= this.clock);
      this.timers = this.timers.filter((t) => t.at > this.clock);
      for (const t of due) t.fn();
    }
  }
  emitUnhandled(name: string, ...args: unknown[]): void {
    for (const fn of this.unhandled.get(name) ?? []) fn(...args);
  }
  /** Lines of a test, chunks joined. */
  values(test: string): string[] {
    const out: string[] = [];
    for (const l of this.lines) {
      const m = /^SBP2 (\S+) (\d+)\/(\d+): (.*)$/.exec(l);
      if (!m || m[1] !== test) continue;
      if (m[2] === '1') out.push(m[4]);
      else out[out.length - 1] += m[4];
    }
    return out;
  }
}

export interface Hud {
  root: P;
  draft: P;
  cards: P[];
  round: P;
  count: P;
  rerolls: P;
  grid: P;
  rows: P[];
  cover: P;
}

/** `inner`: the picture class sits on #modIconContainer, as the game's own grid has it, not on the icon. */
function icon(cls: string, name: string, inner = false): P {
  return new P('CitadelModIcon', '', inner ? [] : [cls]).attr('itemname', name).add(new P('Panel', 'modIconContainer', inner ? [cls] : []).add(new P('Panel', 'mod_icon_background').add(new P('Panel', 'mod_icon'), new P('Image', 'ModIconImage'))));
}
function player(local: boolean, hero: number): P {
  const mods = new P('CitadelModsPurchasedPanel', 'mod_universal').add(new P('Panel', 'ModIconsContainer').add(icon('clipSize', 'upgrade_clip_size')));
  return new P('CitadelHudTopBarPlayer', '', local ? ['LocalPlayer'] : []).add(
    new P('Panel', 'HeroImageArea').add(new P('CitadelHeroBadge', 'HeroBadge').attr('heroid', hero)),
    new P('Label', '', ['HeroName'], 'Hero ' + hero),
    new P('Panel', 'PlayerModsContainer').add(mods, new P('CitadelModsPurchasedPanel', 'mod_universal_locked')),
  );
}
function card(i: number, rows: number): P {
  void rows;
  return new P('CitadelItemDraftOption', 'DraftOption' + i, ['DraftOption', 'ModTier2'])
    .at(300 + i * 320, 0, 300, 500)
    .add(new P('Label', 'ItemName'), new P('Image', 'Item'), new P('Image', 'BonusItem1'), new P('Image', 'BonusItem2'), new P('Panel', 'SbProbePlate').add(new P('Label', 'SbProbePlateScore')));
}

/** A HUD in the shape of the game's layouts, with the mod's own panels in the draft. */
export function makeHud(rows: number): Hud {
  const round = new P('Label', '', ['roundTitle'], 'ROUND 1');
  const cards = [1, 2, 3].map((i) => card(i, rows));
  const count = new P('Label', 'CountLabel', [], 'CHOICE 1 OF 3');
  const rerolls = new P('Label', 'ReRollCount', [], '1 Remaining');
  const rowLabels = Array.from({ length: rows }, (_, i) => new P('Label', 'SbProbeRow' + i));
  const cover = new P('Panel', 'SbProbeCover');
  const draft = new P('CitadelItemDraftPanel', 'ItemDraft').add(
    new P('Panel', 'DraftPanelContents').at(0, 200, 1920, 600).add(
      new P('Label', 'DraftTitle', [], 'Select Items'),
      count,
      new P('Panel', 'OptionsContainer').at(0, 80, 1920, 500).add(...cards),
      new P('Panel', 'ReRollPanel').add(new P('Button', 'ReRollButton'), rerolls),
    ),
    cover,
    new P('Panel', 'SbProbePanel').add(
      ...rowLabels,
      new P('Panel', 'SbProbeLazyHolder'),
      new P('Panel', 'SbProbeHidden').add(new P('Label', 'SbProbeEngineLoad'), new P('Label', 'SbProbeEngineOut'), new P('Label', 'SbProbeLocMod', [], '#SBP2_Token'), new P('Label', 'SbProbeLocMod2', [], 'SB probe token 2 read'), new P('Label', 'SbProbeLocGame', [], 'Extended Magazine')),
    ),
  );
  draft.at(0, 0, 1920, 1080);
  const grid = new P('CitadelModsPurchasedPanel', 'ModPurchasedPanelUniversal').add(new P('Panel', 'ModIconsContainer').add(new P('Panel', '', ['ModIconColumn']).add(icon('clipSize', 'upgrade_clip_size'), icon('titanicMagazine', 'upgrade_titanic_magazine', true)), new P('Panel', '', ['ModIconColumn'])));
  const pips = new P('CitadelHudAbilityUpgradePips', 'AbilityUpgradePips').add(
    ...[1, 2, 3].map((i) => new P('Panel', 'AbilityUnlock' + i, i === 1 ? ['hasAbilityUpgrade'] : []).add(new P('Panel', '', ['abilityLevelPip']), new P('Label', '', ['abilityUpgradeCostLabel'], String([1, 2, 5][i - 1])))),
  );
  const shop = new P('CitadelHudHeroShop', 'CitadelHudHeroShop').add(
    new P('Label', '', ['HeroFavoritesHeaderLabel'], "Infernus's Recommended Mods"),
    new P('Panel', 'RecentPurchasesContainer').add(new P('Label', '', ['recentModPurchaseName'], 'Extended Magazine')),
    new P('CitadelShopMod', '', ['owned']).add(new P('Label', '', [], 'Extended Magazine')),
    new P('CitadelShopMod', '').add(new P('Label', '', [], 'Close Quarters')),
  );
  const root = new P('CitadelHud', 'Hud').add(
    new P('Panel', 'TopBar').add(
      new P('Panel', 'StretBrawlContainer').add(round),
      new P('CitadelHudTopBarTeam', 'TeamFriendly').add(new P('Panel', 'PlayersContainer').add(player(false, 80), player(true, 1))),
      new P('CitadelHudTopBarTeam', 'TeamEnemy').add(new P('Panel', 'PlayersContainer').add(player(false, 65), player(false, 3))),
    ),
    new P('Panel', 'LowerLeft').add(
      grid,
      new P('CitadelModsPurchasedPanel', 'ModPurchasedPanelUniversalLocked'),
      new P('Panel', 'AbilitiesContainer').add(pips, ...[1, 2].map((i) => new P('CitadelAbilityIcon', 'Ability' + i).attr('abilityname', 'ability_hero1_' + i).add(new P('Image', 'AbilityImage')))),
      new P('CitadelPlayerLevel', 'PlayerLevel').add(new P('Panel', 'LevelAmount').add(Object.assign(new P('CitadelHeroImage', 'HeroImage').attr('heroid', 1), { heroid: 1 }))),
    ),
    // A second HeroImage somewhere else, and four copies of one place: the walk samples each place once.
    new P('Panel', 'ModifierMessages').add(...[1, 2, 3, 4].map(() => new P('Panel', 'Message').add(new P('CitadelHeroImage', 'HeroImage')))),
    draft,
    shop,
  );
  root.at(0, 0, 1920, 1080);
  return { root, draft, cards, round, count, rerolls, grid, rows: rowLabels, cover };
}

/** Puts three named cards up, the way the game deals a set. */
export function deal(h: Hud, names: string[]): void {
  h.cards.forEach((c, i) => {
    c.FindChildTraverse('ItemName')!.text = names[i];
    for (const s of ['selected', 'dismiss', 'hidden']) c.classes.delete(s);
    c.classes.add('reveal');
  });
}
