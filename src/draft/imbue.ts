/** `bar` is the ability's place, 1 to 4. */
interface ImbueStat {
  bar: number;
  matches: number;
  wins: number;
}
export const IMBUE_MIN_MATCHES = 200;

/** The best win rate among abilities with 200 matches or more, else the most matches; ability 4 is barred with `nonUlt`. */
export function suggestImbue(rows: ImbueStat[], nonUlt: boolean): number {
  const ok = rows.filter((r) => r.bar >= 1 && r.bar <= (nonUlt ? 3 : 4) && r.matches > 0);
  if (!ok.length) return 0;
  const enough = ok.filter((r) => r.matches >= IMBUE_MIN_MATCHES);
  const best = enough.length
    ? enough.reduce((a, b) => (b.wins / b.matches > a.wins / a.matches ? b : a))
    : ok.reduce((a, b) => (b.matches > a.matches ? b : a));
  return best.bar;
}

export function imbueStats(flat: number[] | undefined | null): ImbueStat[] {
  const out: ImbueStat[] = [];
  if (flat) for (let i = 0; i + 2 < flat.length; i += 3) out.push({ bar: flat[i], matches: flat[i + 1], wins: flat[i + 2] });
  return out;
}
