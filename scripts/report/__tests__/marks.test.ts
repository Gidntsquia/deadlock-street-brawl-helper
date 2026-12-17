import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLog } from '../log.ts';
import { markExtras } from '../marks.ts';

const line = (kind: string, value: object): string => `12/16 18:20:00 [PanoramaScript] SBH ${kind} 1/1: ${JSON.stringify(value)}`;
const draft = (n: number, bonus: string) => ({
  draft: n,
  hero: 85,
  round: 2,
  choice: 1,
  cards: [
    { name: 'Leech', enhanced: false, bonus: [{ name: bonus, active: false }] },
    { name: 'Fury Trance', enhanced: false },
    { name: 'Tesla Bullets', enhanced: false },
  ],
});

test('a picked bonus card whose name was not read is named from the next set owned items', () => {
  const log = [
    line('draft', draft(4, '')),
    line('pick', { draft: 4, name: 'Leech', slot: 1, bonus: [''] }),
    line('bonusowned', { draft: 4, slot: 1, name: 'Enduring Speed' }),
    line('draft', draft(5, 'Healbane')),
    line('bonusowned', { draft: 5, slot: 1, name: 'Extra Spirit' }),
  ].join('\n');
  assert.deepEqual(markExtras(parseLog(log)).bonus, [
    { draft: 4, slot: 1, n: 1, name: 'not read', ownedAfter: 'Enduring Speed' },
    { draft: 5, slot: 1, n: 1, name: 'Healbane' },
  ]);
});
