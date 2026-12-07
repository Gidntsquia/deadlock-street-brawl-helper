// The block container of a compiled Source 2 resource file (`*_c`): a 16-byte header, a block table, the blocks.

export interface Block {
  type: string;
  data: Buffer;
}
export interface Resource {
  headerVersion: number;
  version: number;
  blocks: Block[];
}

export function readResource(file: Buffer): Resource {
  const size = file.readUInt32LE(0);
  if (size !== file.length) throw new Error(`resource: header says ${size} bytes, file has ${file.length}`);
  const headerVersion = file.readUInt16LE(4);
  const version = file.readUInt16LE(6);
  const table = 8 + file.readUInt32LE(8);
  const count = file.readUInt32LE(12);
  const blocks: Block[] = [];
  for (let i = 0; i < count; i++) {
    const at = table + i * 12;
    const offset = at + 4 + file.readUInt32LE(at + 4);
    const length = file.readUInt32LE(at + 8);
    blocks.push({ type: file.toString('latin1', at, at + 4), data: Buffer.from(file.subarray(offset, offset + length)) });
  }
  return { headerVersion, version, blocks };
}

/** Blocks start on 16-byte boundaries, as in the game's files. */
export function writeResource(res: Resource): Buffer {
  const align16 = (n: number): number => Math.ceil(n / 16) * 16;
  const tableEnd = 16 + res.blocks.length * 12;
  let at = align16(tableEnd);
  const offsets: number[] = [];
  for (const b of res.blocks) {
    offsets.push(at);
    at = align16(at + b.data.length);
  }
  const last = res.blocks.length - 1;
  const size = last < 0 ? tableEnd : offsets[last] + res.blocks[last].data.length;
  const out = Buffer.alloc(size);
  out.writeUInt32LE(size, 0);
  out.writeUInt16LE(res.headerVersion, 4);
  out.writeUInt16LE(res.version, 6);
  out.writeUInt32LE(8, 8);
  out.writeUInt32LE(res.blocks.length, 12);
  res.blocks.forEach((b, i) => {
    const entry = 16 + i * 12;
    out.write(b.type, entry, 'latin1');
    out.writeUInt32LE(offsets[i] - (entry + 4), entry + 4);
    out.writeUInt32LE(b.data.length, entry + 8);
    b.data.copy(out, offsets[i]);
  });
  return out;
}

export function block(res: Resource, type: string): Buffer {
  const b = res.blocks.find((x) => x.type === type);
  if (!b) throw new Error(`resource: no ${type} block`);
  return b.data;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A Panorama DATA block: CRC of the text, the image list (empty here), the text. */
export function panoramaData(text: Buffer): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt32LE(crc32(text), 0);
  head.writeUInt16LE(0, 4);
  return Buffer.concat([head, text]);
}
