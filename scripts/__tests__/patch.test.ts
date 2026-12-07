import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../lib.ts';
import { badUiStrings, patchLayout, stripBanner } from '../patch.ts';

const layout = `<!-- banner -->
<root>
	<styles>
		<include src="s2r://panorama/styles/a.vcss" />
	</styles>
	<Top>
		<Panel id="A" />
	</Top>
</root>
`;

test('adds the style, a scripts block and the snippet as the last children', () => {
  const out = patchLayout(layout, { rootTag: 'Top', style: 's2r://x.vcss_c', script: 's2r://y.vjs_c', snippet: '<Label id="L" />\n<Panel>\n\t<Label />\n</Panel>' });
  assert.match(out, /a\.vcss" \/>\n\t\t<include src="s2r:\/\/x\.vcss_c" \/>\n\t<\/styles>\n\t<scripts>\n\t\t<include src="s2r:\/\/y\.vjs_c" \/>\n\t<\/scripts>/);
  assert.match(out, /<Panel id="A" \/>\n\t\t<Label id="L" \/>\n\t\t<Panel>\n\t\t\t<Label \/>\n\t\t<\/Panel>\n\t<\/Top>/);
});

test('appends to an existing scripts block', () => {
  const withScripts = layout.replace('</styles>', '</styles>\n\t<scripts>\n\t\t<include src="s2r://old.vts" />\n\t</scripts>');
  const out = patchLayout(withScripts, { rootTag: 'Top', style: 's2r://x.vcss_c', script: 's2r://y.vjs_c', snippet: '<Label />' });
  assert.equal(out.match(/<scripts>/g)!.length, 1);
  assert.match(out, /old\.vts" \/>\n\t\t<include src="s2r:\/\/y\.vjs_c" \/>\n\t<\/scripts>/);
});

test('refuses a second patch and a missing top panel', () => {
  const once = patchLayout(layout, { rootTag: 'Top', style: 's2r://x.vcss_c', snippet: '<Label />' });
  assert.throws(() => patchLayout(once, { rootTag: 'Top', style: 's2r://x.vcss_c', snippet: '<Label />' }));
  assert.throws(() => patchLayout(layout, { rootTag: 'Nope', style: 's2r://x.vcss_c', snippet: '<Label />' }));
});

test('strips the decompiler banner', () => {
  assert.ok(stripBanner(layout).startsWith('<root>'));
});

test('the mod sources hold the lines the plan names and no forbidden characters', () => {
  const draft = readFileSync(join(ROOT, 'src/snippets/draft.xml'), 'utf8');
  const lines = [...draft.matchAll(/text="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(lines[0], 'script: did not run');
  assert.ok(lines[1].startsWith('draw on card'));
  for (const id of ['hero', 'cards', 'enhanced', 'enemies', 'owned', 'round', 'rerolls', 'http', 'ms']) {
    assert.ok(lines.includes(`${id}: not tested (no script)`), id);
  }
  assert.equal(lines.at(-1), 'Real mod: no go (app stays the product)');
  for (const f of ['src/snippets/draft.xml', 'src/snippets/menu.xml', 'src/snippets/option.xml', 'src/scripts/sb_proof.js']) {
    assert.deepEqual(badUiStrings(readFileSync(join(ROOT, f), 'utf8')), [], f);
  }
});
