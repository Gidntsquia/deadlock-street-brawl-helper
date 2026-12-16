import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatSigned } from '@app/src/brawl/breakdown';
import { rerollLines, tipLines } from '../../src/draft/core/plate-text.ts';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { fullData, type FullData } from '../build/bundle-data.ts';
import { ROOT } from '../paths.ts';
import { cardKey, gameFactsOf, type GameFacts, NEW, proofKey, readDrafts, readsOf, readWindows, rng, rowsOf, type SetRow } from '../train/sets.ts';
import { savedChoices, type Choice } from './choices.ts';
import { parseLog } from './log.ts';
import { replayCall } from './replay.ts';

const LOGS = join(ROOT, 'logs');
const HEROES = { logged: 1, replayed: 12 };
const SHUFFLE_SEED = 1;
const TIER_SPREAD_MAX = 1;
type Game = ReturnType<typeof gameFactsOf>;
const FRESH_EACH = 10;
const PAGE_LOGGED = [
  'console-2026-12-08-1921.log 4',
  'console-2026-12-08-1921.log 7',
  'console-2026-12-08-1921.log 10',
  'console-2026-12-08-2005.log 28',
  'console-2026-12-08-2005.log 32',
];
const PAGE_SETS: [number, number, number, string][] = [
  [153752259, 1, 2, 'Spirit Lifesteal'],
  [154184716, 2, 2, 'Express Shot'],
  [153752259, 3, 3, 'Magic Carpet'],
  [153752259, 4, 2, 'Spirit Snatch'],
  [153752259, 5, 2, 'Crushing Fists'],
];

export interface Shown {
  source: string;
  reads: Reads;
  did: string;
  row?: string;
}
interface Share {
  offered: number;
  kept: number;
}
export interface Facts {
  full: FullData;
  g: Game;
  shares: Map<string, Share>;
}

const ofChoice = (c: Choice): Shown => ({
  source: `the user's own draft, ${c.log} draft ${c.draft}, mod ${c.version}`,
  reads: c.reads,
  did: `the user: ${c.did}`,
});
function ofRow(r: SetRow, g: GameFacts): Shown | null {
  const reads = readsOf(r, g);
  const did = r.rer === 'yes' ? 're-rolled' : r.kept === null ? 'not known' : `kept ${g.name(r.kept)}`;
  return (
    reads && {
      source: `a set dealt to a high-elo player, match ${r.m}`,
      reads,
      did: `the player: ${did}`,
      row: proofKey(r),
    }
  );
}

function loggedOf(hero: number): { page: Shown[]; rest: Shown[] } {
  const named = (c: Choice): boolean => c.reads.cards.every((card) => (card.bonus ?? []).every((b) => b.name));
  const mine = savedChoices(LOGS, parseLog).filter((c) => c.reads.hero === hero && named(c));
  const onPage = (c: Choice): boolean => PAGE_LOGGED.includes(`${c.log} ${c.draft}`);
  return { page: mine.filter(onPage).map(ofChoice), rest: mine.filter((c) => !onPage(c)).map(ofChoice) };
}

export function replayedOf(hero: number, g: Game): { page: Shown[]; rest: Shown[] } {
  const drafts = readDrafts(NEW);
  const rows = drafts.flatMap((d) => rowsOf(d, g)).filter((r) => r.hero === hero);
  const dropped = drafts
    .filter((d) => PAGE_SETS.some(([m]) => m === d.m))
    .map((d) => ({ ...d, players: d.players.map((p) => ({ ...p, sets: p.sets.map((x) => ({ ...x, bad: undefined })) })) }))
    .flatMap((d) => rowsOf(d, g))
    .filter((r) => r.hero === hero);
  const pageAt = (r: SetRow): number =>
    PAGE_SETS.findIndex(([m, round, choice, first]) => r.m === m && r.round === round && r.choice === choice && g.name(r.cards[0].id) === first);
  const kept = (k: number): Shown | null => {
    const r = rows.find((x) => pageAt(x) === k);
    return r ? ofRow(r, g) : null;
  };
  const lost = (k: number): Shown | null => {
    const r = dropped.find((x) => pageAt(x) === k);
    const s = r ? ofRow(r, g) : null;
    if (!r || !s) return null;
    const tiers = r.cards.map((c) => g.tier(c.id));
    const cards = s.reads.cards.map((c, k) =>
      Math.max(...tiers) - tiers[k] > TIER_SPREAD_MAX
        ? { name: `Card not read (the replay holds its bonus item, ${c.name}, in this slot)`, enhanced: false }
        : c,
    );
    return {
      ...s,
      reads: { ...s.reads, cards },
      source: `${s.source}; the replay holds a bonus item where one card was, so that card is not read and the call is the one the mod makes with an unread card, among the cards it read`,
    };
  };
  const page = PAGE_SETS.map((_, k) => kept(k) ?? lost(k)).filter((x): x is Shown => !!x);
  const rest = rows.filter((r) => pageAt(r) < 0);
  const next = rng(SHUFFLE_SEED);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const shown = (list: SetRow[]): Shown[] => list.map((r) => ofRow(r, g)).filter((s): s is Shown => !!s);
  return { page, rest: shown(rest) };
}

export function draftLists(g: Game): { page: Shown[]; fresh: (from: number) => Shown[]; rest: { logged: Shown[]; replayed: Shown[] } } {
  const logged = loggedOf(HEROES.logged);
  const replayed = replayedOf(HEROES.replayed, g);
  return {
    page: [...logged.page, ...replayed.page],
    fresh: (from) => [...logged.rest.slice(from, from + FRESH_EACH), ...replayed.rest.slice(from, from + FRESH_EACH)],
    rest: { logged: logged.rest, replayed: replayed.rest },
  };
}

function sharesOf(g: GameFacts): Map<string, Share> {
  const out = new Map<string, Share>();
  const add = (key: string, kept: boolean): void => {
    const s = out.get(key) ?? { offered: 0, kept: 0 };
    s.offered++;
    if (kept) s.kept++;
    out.set(key, s);
  };
  for (const r of readWindows().fit.flatMap((d) => rowsOf(d, g)))
    for (const c of r.cards) {
      add(`${r.hero}|${cardKey(c)}`, r.kept === c.id);
      add(cardKey(c), r.kept === c.id);
    }
  return out;
}
export function factsOf(): Facts {
  const full = fullData();
  const g = gameFactsOf(full);
  return { full, g, shares: sharesOf(g) };
}

const shareText = (s: Share | undefined, where: string): string =>
  s ? `${where} in ${s.kept} of ${s.offered} sets that offered it (${Math.round((100 * s.kept) / s.offered)}%)` : `${where} in 0 of 0 sets that offered it`;

function marginOf(call: Call): string {
  const scored = call.plates.filter((p) => p.score !== null).sort((a, b) => (b.score as number) - (a.score as number));
  if (scored.length < 2) return 'not known, a card is unread';
  const gap = Math.round(((scored[0].score as number) - (scored[1].score as number)) * 100);
  return `${scored[0].name} over ${scored[1].name} by ${formatSigned(gap)} win value`;
}

const UNREAD = 'A card is not read: the mod marks it ? and the call is the best of the cards it read; no re-roll is called on a set it cannot read in full';
function callLines(call: Call | null, allRead: boolean): string[] {
  const reroll = call ? rerollLines(call) : [];
  return [
    `Call: ${call ? call.call : 'none'}${call?.tie ? ` (close call with ${call.plates[call.tie - 1].name})` : ''}`,
    `Highest win value: ${call ? marginOf(call) : 'none'}`,
    allRead ? `Re-roll numbers: ${reroll.length ? reroll.slice(1).join('; ') : 'none, no re-roll is left'}` : UNREAD,
  ];
}

const bonusText = (names: string[]): string => (names.length ? ` | comes with the bonus item ${names.join(', ')}` : '');

export function draftText(title: string, s: Shown, call: Call | null, f: Facts): string {
  const { reads } = s;
  const heroName = (id: number): string => f.full.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`;
  const item = (name: string): FullData['items'][number] | undefined => f.full.items.find((i) => i.name === name);
  const lines = [
    `${title}: ${heroName(reads.hero)}, round ${reads.round}, set ${reads.choice} of 3, re-rolls left: ${reads.rerolls ?? 'not known'}`,
    `Source: ${s.source}`,
    `Enemy heroes: ${reads.enemies.map(heroName).join(', ') || 'not known'}`,
    `Items owned: ${reads.owned.map((id) => f.g.name(id) ?? `item ${id}`).join(', ') || 'none'}`,
    '',
  ];
  reads.cards.forEach((c, k) => {
    const it = item(c.name);
    const plate = call?.plates[k];
    const key = it ? cardKey({ id: it.id, enhanced: c.enhanced }) : '';
    lines.push(
      `Card ${k + 1}: ${c.name} | ${c.enhanced ? 'Enhanced' : 'not Enhanced'} | tier ${it?.item_tier ?? '?'} | cost ${it?.cost ?? '?'} | slot ${it?.item_slot_type ?? '?'}${bonusText(c.bonus?.map((b) => b.name).filter((n) => n) ?? [])}`,
      `  hover box: ${plate ? tipLines(plate).join('; ') : 'none'}`,
      `  plate: letter ${plate?.grade ?? '?'}, sign ${plate?.sign ?? '?'}`,
      `  strong players kept it: ${shareText(f.shares.get(`${reads.hero}|${key}`), 'on this hero')}; ${shareText(f.shares.get(key), 'on any hero')}`,
    );
  });
  lines.push(
    '',
    ...callLines(
      call,
      reads.cards.every((c) => item(c.name)),
    ),
    `What was done, ${s.did}`,
  );
  return lines.join('\n') + '\n';
}

function writeAll(dir: string, list: Shown[], f: Facts, label: string): void {
  mkdirSync(dir, { recursive: true });
  list.forEach((s, k) => {
    const file = `${label.toLowerCase().replace(' ', '-')}-${String(k + 1).padStart(2, '0')}.txt`;
    writeFileSync(join(dir, file), draftText(`${label} ${k + 1} of ${list.length}`, s, replayCall(s.reads), f));
  });
}

function main(): void {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: npx tsx scripts/report/judged-drafts.ts <dir>');
  const f = factsOf();
  const lists = draftLists(f.g);
  writeAll(dir, lists.page, f, 'Example');
  writeAll(join(dir, 'fresh'), lists.fresh(0), f, 'Fresh draft');
  console.log(`${lists.page.length} drafts in ${dir}, ${lists.fresh(0).length} in ${join(dir, 'fresh')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
