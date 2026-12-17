import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK, type AskCard, type AskSet, type Asking, bonusAsk, bonusTarget } from '../bonus-value.ts';
import { sideOf } from './fixtures.ts';

const { items } = sideOf(66).input;
const NAMES = ['Fury Trance', 'Leech', 'Tesla Bullets'];
const BONUS = 'Enduring Speed';
const none: AskCard = { bonus: [], got: [], tries: [0, 0], refunds: [0, 0], revealed: true };
const withBonus = (over: Partial<AskCard> = {}): AskCard => ({ ...none, bonus: [1], ...over });
const setOf = (cards: AskCard[], restMs = 0): AskSet => ({ names: NAMES, owned: [], cards, restMs });
const sent = (tipBefore: string, ms: number): Asking => ({ sent: true, tipBefore, ms });
const move = (cards: AskCard[], asking: Asking | null, tip: string, restMs = 0) => bonusAsk(items, setOf(cards, restMs), asking, tip);

test('the next bonus picture to read is the first one without a name that has tries left', () => {
  assert.equal(bonusTarget([none, none, none]), null);
  assert.deepEqual(bonusTarget([none, withBonus(), none]), { slot: 2, n: 1, idx: 0 });
  assert.deepEqual(bonusTarget([none, withBonus({ bonus: [1, 2], got: ['Healbane'], tries: [1, 0] }), none]), { slot: 2, n: 2, idx: 1 });
  assert.deepEqual(bonusTarget([withBonus({ tries: [ASK.tries, 0] }), none, withBonus({ tries: [2, 0] })]), { slot: 3, n: 1, idx: 0 });
  assert.equal(bonusTarget([withBonus({ got: ['Healbane'], tries: [1, 0] }), none, none]), null);
});

test('an ask starts when the bonus card itself has landed, whatever the other cards do', () => {
  const landing = { ...none, revealed: false };
  assert.deepEqual(move([landing, withBonus(), landing], null, ''), { do: 'start', target: { slot: 2, n: 1, idx: 0 } });
  assert.deepEqual(move([none, withBonus({ revealed: false }), none], null, ''), { do: 'wait' });
  assert.deepEqual(move([none, withBonus(), none], null, '', 30), { do: 'wait' });
});

test('an open tooltip of the player does not hold an ask back, and its name is never read as the bonus', () => {
  const cards = [none, withBonus(), none];
  assert.equal(move(cards, null, 'Leech').do, 'start');
  assert.deepEqual(move(cards, { sent: false, tipBefore: '', ms: 30 }, 'Leech'), { do: 'send' });
  assert.deepEqual(move(cards, sent('Leech', 120), BONUS), { do: 'read', name: BONUS });
});

test('a name that was showing before the mouseover is not read, even when it could be a bonus', () => {
  const cards = [none, withBonus(), none];
  assert.deepEqual(move(cards, sent(BONUS, 120), BONUS), { do: 'wait' });
  assert.deepEqual(move(cards, sent(BONUS, ASK.waitMs), BONUS), { do: 'fail', why: `tooltip named ${BONUS}`, refund: false });
  assert.deepEqual(move(cards, sent('', ASK.waitMs), ''), { do: 'fail', why: 'no tooltip', refund: false });
});

test('a tooltip naming a card of the set ends the ask and spends no try', () => {
  const cards = [none, withBonus(), none];
  assert.deepEqual(move(cards, sent('', 90), 'Leech'), { do: 'fail', why: 'tooltip named Leech', refund: true });
  assert.deepEqual(move(cards, sent('Leech', 90), 'Leech'), { do: 'wait' });
  assert.deepEqual(move(cards, sent('Leech', ASK.waitMs), 'Leech'), { do: 'fail', why: 'tooltip named Leech', refund: true });
});

test('a picture is left alone once its tries or its refunds are used up', () => {
  assert.deepEqual(move([none, withBonus({ tries: [ASK.tries, 0] }), none], null, ''), { do: 'wait' });
  assert.deepEqual(move([none, withBonus({ refunds: [ASK.tries, 0] }), none], null, ''), { do: 'wait' });
  assert.equal(move([none, withBonus({ tries: [ASK.tries - 1, 0], refunds: [ASK.tries - 1, 0] }), none], null, '').do, 'start');
});
