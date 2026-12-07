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

test('patchLayout adds several scripts in order', () => {
  const xml = '<root>\n\t<styles>\n\t\t<include src="a" />\n\t</styles>\n\t<Top>\n\t</Top>\n</root>\n';
  const out = patchLayout(xml, { rootTag: 'Top', style: 'sb.vcss_c', scripts: ['one', 'two'], snippet: '<Label />' });
  assert.ok(out.indexOf('<include src="one" />') > 0 && out.indexOf('<include src="one" />') < out.indexOf('<include src="two" />'));
  assert.equal(out.match(/<scripts>/g)?.length, 1);
});

test('the mod sources carry no forbidden characters and the panel has its rows', () => {
  const draft = readFileSync(join(ROOT, 'src/snippets/draft.xml'), 'utf8');
  assert.match(draft, /id="SbProbeRow0" hittest="false" text="SB probe \{VERSION\}: script did not run"/);
  assert.match(draft, /id="SbProbePanel" hittest="false" hittestchildren="false"/);
  assert.match(readFileSync(join(ROOT, 'src/snippets/menu.xml'), 'utf8'), /text="SB probe \{VERSION\} loaded, build \{STAMP\}"/);
  for (const f of ['draft.xml', 'menu.xml', 'option.xml', 'lazy.xml'].map((n) => 'src/snippets/' + n).concat(['sb_probe.js', 'sb_probe_pre.js', 'sb_probe_lazy.js'].map((n) => 'src/scripts/' + n), ['src/engine/entry.ts', 'scripts/probe-build.ts'])) {
    assert.deepEqual(badUiStrings(readFileSync(join(ROOT, f), 'utf8')), [], f);
  }
});
