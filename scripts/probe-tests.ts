// The probe's test groups: one panel page per group, one report section per group. The probe script gets this list
// at build time (GROUPS), the report reads it to print `not seen` for a test that left no line.

export interface Group {
  id: string;
  /** Page title on the panel and section title in PROBE2.md. */
  title: string;
  /** Requirement numbers of the plan this group answers. */
  req: string;
  /** Test names. A name ending in `*` stands for a family (`event.*` = one test per event name). */
  tests: string[];
}

export const EVENTS = [
  'CitadelItemDraftEnterState',
  'CitadelItemDraftReroll',
  'CitadelItemDraftSkip',
  'CitadelExitItemDraft',
  'CitadelOpenItemDraft',
  'ItemDraftRoundChanged',
  'CitadelItemDraftOptionEnableTooltip',
  'CitadelPurchaseModItem',
  'CitadelShopModIconClickedInPurchasePanel',
  'CitadelQuickbuyItemsChanged',
  'CitadelHeroSelected',
];

export const GROUPS: Group[] = [
  { id: 'run', title: 'run', req: 'R14', tests: ['script', 'sync', 'draft', 'error.*'] },
  {
    id: 'grid',
    title: 'owned: grid',
    req: 'R1',
    tests: ['owned.grid.self', 'owned.grid.locked', 'owned.grid.top.*', 'owned.grid.count', 'owned.grid.tree', 'keys.icon'],
  },
  { id: 'classes', title: 'owned: icon classes', req: 'R2', tests: ['owned.classes.self', 'owned.classes.locked', 'owned.classes.top.*'] },
  { id: 'shop', title: 'owned: shop', req: 'R3', tests: ['owned.shop', 'owned.shop.ownedclass', 'owned.recent', 'walk.types', 'walk.attrs'] },
  { id: 'pick', title: 'owned: pick log', req: 'R4', tests: ['pick'] },
  { id: 'events', title: 'owned: events', req: 'R5', tests: [...EVENTS.map((e) => `event.${e}`), 'events.alt'] },
  {
    id: 'hero',
    title: 'hero',
    req: 'R6',
    tests: ['hero.local', 'hero.route.*', 'hero.friendly.*', 'hero.enemy.*', 'hero.shopheader', 'hero.levelimage', 'keys.player', 'keys.badge', 'keys.heroimage', 'keys.abilityicon'],
  },
  {
    id: 'identity',
    title: 'item identity',
    req: 'R7',
    tests: ['id.card1', 'id.card2', 'id.card3', 'id.card1.tree', 'id.card2.tree', 'id.card3.tree', 'id.localize.mod', 'id.localize.mod2', 'id.localize.game', 'keys.card', 'keys.image'],
  },
  {
    id: 'engine',
    title: 'engine fit',
    req: 'R8, R9',
    tests: ['size.t0', 'size.first', 'size.last', 'size.seen', 'lazy.create', 'lazy.load', 'lazy', 'engine.load', 'engine.run', 'engine.scope', 'engine.typeof', 'keys.dollar'],
  },
  { id: 'draw', title: 'drawing', req: 'R10', tests: ['draw.when', 'draw.hud', 'draw.root', 'draw.card1', 'draw.card2', 'draw.card3', 'draw.plate'] },
  {
    id: 'click',
    title: 'right card, round 1',
    req: 'R11',
    tests: ['click.setup', 'click.place', 'click.over', 'click.activate', 'click.listener', 'click.result', 'click.removed'],
  },
  { id: 'watch', title: 'watch: changes', req: 'match 3', tests: ['state', 'own.change', 'own.pick', 'reroll', 'pipwatch', 'alive', 'job'] },
  { id: 'timing', title: 'rebuild and timing', req: 'R12', tests: ['tag.set', 'tag.card1', 'tag.card2', 'tag.card3', 'tag.reroll', 'time.card1', 'time.card2', 'time.card3'] },
  { id: 'memory', title: 'points, memory', req: 'R13', tests: ['pips.*', 'pips.count', 'mem.top', 'mem.hud', 'mem.loads', 'miss'] },
];

/** Tests that print a line every time something happens (the report lists all of them, not just the last value). */
export const LOG_TESTS = ['state', 'own.change', 'own.pick', 'reroll', 'pipwatch', 'alive', 'job', 'draft', 'sync', 'pick', 'engine.run', 'event.*', 'click.over', 'click.activate', 'click.listener', 'click.result', 'click.removed', 'time.card1', 'time.card2', 'time.card3', 'tag.reroll', 'error.*'];

export function matches(pattern: string, test: string): boolean {
  return pattern.endsWith('*') ? test.startsWith(pattern.slice(0, -1)) : pattern === test;
}

/** A per-draft snapshot line: `snap.d<n>.<test>` repeats a test's value, `snap.d<n>` closes the draft's snapshot. */
export function snapOf(test: string): { draft: number; test: string } | null {
  const m = /^snap\.d(\d+)(?:\.(.+))?$/.exec(test);
  return m ? { draft: Number(m[1]), test: m[2] ?? '' } : null;
}

export function groupOf(test: string): Group | undefined {
  return GROUPS.find((g) => g.tests.some((t) => matches(t, test)));
}

/** Label rows on the probe panel, and characters a row holds at 16 px. */
export const ROWS = 34;
