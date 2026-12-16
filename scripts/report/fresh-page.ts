import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rerollLines, tipLines } from '../../src/draft/core/plate-text.ts';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { ROOT, VERSION } from '../paths.ts';
import { proofRows } from '../train/calls-proof.ts';
import { NAMED_CALLS, type NamedFile } from '../train/named.ts';
import type { Packed } from '../train/proof-stats.ts';
import { esc, page, plateHtml, tipHtml } from './boxes-html.ts';
import { cardNames, type OldCall } from './choices.ts';
import { draftLists, factsOf, replayedOf, type Facts, type Shown } from './judged-drafts.ts';
import { replayCall } from './replay.ts';

const EACH = 5;
const INTRO =
  'Win value: the gain in round-win chance over the rounds left. Pick value: how strongly strong players keep the card, against the most kept card of the set. The take is the card with the highest pick value among those not behind on win value. The call is a re-roll when a fresh set is expected to bring a more kept card by more than the keep value, never when the best card is ++ or +++, and on any gain above 0 when no card is ++ or +++.';
const DEALT = 'sets dealt to high-elo players';
const AVERAGE_BONUS = 'Bonus, average';
const SHOWN_SETS = join(ROOT, 'data', 'shown-sets.json');
const BEFORE = join(ROOT, 'data', 'calls-before.json');

interface ShownSet {
  on: string;
  source: string;
  hero: number;
  round: number;
  set: number;
  cards: string[];
}
interface Before {
  code: string;
  calls: (Packed | null)[];
  drafts: Record<string, OldCall | undefined>;
}
interface Kind {
  hero: string;
  what: string;
  list: Shown[];
}
interface Drawn {
  s: Shown;
  call: Call;
  head: string;
}

const sourceOf = (s: Shown): string => /console-\S+ draft \d+|match \d+/.exec(s.source)?.[0] ?? s.source;
const sameCards = (e: { hero: number; round: number; set: number; cards: string[] }, r: Reads): boolean =>
  e.hero === r.hero && e.round === r.round && e.set === r.choice && e.cards.join('|') === r.cards.map((c) => c.name).join('|');
const setOf = (s: Shown, on: string): ShownSet => ({
  on,
  source: sourceOf(s),
  hero: s.reads.hero,
  round: s.reads.round,
  set: s.reads.choice,
  cards: s.reads.cards.map((c) => c.name),
});

function callBefore(f: Facts): (s: Shown, now: Call) => string | null {
  const before = JSON.parse(readFileSync(BEFORE, 'utf8')) as Before;
  const at = new Map(proofRows(f.g).keys.map((k, i) => [k, i]));
  return (s, now) => {
    const { reads } = s;
    const logged = /^(console-\S+) draft (\d+)$/.exec(sourceOf(s));
    if (logged) return before.drafts[[logged[1], logged[2], reads.round, reads.choice, reads.rerolls, cardNames(reads)].join('|')]?.call ?? null;
    const packed = before.calls[at.get(s.row ?? '') ?? -1];
    if (!packed) return null;
    if (packed[2]) return 're-roll';
    const takes = packed[0].map((k) => `take ${reads.cards[k].name}`);
    return takes.includes(now.call) ? now.call : takes[0];
  };
}

function draftHtml(d: Drawn, n: number, f: Facts): string {
  const { reads } = d.s;
  const { call } = d;
  const hero = (id: number): string => f.full.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`;
  const owned = reads.owned.map((id) => `${f.g.name(id) ?? `item ${id}`}${(reads.ownedEnhanced ?? []).includes(id) ? ' (enhanced)' : ''}`);
  const cards = call.plates
    .map((p, k) => {
      const bonus = (reads.cards[k]?.bonus ?? []).map((b) => b.name).filter((x) => x);
      const name = `${esc(p.name)}${p.enhanced ? ', enhanced' : ''}${bonus.length ? `, comes with the bonus item ${esc(bonus.join(', '))}` : ''}`;
      return `<div class="card"><div class="name">${name}</div>${plateHtml(p, k)} ${tipHtml(tipLines(p))}</div>`;
    })
    .join('');
  const box = rerollLines(call);
  const reroll = call.reroll
    ? `<div class="card"><div class="plate reroll"><b>RE-ROLL THIS SET</b></div> ${tipHtml(box)}</div>`
    : box.length
      ? `<div class="card">${tipHtml(box)}</div>`
      : '';
  const close = call.tie ? `, close call with ${esc(call.plates[call.tie - 1].name)}` : '';
  return `<h2>${n}. ${esc(hero(reads.hero))}, round ${reads.round}, set ${reads.choice} of 3</h2>
${d.head ? `<p><b>${esc(d.head)}.</b></p>` : ''}<p class="small">${esc(d.s.source)}. Re-rolls left: ${reads.rerolls ?? 'not known'}.</p>
<p>Owned items: ${esc(owned.join(', ') || 'none')}.</p>
<p>Enemies: ${esc(reads.enemies.map(hero).join(', ') || 'not known')}.</p>
<p><b>Call: ${esc(call.call)}${close}.</b></p>
${cards}${reroll}`;
}

function kindsOf(f: Facts, heroes: string[]): Kind[] {
  if (!heroes.length) {
    const { rest } = draftLists(f.g);
    return [
      { hero: 'Infernus', what: 'drafts of your logs', list: rest.logged },
      { hero: 'Kelvin', what: DEALT, list: rest.replayed },
    ];
  }
  return heroes.map((name) => {
    const hero = f.full.heroes.find((h) => h.name.toLowerCase() === name.toLowerCase());
    if (!hero) throw new Error(`no hero named ${name}`);
    return { hero: hero.name, what: DEALT, list: replayedOf(hero.id, f.g).rest };
  });
}

function unseenOf(f: Facts, kinds: Kind[], earlier: ShownSet[]): Drawn[][] {
  const was = callBefore(f);
  const code = (JSON.parse(readFileSync(BEFORE, 'utf8')) as Before).code;
  const named = (JSON.parse(readFileSync(NAMED_CALLS, 'utf8')) as NamedFile).calls.map((c) => c.reads);
  const shown = (s: Shown): boolean =>
    earlier.some((e) => (e.source === sourceOf(s) && e.round === s.reads.round && e.set === s.reads.choice) || sameCards(e, s.reads)) ||
    named.some((r) => sameCards({ hero: r.hero, round: r.round, set: r.choice, cards: r.cards.map((c) => c.name) }, s.reads));
  return kinds.map(({ list }) =>
    list
      .filter((s) => !shown(s))
      .flatMap((s): Drawn[] => {
        const call = replayCall(s.reads);
        if (!call || call.plates.some((p) => tipLines(p).some((l) => l.startsWith(AVERAGE_BONUS)))) return [];
        const earlierCall = was(s, call);
        const differs = earlierCall !== null && earlierCall !== call.call;
        return [{ s, call, head: call.reroll ? 'Re-roll call' : differs ? `Call differs from ${code}, which called ${earlierCall}` : '' }];
      }),
  );
}

const listed = (parts: string[]): string => parts.join(', then ');

export function freshPage(heroes: string[]): void {
  const f = factsOf();
  const kinds = kindsOf(f, heroes);
  const tag = heroes.map((h) => h.toLowerCase());
  const here = `the ${VERSION} ${heroes.length ? kinds.map((k) => k.hero).join(' and ') : 'fresh'} page`;
  const earlier = (JSON.parse(readFileSync(SHOWN_SETS, 'utf8')) as { sets: ShownSet[] }).sets.filter((e) => e.on !== here);
  const left = unseenOf(f, kinds, earlier);
  const plain = left.map((list) => list.slice(0, EACH));
  const cases = left.map((list) => list.slice(EACH).filter((d) => d.head));
  const second = left.map((list, k) => {
    const found = cases[k].slice(0, EACH);
    return [...found, ...list.slice(EACH).filter((d) => !d.head)].slice(0, EACH);
  });
  const short = cases.flatMap((c, k) =>
    c.length < EACH
      ? [`Only ${c.length} re-roll cases were found among the unseen ${kinds[k].hero} drafts, so the next unseen ${kinds[k].hero} drafts fill the places.`]
      : [],
  );
  const drawn = [...plain.flat(), ...second.flat()];
  const firstCase = plain.flat().length + 1;
  const body = `<h1>${VERSION} on ${drawn.length} drafts shown on no earlier page</h1>
<p>Drafts 1 to ${firstCase - 1} are ${listed(kinds.map((k, i) => `${plain[i].length} ${k.hero} ${k.what}`))}, in the order they come. Drafts ${firstCase} to ${drawn.length} are re-roll cases, ${listed(kinds.map((k, i) => `${second[i].length} ${k.hero}`))}: drafts where the mod calls re-roll, or where its call differs from the last release's. None is a named call and none was on an earlier page. A draft with a bonus item whose name is not known is left off. ${esc(short.join(' '))}</p>
<p class="small">${esc(INTRO)}</p>
${drawn.map((d, k) => draftHtml(d, k + 1, f)).join('\n')}`;
  const dir = join(ROOT, 'report', ['fresh', VERSION.split('.').join(''), ...tag].join('-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), page(`${VERSION} on fresh drafts`, body));
  writeFileSync(SHOWN_SETS, `${JSON.stringify({ sets: [...earlier, ...drawn.map((d) => setOf(d.s, here))] }, null, 1)}\n`);
  console.log(
    `${join(dir, 'index.html')}: ${drawn.length} drafts; ${kinds.map((k, i) => `${k.hero}: ${left[i].length} unseen, ${cases[i].length} re-roll cases`).join('; ')}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) freshPage(process.argv.slice(2));
