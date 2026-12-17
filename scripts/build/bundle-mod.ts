import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { APP, BUILD, ROOT, STAMP, VERSION } from '../paths.ts';
import type { SlimData } from '../../src/draft/core/hero-input.ts';
import { slimData } from './bundle-data.ts';

export async function draftScript(minify: boolean, data: SlimData = slimData(), file = 'slim.json'): Promise<string> {
  mkdirSync(BUILD, { recursive: true });
  const slim = join(BUILD, file);
  writeFileSync(slim, JSON.stringify(data));
  const out = await build({
    entryPoints: [join(ROOT, 'src', 'draft', 'main.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2017',
    charset: 'ascii',
    legalComments: 'none',
    minifyWhitespace: minify,
    alias: { '@app': APP, '@bundled-data': slim },
    define: { SBH_VERSION: JSON.stringify(VERSION), SBH_STAMP: JSON.stringify(STAMP) },
    logLevel: 'silent',
  });
  return out.outputFiles[0].text
    .split('\n')
    .filter((l) => !/^\s*\/\/.*\b\d+\.\d+\.\d+\b/.test(l))
    .join('\n');
}
async function plainScript(folder: string, file: string, minify: boolean): Promise<string> {
  const out = await build({
    entryPoints: [join(ROOT, 'src', folder, file)],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2017',
    charset: 'ascii',
    legalComments: 'none',
    minifyWhitespace: minify,
    logLevel: 'silent',
  });
  return out.outputFiles[0].text;
}
export const namesScript = (minify: boolean): Promise<string> => plainScript('names', 'sb_helper_names.js', minify);
export const imbueScript = (minify: boolean): Promise<string> => plainScript('imbue', 'sb_helper_imbue.js', minify);
