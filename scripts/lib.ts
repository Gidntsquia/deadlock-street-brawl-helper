import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

/** Deadlock's install folder, as WSL sees it. Override with DEADLOCK_DIR. */
export const GAME = process.env.DEADLOCK_DIR ?? '/mnt/d/SteamLibrary/steamapps/common/Deadlock';
export const CITADEL = join(GAME, 'game', 'citadel');
export const ADDONS = join(CITADEL, 'addons');
/** The one file a direct install adds. */
export const INSTALL_NAME = 'pak06_dir.vpk';
/** Reduced CSDK 13 (community compiler kit), unpacked outside the repo. Override with CSDK_DIR. */
export const CSDK = process.env.CSDK_DIR ?? '/mnt/d/sb-proof-tools/Reduced_CSDK_13';
export const ADDON = 'sb_helper';
/** Copies of the Electron app's engine and data files (branch electron-app), kept in this repo. Override with APP_DIR. */
export const APP = process.env.APP_DIR ?? join(ROOT, 'vendor', 'app');

/** A time as the US Eastern wall clock: `2026-12-07 01:42` (or `2026-12-07-0142` for a file name). */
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
/** When this build was made (ET). Shown on the menu line and printed in the `script` line, to tell two builds of one version apart. */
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

/** Hash of a big file without loading it whole. */
export function sha256Big(file: string): string {
  return execFileSync('sha256sum', [file], { encoding: 'utf8' }).split(' ')[0];
}

export interface AddonState {
  [name: string]: { size: number; sha256: string };
}

/** Every file directly inside the addons folder (replays and other folders left out). */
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

/** WSL path -> Windows path (D:\...). */
export function winPath(p: string): string {
  return execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();
}

/** Names whose size or hash differ between two states of the addons folder, plus names only in one. */
export function diffStates(a: AddonState, b: AddonState): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((n) => !a[n] || !b[n] || a[n].sha256 !== b[n].sha256 || a[n].size !== b[n].size).sort();
}
