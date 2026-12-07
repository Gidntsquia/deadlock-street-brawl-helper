// The side by side pictures, cut from a synthetic clip (never the user's recording).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appCall, appFilter, clock, findVideo, shots, writePictures } from '../pictures.ts';
import { parseLog } from '../report.ts';

const draft = (n: number, at: string, cards: string[], extra = ''): string =>
  `12/07 ${at} [PanoramaScript] SBH draft 1/1: ${JSON.stringify({ draft: n, hero: 1, enemies: [2, 3, 4, 6], cards: cards.map((name) => ({ name, enhanced: false })), round: 1, choice: n, rerolls: 1, owned: [], call: 'x', scores: [], ms: 50 })}${extra}`;
const LOG = ['12/07 11:06:40 [PanoramaScript] SBH start 1/1: {"version":"0.3.0"}', draft(1, '11:06:41', ['Extended Magazine', 'Close Quarters', 'Extra Health']), draft(2, '11:06:43', ['Headshot Booster', 'Extra Regen', 'Mystic Burst'])].join('\r\n');

test('clock reads the log stamp and the OBS file name alike', () => {
  assert.equal((clock('12/07 11:06:41') as number) - (clock('2026-12-07 11-06-31.mkv') as number), 10);
  assert.equal(clock('notes.txt'), null);
});

test('one shot per draft, timed from the recording start', () => {
  const s = shots(parseLog(LOG), clock('2026-12-07 11-06-40.mkv') as number, 1);
  assert.deepEqual(s.map((x) => [x.n, x.t]), [[1, 2], [2, 4]]);
});

test('the app filter draws a plate per card with the app score text', () => {
  const c = appCall(shots(parseLog(LOG), 0, 0)[0].reads)!;
  const f = appFilter(c, 1280, 720);
  assert.equal(f.match(/Score\\: \d\.\d\d/g)?.length, 3);
  if (c.reroll) assert.match(f, /RE-ROLL/);
  else assert.match(f, /color=0x2ec4b6:t=fill/);
});

test('two pictures per draft from a clip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbh-pic-'));
  const video = join(dir, '2026-12-07 11-06-40.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=10:duration=6', video]);
  assert.equal(findVideo(dir, clock('12/07 11:06:41') as number), video);
  assert.equal(findVideo(dir, clock('12/07 11:06:00') as number), null);
  const files = writePictures(LOG, video, join(dir, 'pictures'), 1);
  assert.deepEqual(readdirSync(join(dir, 'pictures')).sort(), ['draft-01-app.png', 'draft-01-mod.png', 'draft-02-app.png', 'draft-02-mod.png']);
  assert.equal(files.length, 4);
});
