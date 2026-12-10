// Plan R1 to R4 (0.5.9): 0.5.8's rows and re-roll logic (scripts/train/port.ts) on tables counted from qualifying
// high-elo players' Fit replay sets only (scripts/train/qualifying.ts, build/train/qualifying.json) and the build-fit
// model retrained on their winners (build/train/model-059.json). The game's own data (items, heroes, abilities, the
// Street Brawl config, data/draw-rules.json) stays: it is the game's, not players'. No rate of players at large is read:
// the engine gets the qualifying tables as its analytics, the plate has no tier-list grade, and the Pick rate row is
// the card's picks over offers (R2) in place of the engine's pick share.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAWL_WEIGHTS, baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { POPULARITY_WEIGHT, SCORING_058, UNBACKED_SHARE, movesOf, withScoring, type Call, type Reads } from '../../src/draft/core.ts';
import type { ModelFile } from '../../src/draft/model.ts';
import { APP } from '../lib.ts';
import { callPort, type Moves } from './port.ts';
import { MODEL_059, QUALIFYING, analyticsOf, pickRate, type Tables } from './qualifying.ts';

/** The game's data 0.5.9 reads: no player statistics. */
export interface GameOnly {
  items: BrawlInput['items'];
  heroes: BrawlInput['hero'][];
  abilities: BrawlInput['abilities'];
  config: BrawlInput['config'];
}
export function gameOnly(): GameOnly {
  const json = (name: string): any => JSON.parse(readFileSync(join(APP, 'public', 'data', name), 'utf8'));
  return { items: json('items.json'), heroes: json('heroes.json'), abilities: json('abilities.json'), config: json('brawl-config.json') };
}

export interface Build059 {
  game: GameOnly;
  tables: Tables;
  model: ModelFile | null;
  inputs: Map<number, BrawlInput | null>;
}
export function build059(game: GameOnly, tables: Tables, model: ModelFile | null): Build059 {
  return { game, tables, model, inputs: new Map() };
}
/** From build/: null until npm run qualifying has written the tables. */
export function load059(game: GameOnly = gameOnly()): Build059 | null {
  if (!existsSync(QUALIFYING)) return null;
  const tables = JSON.parse(readFileSync(QUALIFYING, 'utf8')) as Tables;
  const model = existsSync(MODEL_059) ? (JSON.parse(readFileSync(MODEL_059, 'utf8')) as ModelFile) : null;
  return build059(game, tables, model);
}

/** The engine's input for a hero: the game's data with the qualifying tables as analytics. */
export function input059(b: Build059, hero: number): BrawlInput | null {
  if (!b.inputs.has(hero)) {
    const h = b.game.heroes.find((x) => x.id === hero);
    b.inputs.set(hero, h ? { hero: h, abilities: b.game.abilities, items: b.game.items, analytics: analyticsOf(b.tables, hero), config: b.game.config } : null);
  }
  return b.inputs.get(hero) ?? null;
}

const bases = new WeakMap<BrawlInput, ReturnType<typeof baseScores>>();
/**
 * 0.5.8's moves on the qualifying tables, the pick rate per card: the win row as movesOf has it (0.3 per point of the
 * shrunk qualifying rate over the hero's item mean; nothing under 50 picks), the Pick rate row 0.2 x sqrt(picks over
 * offers) in place of the engine's 0.2 x sqrt(pick share) (0 under 50 offers), and the unbacked-popularity row on the
 * same pick rate, backed by the engine's qualifying win lift or the kit as in 0.5.8.
 */
export function moves059(input: BrawlInput, t: Tables, owned: number[]): Moves {
  let bs = bases.get(input);
  if (!bs) bases.set(input, (bs = baseScores(input)));
  const all = bs;
  return (id, enhanced) => {
    const b = all.get(id);
    if (!b) return [];
    const win = movesOf(input, id, owned, SCORING_058).find((m) => m.row === 'Win rate')?.value ?? 0;
    const pr = pickRate(t, input.hero.id, { id, enhanced }) ?? 0;
    const pick = POPULARITY_WEIGHT * Math.sqrt(pr) - BRAWL_WEIGHTS.popularity * Math.sqrt(b.pop);
    const points = b.pop > 0 ? (b.winLift / b.pop) * 10 : 0;
    const backing = Math.max(b.kit, Math.min(1, Math.max(0, 0.5 + points / 2)));
    const lack = SCORING_058.popularity * UNBACKED_SHARE * Math.sqrt(pr) * (1 - Math.min(1, backing));
    return [win, pick, -lack];
  };
}

/** 0.5.9's call on a draft; null for a hero the game data does not know. `images` (the item pictures of the game files) read a logged bonus picture. */
export function call059(b: Build059, r: Reads, images?: Record<string, number[]>): Call | null {
  const input = input059(b, r.hero);
  if (!input) return null;
  return withScoring(SCORING_058, () => callPort(input, r, moves059(input, b.tables, r.owned), { model: b.model, images }));
}
