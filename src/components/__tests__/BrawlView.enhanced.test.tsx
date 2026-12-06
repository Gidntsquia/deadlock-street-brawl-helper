// @vitest-environment jsdom
// A late ENHANCED mark (the box fades in after the name, so the worker re-accepts the same three items with the flag):
// the overlay must be sent the new ranking, not keep the plates it froze for the plain set. s2 d006 of the OBS recording
// (Ricochet / Healing Tempo / Transcendent Cooldown, Infernus round 5) stayed on Ricochet because the page sent the
// re-accepted set with the old ranking and then held it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { Ability, Hero, Item } from '../../types';
import type { OverlayState } from '../../brawl/draw';
import { adviseDraft, baseScores, roundTiers } from '../../brawl/engine';

const root = path.resolve(__dirname, '../../../public/data/');
const readJson = (rel: string) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

vi.mock('../../data/load', () => ({
  j: (rel: string) => Promise.resolve(rel === 'brawl-icons.json' ? {} : readJson(rel)),
  img: (p?: string) => p,
}));

const sent: OverlayState[] = [];
(window as unknown as { brawlAPI: unknown }).brawlAPI = {
  isElectron: true,
  getGameRect: () => Promise.resolve({ x: 0, y: 0, width: 1920, height: 1080 }),
  onGameRect: () => () => {},
  getCaptureState: () => Promise.resolve({ wanted: true, probe: false }),
  onLoadingName: () => () => {},
  onCaptureState: () => () => {},
  captureIdle: () => {},
  sendOverlayState: (s: OverlayState) => sent.push(s),
  onOverlayState: () => () => {},
  onCaptureDenied: () => () => {},
  onTestMode: () => () => {},
  getTestMode: () => Promise.resolve({ on: false, frame: '', frames: [], message: null }),
  getPlatformWarning: () => Promise.resolve(null),
  getProblem: () => Promise.resolve(null),
  readText: () => Promise.resolve({ text: '', ms: 0 }),
  getReaderState: () => Promise.resolve('ready'),
  onReaderState: () => () => {},
  onProblem: () => () => {},
};

const listeners: ((e: MessageEvent) => void)[] = [];
(globalThis as unknown as { Worker: unknown }).Worker = class {
  postMessage() {}
  terminate() {}
  addEventListener(_t: string, cb: (e: MessageEvent) => void) {
    listeners.push(cb);
  }
  removeEventListener(_t: string, cb: (e: MessageEvent) => void) {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  }
};
HTMLMediaElement.prototype.play = () => Promise.resolve();
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = {
  getDisplayMedia: () =>
    Promise.resolve({
      getTracks: () => [],
      getVideoTracks: () => [{ addEventListener() {}, stop() {}, applyConstraints: () => Promise.resolve() }],
    }),
};

const { BrawlView } = await import('../BrawlView');
afterEach(cleanup);

const heroes = readJson('heroes.json') as Hero[];
const items = readJson('items.json') as Item[];
const abilities = readJson('abilities.json') as Ability[];
const id = (name: string) => items.find((i) => i.name === name && !i.disabled)!.id;
const set = ['Ricochet', 'Healing Tempo', 'Spirit Burn'].map(id);
const tc = id('Spirit Burn');

const read = (itemId: number, enhanced: boolean) => ({
  card: 'c',
  match: { score: 1 },
  present: true,
  itemId,
  tier: 4,
  rare: false,
  enhanced,
});
const send = (data: object) => act(() => listeners.forEach((l) => l({ data } as MessageEvent)));
const accept = (enhancedTc: boolean) =>
  send({
    type: 'result',
    shop: true,
    round: 5,
    choice: 1,
    reads: set.map((i) => read(i, enhancedTc && i === tc)),
    key: set.map((i) => `${i}${enhancedTc && i === tc ? '+' : ''}`).join(','),
    accepted: true,
    live: true,
    picked: null,
    spent: false,
    meta: { round: 5, choice: 1, bar: { left: [], right: [] }, self: 1, rerollsRemaining: 1 },
    inventory: null,
    ms: 5,
  });
const lastDraft = () => [...sent].reverse().find((s) => s.draft && s.reads.length);

describe('BrawlView with a late ENHANCED mark', () => {
  it('sends the overlay the re-ranked set once the mark shows up after the accept', async () => {
    localStorage.setItem('brawl.firstRunDone', 'true');
    render(
      <BrawlView
        hero={heroes.find((h) => h.id === 1)!}
        heroes={heroes}
        items={items}
        abilities={abilities}
        onHero={() => {}}
      />,
    );
    await waitFor(() => expect(listeners.length).toBeGreaterThanOrEqual(2));
    accept(false);
    await waitFor(() => expect(lastDraft()?.bestId).toBe(id('Ricochet')));
    accept(true);
    await waitFor(() => expect(lastDraft()?.bestId).toBe(tc));
    const s = lastDraft()!;
    expect(s.advice?.ranked[0]).toMatchObject({ itemId: tc, enhanced: true });
    expect(s.reads.find((r) => r.itemId === tc)?.enhanced).toBe(true);
    // 0.7.0: every card's tooltip rows sum to its score; the Enhanced row is the plate's `Enhanced +n` and says
    // where the bonus comes from
    for (const card of s.advice!.ranked) {
      expect(card.rows.reduce((a, r) => a + r.cents, 0)).toBe(Math.round(card.score * 100));
      const row = card.rows.find((r) => r.label === 'Enhanced');
      if (!card.enhanced) {
        expect(row).toBeUndefined();
        expect(card.enhancedBonus).toBe(0);
        continue;
      }
      expect(card.enhancedBonus).toBeGreaterThan(0);
      expect(row!.cents).toBe(Math.round(card.enhancedBonus * 100));
      expect(row!.note).toMatch(/^(measured|floor|default)/);
    }
  });
});

describe('BrawlView re-roll call (0.7.0: never without a token)', () => {
  it('draws no RE-ROLL while the caption is unread or reads 0, and calls it once the caption reads 1', async () => {
    localStorage.setItem('brawl.firstRunDone', 'true');
    sent.length = 0;
    const hero = heroes.find((h) => h.id === 1)!;
    const input = {
      hero,
      abilities,
      items,
      analytics: readJson('analytics/brawl/1.json'),
      config: readJson('brawl-config.json'),
    };
    const bases = baseScores(input);
    /** The three weakest cards a choice can offer: a set the engine re-rolls when it may. */
    const weakSet = (choice: number) => {
      const tier = roundTiers(input, 2)[choice - 1]!.normal;
      const ids = [...bases.values()]
        .filter((b) => b.item.item_tier === tier)
        .sort((x, y) => x.base - y.base)
        .slice(0, 3)
        .map((b) => b.item.id);
      const sets: { itemId: number }[][] = [[], [], []];
      sets[choice - 1] = ids.map((itemId) => ({ itemId }));
      // the engine would re-roll this set with a re-roll in hand
      expect(adviseDraft(input, { round: 2, owned: [], enemies: [], sets, rerollsLeft: 1 }).reroll).not.toBeNull();
      return { ids, tier, key: ids.join(',') };
    };
    const one = weakSet(1),
      two = weakSet(2);
    expect(two.key).not.toBe(one.key);
    render(<BrawlView hero={hero} heroes={heroes} items={items} abilities={abilities} onHero={() => {}} />);
    await waitFor(() => expect(listeners.length).toBeGreaterThanOrEqual(2));
    const result = (set: typeof one, rerollsRemaining: number, choice: number) =>
      send({
        type: 'result',
        shop: true,
        round: 2,
        choice,
        reads: set.ids.map((i) => ({ ...read(i, false), tier: set.tier })),
        key: set.key,
        accepted: true,
        live: true,
        picked: null,
        spent: false,
        meta: { round: 2, choice, bar: { left: [], right: [] }, self: 1, rerollsRemaining },
        inventory: null,
        ms: 5,
      });
    const last = () => [...sent].reverse().find((s) => s.draft && s.reads.length && s.advice?.choice !== undefined);
    // caption unread (-1): the best card is marked
    result(one, -1, 1);
    await waitFor(() => expect(last()?.bestId).toBeTruthy());
    expect(last()!.reroll).toBe(false);
    expect(sent.some((s) => s.reroll)).toBe(false);
    // the caption read lands for this set: 1 left, so now the call is made
    send({ type: 'rerolls', rerollsRemaining: 1, forKey: one.key });
    await waitFor(() => expect(last()?.reroll).toBe(true));
    expect(last()!.bestId).toBeNull();
    // the next set's caption reads 0: no call, the best card is marked
    const before = sent.length;
    result(two, 0, 2);
    await waitFor(() => expect(sent.length).toBeGreaterThan(before));
    await waitFor(() => expect(last()?.advice?.choice).toBe(2));
    await waitFor(() => expect(last()?.bestId).toBeTruthy());
    expect(sent.slice(before).some((s) => s.reroll)).toBe(false);
  });
});
