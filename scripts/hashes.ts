// Logs size and sha256 of every file in the game's addons folder. `npm run hashes -- <label>`.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADDONS, ROOT, addonState, type AddonState } from './lib.ts';

export function logHashes(label: string): AddonState {
  const state = addonState();
  const dir = join(ROOT, 'logs');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(dir, `addons-${stamp}-${label}.json`);
  writeFileSync(file, JSON.stringify({ label, folder: ADDONS, at: new Date().toISOString(), files: state }, null, 2) + '\n');
  console.log(`${label}: ${Object.keys(state).length} files -> logs/${file.split('/').pop()}`);
  for (const [name, f] of Object.entries(state)) console.log(`  ${f.sha256.slice(0, 16)}  ${String(f.size).padStart(11)}  ${name}`);
  return state;
}

/** Names whose size or hash differ between two states, plus names only in one. */
export function diffStates(a: AddonState, b: AddonState): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((n) => !a[n] || !b[n] || a[n].sha256 !== b[n].sha256 || a[n].size !== b[n].size).sort();
}

export function firstLog(): AddonState | null {
  const dir = join(ROOT, 'logs');
  const logs = readdirSync(dir)
    .filter((f) => f.startsWith('addons-') && f.endsWith('-baseline.json'))
    .sort();
  return logs.length ? JSON.parse(readFileSync(join(dir, logs[0]), 'utf8')).files : null;
}

if (process.argv[1]?.endsWith('hashes.ts')) {
  const label = process.argv[2] ?? 'check';
  const now = logHashes(label);
  const base = label === 'baseline' ? null : firstLog();
  if (base) {
    const changed = diffStates(base, now);
    console.log(changed.length ? `differs from the baseline: ${changed.join(', ')}` : 'identical to the baseline');
  }
}
