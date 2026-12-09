// Approach A (plan R2): the win row is weight x (rate shrunk with K matches toward the item's prior, minus the hero's
// item mean), the same on both sides of the mean, with no pick-share multiplier. Grid: weight per win-rate point 0.1,
// 0.2, 0.3; K 200, 500, 2000; popularity weight 0, 0.1, 0.2. Each setting is measured on Choose and the lowest mean
// rank is kept (plan R7). Writes data/approach-a.json.
import { fileURLToPath } from 'node:url';
import { SCORING_057, type Scoring } from '../src/draft/core.ts';
import { runApproach, type GridEntry } from './approach.ts';

export const PER_POINT = [0.1, 0.2, 0.3];
export const KS = [200, 500, 2000];
export const POPULARITY = [0, 0.1, 0.2];

/** A's setting: 0.5.7's other rows as they are, the flat win row. */
export const settingA = (perPoint: number, k: number, popularity: number): Scoring => ({ ...SCORING_057, win: 'flat', perPoint, k, popularity });

/** The 27 settings in the order R7 breaks ties by: weight, then K, then popularity. */
export function gridA(): GridEntry[] {
  const out: GridEntry[] = [];
  for (const w of PER_POINT)
    for (const k of KS) for (const p of POPULARITY) out.push({ label: `weight ${w} per point, K ${k}, popularity ${p}`, setting: settingA(w, k, p) });
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runApproach('a', gridA);
