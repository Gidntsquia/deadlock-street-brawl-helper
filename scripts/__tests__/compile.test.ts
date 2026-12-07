import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { compileScript, compileStyle, minifyCss, newLayoutFile, parseXml, patchAst, patchLayoutFile } from '../compile.ts';
import { T, get, lz4Decode, lz4Store, obj, readKV3, str, writeKV3, type Node } from '../kv3.ts';
import { block, crc32, readResource, writeResource } from '../resource.ts';
import { zipOne } from '../zip.ts';

const FORMAT = Buffer.from('7c161274e9069846aff2e63eb59037e7', 'hex');
const int = (v: number): Node => ({ t: T.INT32, flag: 0, v });
const line = (l: number, c: number): Node => ({ t: T.ARRAY_AUX, flag: 0, sub: { t: T.INT32, flag: 0 }, items: [int(l), int(c)] });
const list = (items: Node[]): Node => ({ t: T.ARRAY_BYTE_LEN, flag: 0, sub: { t: T.OBJECT, flag: 0 }, items });
const include = (name: string, l: number): Node =>
  obj([
    ['eType', str('INCLUDE')],
    ['child', obj([['eType', str('REFERENCE_COMPILED')], ['name', str(name)]])],
    ['sourceLineColumn', line(l, 4)],
  ]);
/** A made-up layout tree in the shape the game's files have. */
function layoutDoc(): Node {
  return obj([
    [
      'm_AST',
      obj([
        [
          'm_pRoot',
          obj([
            ['eType', str('ROOT')],
            [
              'vecChildren',
              list([
                obj([['eType', str('STYLES')], ['child', include('panorama/styles/a.vcss', 3)], ['sourceLineColumn', line(2, 3)]]),
                obj([['eType', str('PANEL')], ['name', str('Top')], ['sourceLineColumn', line(5, 3)]]),
              ]),
            ],
            ['sourceLineColumn', { t: T.ARRAY, flag: 0, items: [] }],
          ]),
        ],
      ]),
    ],
  ]);
}
const deps = (compiler: string, version: string): Node =>
  obj([
    [
      'm_InputDependencies',
      list([
        obj([['m_RelativeFilename', str('x.src')], ['m_nFileCRC', { t: T.UINT32, flag: 0, v: 7 }], ['m_bFileExists', { t: T.TRUE, flag: 0 }]]),
        obj([['m_RelativeFilename', str('x.v')], ['m_nFileCRC', { t: T.UINT32_ZERO, flag: 0 }], ['m_bFileExists', { t: T.FALSE, flag: 0 }]]),
      ]),
    ],
    [
      'm_SpecialDependencies',
      list([
        obj([['m_String', str('Panorama Preprocessor Presence/Version')], ['m_CompilerIdentifier', str(compiler)], ['m_nFingerprint', { t: T.UINT32_ZERO, flag: 0 }]]),
        obj([['m_String', str(version)], ['m_CompilerIdentifier', str(compiler)], ['m_nFingerprint', { t: T.UINT32, flag: 0, v: 16 }]]),
      ]),
    ],
    ['m_ChildResourceList', { t: T.ARRAY, flag: 0, items: [] }],
  ]);
const file = (version: number, red2: Node, extra: { type: string; data: Buffer }[]): Buffer =>
  writeResource({ headerVersion: 12, version, blocks: [{ type: 'RED2', data: writeKV3({ format: FORMAT, root: red2 }) }, ...extra] });

test('lz4 stored blocks decode to the input, short and long', () => {
  for (const n of [0, 5, 15, 269, 270, 5000]) {
    const src = Buffer.from(Array.from({ length: n }, (_, i) => i % 251));
    assert.deepEqual(lz4Decode(lz4Store(src), n), src);
  }
});

test('lz4 decodes a block with an overlapping match', () => {
  // 1 literal "a", match offset 1 length 8, then 5 literals "bcdef".
  const blockBytes = Buffer.from([0x14, 0x61, 0x01, 0x00, 0x50, 0x62, 0x63, 0x64, 0x65, 0x66]);
  assert.equal(lz4Decode(blockBytes, 14).toString(), 'aaaaaaaaabcdef');
});

test('a tree written and read back is the same tree, types included', () => {
  const root = obj([
    ['s', str('text')],
    ['empty', str('')],
    ['i', int(-5)],
    ['big', { t: T.UINT64, flag: 0, v: 2n ** 40n }],
    ['d', { t: T.DOUBLE, flag: 0, v: 1.5 }],
    ['yes', { t: T.TRUE, flag: 0 }],
    ['nothing', { t: T.NULL, flag: 0 }],
    ['flagged', { t: T.STRING, flag: 1, v: 'res' }],
    ['generic', { t: T.ARRAY, flag: 0, items: [str('a'), int(2)] }],
    ['typed', { t: T.ARRAY_TYPED, flag: 0, sub: { t: T.UINT8, flag: 0 }, items: [1, 2, 3].map((v) => ({ t: T.UINT8, flag: 0, v })) }],
    ['aux', line(3, 4)],
    ['objects', list([obj([['k', str('v')]]), obj([])])],
  ]);
  const back = readKV3(writeKV3({ format: FORMAT, root }));
  const plain = (n: unknown): string => JSON.stringify(n, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
  assert.equal(plain(back.doc.root), plain(root));
  assert.deepEqual(back.doc.format, FORMAT);
  assert.equal(back.stats.compression, 1);
});

test('the resource container round-trips and starts blocks on 16-byte boundaries', () => {
  const res = { headerVersion: 12, version: 3, blocks: [{ type: 'RED2', data: Buffer.alloc(5, 1) }, { type: 'DATA', data: Buffer.alloc(33, 2) }] };
  const bytes = writeResource(res);
  assert.equal(bytes.readUInt32LE(0), bytes.length);
  assert.deepEqual(readResource(bytes), res);
  assert.equal((16 + 4 + bytes.readUInt32LE(20)) % 16, 0);
});

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('minifyCss writes selector{name: value;} with no comments', () => {
  assert.equal(minifyCss('/* c */\n#A,\n.b  .c\n{\n\tcolor: red;\n\tpadding: 4px  10px;\n}\n\n.d { width:1px }'), '#A,.b .c{color: red;padding: 4px 10px;}.d{width: 1px;}');
  assert.throws(() => minifyCss('@keyframes x { }'));
});

test('parseXml reads nested elements and unescapes attribute values', () => {
  const [el] = parseXml('<Panel id="a" text="x &amp; y">\n\t<Label text="b" />\n</Panel>');
  assert.deepEqual(el, { tag: 'Panel', attrs: [['id', 'a'], ['text', 'x & y']], children: [{ tag: 'Label', attrs: [['text', 'b']], children: [] }] });
  assert.throws(() => parseXml('<Panel>'));
  assert.throws(() => parseXml('<Panel>text</Panel>'));
});

test('patchAst adds the style, a scripts node after styles, and the panels last in the top panel', () => {
  const doc = layoutDoc();
  patchAst(doc, { style: 'panorama/styles/sb.vcss_c', script: 'panorama/scripts/sb.vjs_c', snippet: '<Panel id="P"><Label text="one" /></Panel><Label id="L" />' });
  const root = get(get(doc, 'm_AST')!, 'm_pRoot')!;
  const top = get(root, 'vecChildren')!.items!;
  assert.deepEqual(top.map((n) => get(n, 'eType')!.v), ['STYLES', 'SCRIPTS', 'PANEL']);
  const styles = get(top[0], 'vecChildren')!;
  assert.equal(get(top[0], 'child'), undefined);
  assert.deepEqual(styles.items!.map((n) => get(get(n, 'child')!, 'name')!.v), ['panorama/styles/a.vcss', 'panorama/styles/sb.vcss_c']);
  assert.equal(get(get(get(top[1], 'child')!, 'child')!, 'name')!.v, 'panorama/scripts/sb.vjs_c');
  const added = get(top[2], 'vecChildren')!.items!;
  assert.deepEqual(added.map((n) => get(n, 'name')!.v), ['Panel', 'Label']);
  const inner = get(added[0], 'vecChildren')!.items!;
  assert.deepEqual(inner.map((n) => get(n, 'eType')!.v), ['PANEL_ATTRIBUTE', 'PANEL']);
  assert.deepEqual(top[2].keys, ['eType', 'name', 'vecChildren', 'sourceLineColumn']);
  assert.equal(get(added[1], 'sourceLineColumn')!.t, T.ARRAY_AUX);
  assert.throws(() => patchAst(doc, { style: 'panorama/styles/sb.vcss_c', snippet: '<Label />' }), /already patched/);
});

test('patchLayoutFile keeps the other blocks and writes a readable layout tree', () => {
  const data = Buffer.from([1, 2, 3, 4, 0, 0]);
  const original = file(3, deps('CompilePanorama', 'Panorama Layout Compiler Version'), [
    { type: 'DATA', data },
    { type: 'LaCo', data: writeKV3({ format: FORMAT, root: layoutDoc() }) },
  ]);
  const out = readResource(patchLayoutFile(original, { style: 'panorama/styles/sb.vcss_c', snippet: '<Label id="L" text="t" />' }));
  assert.deepEqual(block(out, 'RED2'), block(readResource(original), 'RED2'));
  assert.deepEqual(block(out, 'DATA'), data);
  const root = get(get(readKV3(block(out, 'LaCo')).doc.root, 'm_AST')!, 'm_pRoot')!;
  const panel = get(root, 'vecChildren')!.items![1];
  assert.equal(get(get(panel, 'child')!, 'name')!.v, 'Label');
});

test('patchAst includes several scripts in order and needs no style', () => {
  const doc = layoutDoc();
  patchAst(doc, { scripts: ['panorama/scripts/a.vjs_c', 'panorama/scripts/b.vjs_c'] });
  const top = get(get(get(doc, 'm_AST')!, 'm_pRoot')!, 'vecChildren')!.items!;
  assert.deepEqual(top.map((n) => get(n, 'eType')!.v), ['STYLES', 'SCRIPTS', 'PANEL']);
  assert.deepEqual(get(top[1], 'vecChildren')!.items!.map((n) => get(get(n, 'child')!, 'name')!.v), ['panorama/scripts/a.vjs_c', 'panorama/scripts/b.vjs_c']);
  assert.equal(get(top[0], 'vecChildren'), undefined);
});

test('newLayoutFile renames the style, drops the template panels, adds ours and describes our file', () => {
  const doc = layoutDoc();
  patchAst(doc, { snippet: '<Panel id="Old" /><Panel id="Old2" />' });
  const template = file(3, deps('CompilePanorama', 'Panorama Layout Compiler Version'), [
    { type: 'DATA', data: Buffer.from([1, 2, 3, 4, 0, 0]) },
    { type: 'LaCo', data: writeKV3({ format: FORMAT, root: doc }) },
  ]);
  const out = readResource(newLayoutFile(template, { name: 'sb_lazy', source: '<root />', style: 'panorama/styles/sb.vcss_c', scripts: ['panorama/scripts/sb_lazy.vjs_c'], snippet: '<Label id="L" text="t" />' }));
  const root = get(get(readKV3(block(out, 'LaCo')).doc.root, 'm_AST')!, 'm_pRoot')!;
  const top = get(root, 'vecChildren')!.items!;
  assert.deepEqual(top.map((n) => get(n, 'eType')!.v), ['STYLES', 'SCRIPTS', 'PANEL']);
  assert.equal(get(get(get(top[0], 'child')!, 'child')!, 'name')!.v, 'panorama/styles/sb.vcss_c');
  assert.equal(get(get(get(top[1], 'child')!, 'child')!, 'name')!.v, 'panorama/scripts/sb_lazy.vjs_c');
  const kids = get(top[2], 'vecChildren')!.items!.filter((n) => get(n, 'eType')!.v === 'PANEL');
  assert.deepEqual(kids.map((n) => get(n, 'name')!.v), ['Label']);
  const d = readKV3(block(out, 'RED2')).doc.root;
  assert.deepEqual(get(d, 'm_InputDependencies')!.items!.map((n) => get(n, 'm_RelativeFilename')!.v), ['panorama/layout/sb_lazy.vxml', 'panorama/layout/sb_lazy.xml']);
});

test('compileStyle and compileScript wrap our text and describe our files', () => {
  const layout = file(3, deps('CompilePanorama', 'Panorama Layout Compiler Version'), []);
  const style = readResource(compileStyle('.a { color: red; }', 'sb', layout));
  assert.equal(style.version, 3);
  const text = Buffer.from('.a{color: red;}');
  assert.deepEqual(block(style, 'DATA').subarray(6), text);
  assert.equal(block(style, 'DATA').readUInt32LE(0), crc32(text));
  const sDeps = readKV3(block(style, 'RED2')).doc.root;
  assert.deepEqual(get(sDeps, 'm_InputDependencies')!.items!.map((n) => get(n, 'm_RelativeFilename')!.v), ['panorama/styles/sb.css', 'panorama/styles/sb.vcss']);
  assert.deepEqual(get(sDeps, 'm_SpecialDependencies')!.items!.map((n) => [get(n, 'm_String')!.v, get(n, 'm_nFingerprint')!.v]), [
    ['Panorama Preprocessor Presence/Version', undefined],
    ['Panorama Style Compiler Version', 11],
  ]);

  const ts = file(2, deps('CompileTypeScript', 'TypeScript Compiler Version'), [{ type: 'DATA', data: Buffer.from('x') }]);
  const script = readResource(compileScript('var a = 1;', 'sb', ts));
  assert.equal(script.version, 4);
  assert.equal(block(script, 'DATA').toString(), 'var a = 1;');
  const jDeps = readKV3(block(script, 'RED2')).doc.root;
  assert.deepEqual(get(jDeps, 'm_SpecialDependencies')!.items!.map((n) => [get(n, 'm_String')!.v, get(n, 'm_CompilerIdentifier')!.v]), [
    ['JavaScript Compiler Version', 'CompileJavaScript'],
    ['Panorama Preprocessor Presence/Version', 'CompileJavaScript'],
  ]);
});

test('zipOne writes one deflated entry a zip reader can follow', () => {
  const data = Buffer.from('hello hello hello hello');
  const zip = zipOne('a.vpk', data);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const packedSize = zip.readUInt32LE(18);
  assert.deepEqual(inflateRawSync(zip.subarray(30 + 5, 30 + 5 + packedSize)), data);
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 10), 1);
  assert.equal(zip.readUInt32LE(zip.readUInt32LE(end + 16)), 0x02014b50);
});
