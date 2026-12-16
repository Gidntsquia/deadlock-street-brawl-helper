import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { ROOT } from '../../paths.ts';
import { FIRST_TEST, PATCH } from '../sets.ts';
import type { RoundMatch } from './build.ts';

export const ROUNDS_DIR = join(ROOT, 'build', 'train', 'rounds');
export const MATCHES = join(ROUNDS_DIR, 'matches.jsonl.gz');
export const HELD_FROM = Date.UTC(2026, 11, 11, 5) / 1000;

export type Window = 'fit' | 'tune' | 'held';
export function windowOf(d: { m: number; t: number }): Window | null {
  if (d.t < PATCH) return null;
  if (d.t >= HELD_FROM) return 'held';
  return d.m < FIRST_TEST ? 'fit' : 'tune';
}

export async function eachLine<T>(file: string, one: (row: T) => void | Promise<void>): Promise<void> {
  if (!existsSync(file)) throw new Error(`${file} is missing: run npm run rounds:fetch`);
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) if (line) await one(JSON.parse(line) as T);
}
export const eachMatch = (one: (d: RoundMatch) => void): Promise<void> => eachLine(MATCHES, one);
