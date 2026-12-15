import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { APP, BUILD, ROOT, STAMP, VERSION } from '../paths.ts';
import { slimData } from './bundle-data.ts';

let cached: string | null = null;
export async function draftScript(): Promise<string> {
  if (cached) return cached;
  mkdirSync(BUILD, { recursive: true });
  const slim = join(BUILD, 'slim.json');
  writeFileSync(slim, JSON.stringify(slimData()));
  const out = await build({
    entryPoints: [join(ROOT, 'src', 'draft', 'main.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2017',
    charset: 'ascii',
    legalComments: 'none',
    alias: { '@app': APP, '@bundled-data': slim },
    define: { SBH_VERSION: JSON.stringify(VERSION), SBH_STAMP: JSON.stringify(STAMP) },
    logLevel: 'silent',
  });
  cached = out.outputFiles[0].text
    .split('\n')
    .filter((l) => !/^\s*\/\/.*\b\d+\.\d+\.\d+\b/.test(l))
    .join('\n');
  return cached;
}
export function namesScript(): string {
  return readFileSync(join(ROOT, 'src', 'names', 'sb_helper_names.js'), 'utf8');
}
export function imbueScript(): string {
  return readFileSync(join(ROOT, 'src', 'imbue', 'sb_helper_imbue.js'), 'utf8');
}
