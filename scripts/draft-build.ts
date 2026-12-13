// Builds the mod's three scripts as text: the draft script (the app's engine, every hero's slimmed data and the
// Panorama glue in one file), the small names script and the imbue picker's script. Used by the build and by the tests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { APP, BUILD, ROOT, STAMP, VERSION } from './lib.ts';
import { slimData } from './slim.ts';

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
    alias: { '@app': APP, '@slim': slim },
    define: { SBH_VERSION: JSON.stringify(VERSION), SBH_STAMP: JSON.stringify(STAMP) },
    logLevel: 'silent',
  });
  // the bundle carries one version, the mod's: comment lines of the app's engine that date a change by an app version stay out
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
