// The side by side pictures, cut from a synthetic clip (never the user's recording).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appCall, appFilter, clock, findVideo, imbueShots, roundEnds, shots, tealPerSecond, writePictures } from '../pictures.ts';
import { analyse, parseLog } from '../report.ts';

const draft = (n: number, at: string, cards: string[], extra = ''): string =>
  `12/07 ${at} [PanoramaScript] SBH draft 1/1: ${JSON.stringify({ draft: n, hero: 1, enemies: [2, 3, 4, 6], cards: cards.map((name) => ({ name, enhanced: false })), round: 1, choice: n, rerolls: 1, owned: [], call: 'x', scores: [], ms: 50 })}${extra}`;
const LOG = ['12/07 11:06:40 [PanoramaScript] SBH start 1/1: {"version":"0.3.0"}', draft(1, '11:06:41', ['Extended Magazine', 'Close Quarters', 'Extra Health']), draft(2, '11:06:43', ['Headshot Booster', 'Extra Regen', 'Mystic Burst'])].join('\r\n');

test('clock reads the log stamp and the OBS file name alike', () => {
  assert.equal((clock('12/07 11:06:41') as number) - (clock('2026-12-07 11-06-31.mkv') as number), 10);
  assert.equal(clock('notes.txt'), null);
});

const redraw = `12/07 11:06:44 [PanoramaScript] SBH draft 1/1: ${JSON.stringify({ draft: 2, redraw: true, hero: 1, enemies: [2, 3, 4, 6], cards: ['Headshot Booster', 'Extra Regen', 'Mystic Burst'].map((name) => ({ name, enhanced: false })), round: 1, choice: 2, rerolls: 0, owned: [], call: 'x', scores: [], ms: 50 })}`;
const imbue = (at: string, picker: boolean): string => `12/07 ${at} [PanoramaScript] SBH imbue 1/1: ${JSON.stringify({ item: 'Quicksilver Reload', bar: 1, picker })}`;
const LOG4 = [LOG, redraw, imbue('11:06:44', false), imbue('11:06:45', true)].join('\r\n');

test('one shot per draft line the report counts, redraws too, timed from the recording start', () => {
  const s = shots(parseLog(LOG4), clock('2026-12-07 11-06-40.mkv') as number, 1);
  assert.deepEqual(s.map((x) => [x.n, x.t]), [[1, 2], [2, 4], [3, 5]]);
  assert.equal(s.length, analyse(parseLog(LOG4)).drafts.length, 'as many pairs as the report counts drafts');
  // a draft from before the recording started still gets its pair
  assert.deepEqual(shots(parseLog(LOG4), clock('2026-12-07 11-06-43.mkv') as number, 1).map((x) => x.t), [0, 1, 2]);
  assert.deepEqual(roundEnds(parseLog(LOG4), clock('2026-12-07 11-06-40.mkv') as number), [{ round: 1, t: 4 }]);
  assert.deepEqual(imbueShots(parseLog(LOG4), clock('2026-12-07 11-06-40.mkv') as number, 1).map((x) => [x.t, x.picker]), [[5, false], [6, true]]);
});

test('the app filter draws a plate per card with the app score text', () => {
  const c = appCall(shots(parseLog(LOG), 0, 0)[0].reads)!;
  const f = appFilter(c, 1280, 720);
  assert.equal(f.match(/Score\\: \d\.\d\d/g)?.length, 3);
  if (c.reroll) assert.match(f, /RE-ROLL/);
  else assert.match(f, /color=0x2ec4b6:t=fill/);
});

test('from a clip: a pair per draft row, an ability bar picture per round, a picture per imbue line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbh-pic-'));
  const video = join(dir, '2026-12-07 11-06-40.mkv');
  // grey for 6 s, then a teal block in the ability bar's place for 2 s (the pips while Tab is held), then grey
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x404040:size=1280x720:rate=10:duration=12', '-vf', "drawbox=x=560:y=560:w=160:h=60:color=0x2ec4b6:t=fill:enable='between(t,6,8)'", '-c:v', 'libx264', '-qp', '0', video]);
  assert.equal(findVideo(dir, clock('12/07 11:06:41') as number), video);
  assert.equal(findVideo(dir, clock('12/07 11:06:00') as number), null);
  const teal = tealPerSecond(video, 4, 1280, 720);
  assert.ok(teal[0] === 0 && teal[2] > 50, `teal per second ${teal.join(',')}`);
  const files = writePictures(LOG4, video, join(dir, 'pictures'), 1);
  assert.deepEqual(readdirSync(join(dir, 'pictures')).sort(), [
    'bar-round-1.png',
    'draft-01-app.png',
    'draft-01-mod.png',
    'draft-02-app.png',
    'draft-02-mod.png',
    'draft-03-app.png',
    'draft-03-mod.png',
    'imbue-01-quicksilver-reload.png',
    'imbue-02-quicksilver-reload-picker.png',
  ]);
  assert.equal(files.length, 9);
  // the bar picture is the frame with the teal in it: its middle pixel is teal
  const px = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'pictures', 'bar-round-1.png'), '-vf', 'crop=2:2:320:230', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.ok(Math.abs(px[0] - 0x2e) < 45 && Math.abs(px[1] - 0xc4) < 45 && Math.abs(px[2] - 0xb6) < 45, `bar pixel ${[...px.subarray(0, 3)]}`);
});
