import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

const GAME = process.env.DEADLOCK_DIR ?? '/mnt/d/SteamLibrary/steamapps/common/Deadlock';
export const CITADEL = join(GAME, 'game', 'citadel');
export const ADDONS = join(CITADEL, 'addons');
export const INSTALL_NAME = 'pak06_dir.vpk';
export const CSDK = process.env.CSDK_DIR ?? '/mnt/d/sb-proof-tools/Reduced_CSDK_13';
export const ADDON = 'sb_helper';
export const APP = process.env.APP_DIR ?? join(ROOT, 'vendor', 'app');

export function etStamp(d: Date, forFile = false): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return forFile ? `${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}` : `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
export const STAMP = process.env.SBH_STAMP ?? `${etStamp(new Date())} ET`;

export const S2V = join(ROOT, 'tools', 'Source2Viewer-CLI');
export const EXTRACTED = join(ROOT, 'extracted');
export const BUILD = join(ROOT, 'build');
export const DIST = join(ROOT, 'dist');

export function s2v(args: string[]): string {
  if (!existsSync(S2V)) throw new Error('tools/Source2Viewer-CLI is missing: run npm run setup');
  return execFileSync(S2V, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

export function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function sha256Big(file: string): string {
  return execFileSync('sha256sum', [file], { encoding: 'utf8' }).split(' ')[0];
}

interface AddonState {
  [name: string]: { size: number; sha256: string };
}

export function addonState(): AddonState {
  const out: AddonState = {};
  for (const name of readdirSync(ADDONS).sort()) {
    const p = join(ADDONS, name);
    const st = statSync(p);
    if (!st.isFile()) continue;
    out[name] = { size: st.size, sha256: sha256Big(p) };
  }
  return out;
}

export function diffStates(a: AddonState, b: AddonState): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((n) => !a[n] || !b[n] || a[n].sha256 !== b[n].sha256 || a[n].size !== b[n].size).sort();
}
