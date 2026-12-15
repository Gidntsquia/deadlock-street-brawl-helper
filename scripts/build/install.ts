import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADDONS, BUILD, INSTALL_NAME, sha256 } from '../paths.ts';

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

function diffStates(a: AddonState, b: AddonState): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((n) => !a[n] || !b[n] || a[n].sha256 !== b[n].sha256 || a[n].size !== b[n].size).sort();
}

export function onlyOursChanged(before: AddonState): void {
  const changed = diffStates(before, addonState());
  console.log(`changed: ${changed.join(', ') || 'nothing'}`);
  if (changed.some((n) => n !== INSTALL_NAME)) throw new Error('a file other than the installed one changed');
}

function install(): void {
  const src = join(BUILD, INSTALL_NAME);
  const dst = join(ADDONS, INSTALL_NAME);
  if (!existsSync(src)) throw new Error('build/pak06_dir.vpk is missing: run npm run build');
  if (existsSync(dst) && sha256(dst) !== sha256(src)) {
    throw new Error(`${dst} exists and is not this mod's file. Nothing was changed.`);
  }
  const before = addonState();
  copyFileSync(src, dst);
  onlyOursChanged(before);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) install();
