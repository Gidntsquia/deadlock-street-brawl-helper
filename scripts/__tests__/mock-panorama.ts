// A small stand-in for Panorama: panels, `$`, a clock the test moves, so the built scripts run in Node.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { parseXml } from '../compile.ts';
import { ROOT } from '../lib.ts';

export class P {
  id: string;
  paneltype: string;
  text = '';
  style: Record<string, string> = {};
  hittest = true;
  visible = true;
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
  /** The mouse is over the panel (the test sets it). */
  hover = false;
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
  BHasHoverStyle(): boolean {
    return this.hover;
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
      Localize: (t: string, p?: P) => (p instanceof P && p.attrs.has('modname') ? String(p.attrs.get('modname')) : t),
    };
  }
  /** The right-card click tests are off in the shipped probe; the unit tests of that code turn them on here. */
  clickTests = true;
  /** Runs a script the way a layout include would: in its own scope, with this panel as the context. */
  run(js: string, ctx: P, dollar: Record<string, unknown> = this.dollar(ctx), globals: Record<string, unknown> = {}): vm.Context {
    // The script's clock is the test's clock: Date.now() and new Date(t) both work, as in the game.
    const world = this;
    class Clock extends Date {
      static now(): number {
        return world.clock;
      }
    }
    const sandbox = vm.createContext({ ...globals, $: dollar, Date: Clock, ...(this.clickTests ? { SBP2_CLICK_TESTS: true } : {}) });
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
      const m = /^SBH (\S+) (\d+)\/(\d+): (.*)$/.exec(l);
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
  rerollPanel: P;
  grid: P;
  icons: P[];
  local: P;
  /** AbilityUnlock containers, `pips[ability][tier - 1]`. */
  pips: P[][];
}

interface El {
  tag: string;
  attrs: [string, string][];
  children: El[];
}
function fromXml(el: El): P {
  const a = new Map(el.attrs);
  const p = new P(el.tag, a.get('id') ?? '', (a.get('class') ?? '').split(' ').filter(Boolean), a.get('text') ?? '');
  if (a.get('hittest') === 'false') p.hittest = false;
  p.add(...el.children.map(fromXml));
  return p;
}
function player(local: boolean, hero: number): P {
  const badge = Object.assign(new P('CitadelHeroBadge', 'HeroBadge'), { heroid: hero });
  return new P('CitadelHudTopBarPlayer', '', local ? ['LocalPlayer'] : []).add(new P('Panel', 'HeroImageArea').add(badge));
}
/** One slot of the owned grid: `cls` on #modIconContainer, the tier on the tier label. */
export function setIcon(icon: P, on: { cls?: string; type?: string; tier?: number; active?: boolean; enhanced?: boolean; modname?: string } | null): void {
  icon.classes.clear();
  const box = icon.FindChildTraverse('modIconContainer')!;
  const tier = icon.FindChildTraverse('TierLabel')!;
  box.classes.clear();
  tier.classes.clear();
  icon.attrs.delete('modname');
  if (!on) return;
  icon.classes.add('hasAbility');
  if (on.type) icon.classes.add(on.type);
  if (on.active) icon.classes.add('isActiveItem');
  if (on.enhanced) icon.classes.add('isEnhanced');
  box.classes.add(on.cls || 'item_passive');
  if (on.tier) tier.classes.add('ModTierLevel' + on.tier);
  if (on.modname) icon.attrs.set('modname', on.modname);
}

/** A HUD in the shape the probe confirmed, with the mod's own panels (src/layout/draft.xml) in the draft. */
export function makeHud(hero = 1, enemies = [2, 3, 4, 6]): Hud {
  const round = new P('Label', '', ['roundTitle'], 'ROUND 1');
  const cards = [1, 2, 3].map((i) =>
    new P('CitadelItemDraftOption', 'DraftOption' + i, ['DraftOption', 'hidden'])
      .at([334, 760, 1186][i - 1], i === 2 ? 229 : 475, 400, 400)
      .add(new P('Label', 'ItemName'), new P('Image', 'Item')),
  );
  const count = new P('Label', 'CountLabel', [], 'CHOICE 1 OF 3');
  const rerolls = new P('Label', 'ReRollCount', [], '1 Re-Roll Remaining');
  const rerollPanel = new P('Panel', 'ReRollPanel').at(760, 900, 400, 100).add(new P('Panel', 'ReRollDescArea').at(0, 0, 400, 100).add(new P('Button', 'ReRollButton').at(100, 20, 200, 60), rerolls));
  const ours = parseXml(readFileSync(join(ROOT, 'src', 'layout', 'draft.xml'), 'utf8').trim()).map(fromXml);
  const draft = new P('CitadelItemDraftPanel', 'ItemDraft').at(0, 0, 1920, 1080).add(count, new P('Panel', 'OptionsContainer').at(0, 0, 1920, 1080).add(...cards), rerollPanel, ...ours);
  const icons = Array.from({ length: 15 }, (_, i) =>
    new P('CitadelModIcon', 'ModIcon' + i).add(new P('Panel', 'modIconContainer').add(new P('Panel', 'TierContainer').add(new P('Label', 'TierLabel', ['mod_tier_label'])))),
  );
  const grid = new P('CitadelModsPurchasedPanel', 'ModPurchasedPanelUniversal').add(
    new P('Panel', 'ModIconsContainer').add(...[0, 1, 2].map((c) => new P('Panel', '', ['ModIconColumn']).add(...icons.slice(c * 5, c * 5 + 5)))),
  );
  const pips = [1, 2, 3, 4].map(() => [1, 2, 3].map((t) => new P('Panel', 'AbilityUnlock' + t, ['abilityUpgradeContainer'])
        .at(0, (3 - t) * 35, 60, 32)
        .add(new P('Panel', '', ['upgradeReadyFlash']), new P('Panel', '', ['pipAndCostContainer']).add(new P('Panel', '', ['abilityLevelPip']), new P('Label', '', ['abilityUpgradeCostLabel'], String([1, 2, 5][t - 1]))))));
  // as in the game: a first set of slot_signature_N with no pips (the ability icons), then the buttons that hold them
  const abilities = new P('Panel', 'abilities').at(700, 900, 520, 180).add(
    new P('Panel', 'AbilitiesContainer').add(...[1, 2, 3, 4].map((a) => new P('CitadelAbilityIcon', 'slot_signature_' + a))),
    new P('Panel', 'hud_abilities').add(
      ...pips.map((three, a) => new P('Panel', 'slot_signature_' + (a + 1)).at(a * 70, 0, 60, 180).add(new P('Panel', 'AbilityButton').add(new P('Panel', 'AbilityUpgradePips').at(0, 0, 60, 105).add(...three)))),
    ),
  );
  const local = player(true, hero);
  const root = new P('CitadelHud', 'Hud').at(0, 0, 1920, 1080).add(
    new P('Panel', 'TopBar').add(
      new P('Panel', 'StretBrawlContainer').add(round),
      new P('CitadelHudTopBarTeam', 'TeamFriendly').add(new P('Panel', 'PlayersContainer').add(player(false, 80), local)),
      new P('CitadelHudTopBarTeam', 'TeamEnemy').add(new P('Panel', 'PlayersContainer').add(...enemies.map((e) => player(false, e)))),
    ),
    grid,
    abilities,
    draft,
  );
  return { root, draft, cards, round, count, rerolls, rerollPanel, grid, icons, local, pips };
}

/** Shows the cards: `reveal` on all three, or on the first `n`. */
export function reveal(h: Hud, n = 3): void {
  h.cards.slice(0, n).forEach((c) => {
    c.classes.delete('hidden');
    c.classes.add('reveal');
  });
}

/** Sets three names at once on hidden cards, the way the game deals a set. `reveal(h)` then shows them. */
export function deal(h: Hud, names: string[], enhanced: boolean[] = []): void {
  h.cards.forEach((c, i) => {
    c.FindChildTraverse('ItemName')!.text = names[i];
    for (const s of ['selected', 'dismiss', 'reveal']) c.classes.delete(s);
    c.classes.add('hidden');
    if (enhanced[i]) c.classes.add('isEnhanced');
    else c.classes.delete('isEnhanced');
  });
}
