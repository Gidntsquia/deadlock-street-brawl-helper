// Binary KeyValues3, version 5: the encoding of the RED2 and LaCo blocks in the game's compiled Panorama files.
// The reader keeps every node's exact binary type so a tree read from a game file is written back the same way.
// Format reference: ValveResourceFormat's BinaryKV3 (MIT).

export const T = {
  NULL: 1,
  BOOLEAN: 2,
  INT64: 3,
  UINT64: 4,
  DOUBLE: 5,
  STRING: 6,
  BLOB: 7,
  ARRAY: 8,
  OBJECT: 9,
  ARRAY_TYPED: 10,
  INT32: 11,
  UINT32: 12,
  TRUE: 13,
  FALSE: 14,
  INT64_ZERO: 15,
  INT64_ONE: 16,
  DOUBLE_ZERO: 17,
  DOUBLE_ONE: 18,
  FLOAT: 19,
  INT16: 20,
  UINT16: 21,
  INT8: 22,
  UINT8: 23,
  ARRAY_BYTE_LEN: 24,
  ARRAY_AUX: 25,
  UINT32_ZERO: 26,
  UINT32_ONE: 27,
} as const;

export interface Node {
  t: number;
  flag: number;
  /** Scalars: number, bigint or string. */
  v?: number | bigint | string;
  /** OBJECT: member names, same length as items. */
  keys?: string[];
  /** OBJECT members, ARRAY elements, typed-array elements. */
  items?: Node[];
  /** Typed arrays: the element type. */
  sub?: { t: number; flag: number };
}

export interface Doc {
  /** The 16-byte format id from the header, kept as read. */
  format: Buffer;
  root: Node;
}

/** Counts and sizes of a block's header, for comparing a rewrite with the original. */
export interface Stats {
  compression: number;
  countBytes1: number;
  countBytes4: number;
  countBytes8: number;
  countTypes: number;
  objects16: number;
  arrays16: number;
  countBytes2: number;
  nodes: number;
  objects: number;
  arrays: number;
  arrayElements: number;
  buffer1: Buffer;
  buffer2: Buffer;
}

const MAGIC5 = 0x4b563305;
const TRAILER = 0xffeedd00;
const SIZE: Record<number, number> = {
  [T.BOOLEAN]: 1,
  [T.INT8]: 1,
  [T.UINT8]: 1,
  [T.INT16]: 2,
  [T.UINT16]: 2,
  [T.INT32]: 4,
  [T.UINT32]: 4,
  [T.FLOAT]: 4,
  [T.INT64]: 8,
  [T.UINT64]: 8,
  [T.DOUBLE]: 8,
};

export function lz4Decode(src: Buffer, size: number): Buffer {
  const out = Buffer.alloc(size);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const token = src[i++];
    let lit = token >> 4;
    if (lit === 15) {
      let b: number;
      do {
        b = src[i++];
        lit += b;
      } while (b === 255);
    }
    src.copy(out, o, i, i + lit);
    i += lit;
    o += lit;
    if (i >= src.length) break;
    const offset = src.readUInt16LE(i);
    i += 2;
    let len = (token & 15) + 4;
    if (len === 19) {
      let b: number;
      do {
        b = src[i++];
        len += b;
      } while (b === 255);
    }
    if (offset === 0 || offset > o) throw new Error('lz4: bad match offset');
    for (let k = 0; k < len; k++, o++) out[o] = out[o - offset];
  }
  if (o !== size) throw new Error(`lz4: decoded ${o} bytes, expected ${size}`);
  return out;
}

/** A valid LZ4 block that stores the input as one run of literals (no matches). */
export function lz4Store(src: Buffer): Buffer {
  const head: number[] = [];
  if (src.length < 15) head.push(src.length << 4);
  else {
    head.push(0xf0);
    let rest = src.length - 15;
    while (rest >= 255) {
      head.push(255);
      rest -= 255;
    }
    head.push(rest);
  }
  return Buffer.concat([Buffer.from(head), src]);
}

class Lane {
  pos = 0;
  constructor(readonly buf: Buffer) {}
  take(n: number): Buffer {
    if (this.pos + n > this.buf.length) throw new Error('kv3: read past the end of a lane');
    const b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
  get done(): boolean {
    return this.pos === this.buf.length;
  }
}
interface Lanes {
  b1: Lane;
  b2: Lane;
  b4: Lane;
  b8: Lane;
}

const align = (n: number, a: number): number => Math.ceil(n / a) * a;

function splitLanes(buf: Buffer, start: number, c1: number, c2: number, c4: number, c8: number): { lanes: Lanes; end: number } {
  let o = start;
  const cut = (count: number, size: number): Lane => {
    if (count === 0) return new Lane(Buffer.alloc(0));
    o = align(o, size);
    const lane = new Lane(buf.subarray(o, o + count * size));
    o += count * size;
    return lane;
  };
  const lanes = { b1: cut(c1, 1), b2: cut(c2, 2), b4: cut(c4, 4), b8: cut(c8, 8) };
  return { lanes, end: o };
}

function readScalar(t: number, lanes: Lanes): number | bigint {
  switch (t) {
    case T.BOOLEAN:
    case T.UINT8:
      return lanes.b1.take(1).readUInt8();
    case T.INT8:
      return lanes.b1.take(1).readInt8();
    case T.INT16:
      return lanes.b2.take(2).readInt16LE();
    case T.UINT16:
      return lanes.b2.take(2).readUInt16LE();
    case T.INT32:
      return lanes.b4.take(4).readInt32LE();
    case T.UINT32:
      return lanes.b4.take(4).readUInt32LE();
    case T.FLOAT:
      return lanes.b4.take(4).readFloatLE();
    case T.INT64:
      return lanes.b8.take(8).readBigInt64LE();
    case T.UINT64:
      return lanes.b8.take(8).readBigUInt64LE();
    case T.DOUBLE:
      return lanes.b8.take(8).readDoubleLE();
    default:
      throw new Error(`kv3: type ${t} is not a scalar`);
  }
}

export function readKV3(block: Buffer): { doc: Doc; stats: Stats } {
  if (block.readUInt32LE(0) !== MAGIC5) throw new Error('kv3: not a version 5 binary block');
  const format = Buffer.from(block.subarray(4, 20));
  const compression = block.readUInt32LE(20);
  if (compression !== 0 && compression !== 1) throw new Error(`kv3: compression ${compression} is not handled`);
  let p = 28;
  const i32 = (): number => {
    const v = block.readInt32LE(p);
    p += 4;
    return v;
  };
  const u16 = (): number => {
    const v = block.readUInt16LE(p);
    p += 2;
    return v;
  };
  const countBytes1 = i32();
  const countBytes4 = i32();
  const countBytes8 = i32();
  const countTypes = i32();
  const objects16 = u16();
  const arrays16 = u16();
  i32(); // uncompressed total
  i32(); // compressed total
  const blobs = i32();
  i32(); // blob bytes
  const countBytes2 = i32();
  i32(); // block compressed sizes
  const unc1 = i32();
  const comp1 = i32();
  const unc2 = i32();
  const comp2 = i32();
  const c1 = i32();
  const c2 = i32();
  const c4 = i32();
  const c8 = i32();
  const nodes = i32();
  const objects = i32();
  const arrays = i32();
  const arrayElements = i32();
  if (blobs !== 0) throw new Error('kv3: binary blobs are not handled');
  const grab = (unc: number, comp: number): Buffer => {
    const n = compression === 0 ? unc : comp;
    const raw = block.subarray(p, p + n);
    p += n;
    return compression === 0 ? Buffer.from(raw) : lz4Decode(raw, unc);
  };
  const buffer1 = grab(unc1, comp1);
  const buffer2 = grab(unc2, comp2);

  // Buffer 1: strings (1-byte lane), then the string count and auxiliary values.
  const aux = splitLanes(buffer1, 0, countBytes1, countBytes2, countBytes4, countBytes8).lanes;
  const stringCount = aux.b4.take(4).readInt32LE();
  const strings: string[] = [];
  for (let i = 0; i < stringCount; i++) {
    const from = aux.b1.pos;
    const end = aux.b1.buf.indexOf(0, from);
    strings.push(aux.b1.buf.toString('utf8', from, end));
    aux.b1.pos = end + 1;
  }

  // Buffer 2: object lengths, value lanes, types.
  const objectLengths = new Lane(buffer2.subarray(0, objects * 4));
  const main = splitLanes(buffer2, objects * 4, c1, c2, c4, c8);
  const types = new Lane(buffer2.subarray(main.end, main.end + countTypes));
  if (buffer2.readUInt32LE(main.end + countTypes) !== TRAILER) throw new Error('kv3: trailer not found');

  const str = (id: number): string => (id >= 0 && id < strings.length ? strings[id] : '');
  const readType = (): { t: number; flag: number } => {
    let b = types.take(1)[0];
    let flag = 0;
    if (b & 0x80) flag = types.take(1)[0];
    if (b & 0x40) types.take(1);
    b &= 0x3f;
    return { t: b, flag };
  };
  const readValue = (t: number, flag: number, lanes: Lanes): Node => {
    switch (t) {
      case T.NULL:
      case T.TRUE:
      case T.FALSE:
      case T.INT64_ZERO:
      case T.INT64_ONE:
      case T.DOUBLE_ZERO:
      case T.DOUBLE_ONE:
      case T.UINT32_ZERO:
      case T.UINT32_ONE:
        return { t, flag };
      case T.STRING:
        return { t, flag, v: str(main.lanes.b4.take(4).readInt32LE()) };
      case T.ARRAY: {
        const n = main.lanes.b4.take(4).readInt32LE();
        const items: Node[] = [];
        for (let i = 0; i < n; i++) {
          const e = readType();
          items.push(readValue(e.t, e.flag, main.lanes));
        }
        return { t, flag, items };
      }
      case T.ARRAY_TYPED:
      case T.ARRAY_BYTE_LEN:
      case T.ARRAY_AUX: {
        const n = t === T.ARRAY_TYPED ? main.lanes.b4.take(4).readInt32LE() : main.lanes.b1.take(1)[0];
        const sub = readType();
        const from = t === T.ARRAY_AUX ? aux : main.lanes;
        const items: Node[] = [];
        for (let i = 0; i < n; i++) items.push(readValue(sub.t, sub.flag, from));
        return { t, flag, sub, items };
      }
      case T.OBJECT: {
        const n = objectLengths.take(4).readInt32LE();
        const keys: string[] = [];
        const items: Node[] = [];
        for (let i = 0; i < n; i++) {
          const e = readType();
          keys.push(str(main.lanes.b4.take(4).readInt32LE()));
          items.push(readValue(e.t, e.flag, main.lanes));
        }
        return { t, flag, keys, items };
      }
      default:
        return { t, flag, v: readScalar(t, lanes) };
    }
  };
  const rootType = readType();
  const root = readValue(rootType.t, rootType.flag, main.lanes);
  for (const [name, lane] of Object.entries({ ...main.lanes, types, objectLengths })) {
    if (!lane.done) throw new Error(`kv3: ${name} lane has unread bytes`);
  }
  return {
    doc: { format, root },
    stats: {
      compression,
      countBytes1,
      countBytes4,
      countBytes8,
      countTypes,
      objects16,
      arrays16,
      countBytes2,
      nodes,
      objects,
      arrays,
      arrayElements,
      buffer1,
      buffer2,
    },
  };
}

class Out {
  parts: Buffer[] = [];
  length = 0;
  push(b: Buffer): void {
    this.parts.push(b);
    this.length += b.length;
  }
  num(size: number, write: (b: Buffer) => void): void {
    const b = Buffer.alloc(size);
    write(b);
    this.push(b);
  }
  i32(v: number): void {
    this.num(4, (b) => b.writeInt32LE(v));
  }
  get buf(): Buffer {
    return Buffer.concat(this.parts);
  }
}
interface OutLanes {
  b1: Out;
  b2: Out;
  b4: Out;
  b8: Out;
}
const newLanes = (): OutLanes => ({ b1: new Out(), b2: new Out(), b4: new Out(), b8: new Out() });

function writeScalar(t: number, v: number | bigint, lanes: OutLanes): void {
  const n = Number(v);
  switch (t) {
    case T.BOOLEAN:
    case T.UINT8:
      return lanes.b1.num(1, (b) => b.writeUInt8(n));
    case T.INT8:
      return lanes.b1.num(1, (b) => b.writeInt8(n));
    case T.INT16:
      return lanes.b2.num(2, (b) => b.writeInt16LE(n));
    case T.UINT16:
      return lanes.b2.num(2, (b) => b.writeUInt16LE(n));
    case T.INT32:
      return lanes.b4.num(4, (b) => b.writeInt32LE(n));
    case T.UINT32:
      return lanes.b4.num(4, (b) => b.writeUInt32LE(n));
    case T.FLOAT:
      return lanes.b4.num(4, (b) => b.writeFloatLE(n));
    case T.INT64:
      return lanes.b8.num(8, (b) => b.writeBigInt64LE(BigInt(v)));
    case T.UINT64:
      return lanes.b8.num(8, (b) => b.writeBigUInt64LE(BigInt(v)));
    case T.DOUBLE:
      return lanes.b8.num(8, (b) => b.writeDoubleLE(n));
    default:
      throw new Error(`kv3: type ${t} is not a scalar`);
  }
}

/** The uncompressed buffers and header counts of a tree. */
export function layoutKV3(root: Node): Stats {
  const strings = new Map<string, number>();
  const sid = (s: string): number => {
    if (s === '') return -1;
    let id = strings.get(s);
    if (id === undefined) {
      id = strings.size;
      strings.set(s, id);
    }
    return id;
  };
  const main = newLanes();
  const aux = newLanes();
  const types = new Out();
  const objectLengths = new Out();
  let nodes = 0;
  let arrays = 0;
  let typedArrays = 0;
  let generic = 0;
  let arrayElements = 0;
  const writeType = (t: number, flag: number): void => {
    types.push(Buffer.from(flag ? [t | 0x80, flag] : [t]));
  };
  const writeValue = (n: Node, lanes: OutLanes): void => {
    nodes++;
    switch (n.t) {
      case T.NULL:
      case T.TRUE:
      case T.FALSE:
      case T.INT64_ZERO:
      case T.INT64_ONE:
      case T.DOUBLE_ZERO:
      case T.DOUBLE_ONE:
      case T.UINT32_ZERO:
      case T.UINT32_ONE:
        return;
      case T.STRING:
        return main.b4.i32(sid(String(n.v ?? '')));
      case T.ARRAY: {
        const items = n.items ?? [];
        arrays++;
        generic++;
        arrayElements += Math.max(items.length, 1);
        main.b4.i32(items.length);
        for (const e of items) {
          writeType(e.t, e.flag);
          writeValue(e, main);
        }
        return;
      }
      case T.ARRAY_TYPED:
      case T.ARRAY_BYTE_LEN:
      case T.ARRAY_AUX: {
        const items = n.items ?? [];
        if (!n.sub || items.length === 0) throw new Error('kv3: a typed array needs an element type and elements');
        typedArrays++;
        if (n.t !== T.ARRAY_AUX) {
          arrays++;
          arrayElements += items.length;
        }
        if (n.t === T.ARRAY_TYPED) main.b4.i32(items.length);
        else {
          if (items.length > 255) throw new Error('kv3: byte-length array is too long');
          main.b1.push(Buffer.from([items.length]));
        }
        writeType(n.sub.t, n.sub.flag);
        const to = n.t === T.ARRAY_AUX ? aux : main;
        // The header's node count leaves typed-array elements out.
        const before = nodes;
        for (const e of items) writeValue({ ...e, t: n.sub.t, flag: n.sub.flag }, to);
        nodes = before + (nodes - before - items.length);
        return;
      }
      case T.OBJECT: {
        const items = n.items ?? [];
        const keys = n.keys ?? [];
        objectLengths.i32(items.length);
        items.forEach((e, i) => {
          writeType(e.t, e.flag);
          main.b4.i32(sid(keys[i]));
          writeValue(e, main);
        });
        return;
      }
      default:
        if (n.v === undefined || typeof n.v === 'string') throw new Error(`kv3: type ${n.t} needs a number`);
        return writeScalar(n.t, n.v, lanes);
    }
  };
  writeType(root.t, root.flag);
  writeValue(root, main);

  const stringBytes = Buffer.concat([...strings.keys()].map((s) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])])));
  const count = Buffer.alloc(4);
  count.writeInt32LE(strings.size);
  const pack = (start: Buffer, lanes: [Buffer, number][]): Buffer => {
    const out = new Out();
    out.push(start);
    for (const [lane, size] of lanes) {
      if (lane.length === 0) continue;
      out.push(Buffer.alloc(align(out.length, size) - out.length));
      out.push(lane);
    }
    return out.buf;
  };
  const buffer1 = pack(Buffer.alloc(0), [
    [Buffer.concat([stringBytes, aux.b1.buf]), 1],
    [aux.b2.buf, 2],
    [Buffer.concat([count, aux.b4.buf]), 4],
    [aux.b8.buf, 8],
  ]);
  const trailer = Buffer.alloc(4);
  trailer.writeUInt32LE(TRAILER);
  const buffer2 = Buffer.concat([
    pack(objectLengths.buf, [
      [main.b1.buf, 1],
      [main.b2.buf, 2],
      [main.b4.buf, 4],
      [main.b8.buf, 8],
    ]),
    types.buf,
    trailer,
  ]);
  const objects = objectLengths.length / 4;
  return {
    compression: 1,
    countBytes1: stringBytes.length + aux.b1.length,
    countBytes4: 1 + aux.b4.length / 4,
    countBytes8: aux.b8.length / 8,
    countTypes: types.length,
    objects16: Math.min(objects, 0xffff),
    arrays16: Math.min(generic + typedArrays, 0xffff),
    countBytes2: aux.b2.length / 2,
    nodes,
    objects,
    arrays,
    arrayElements,
    buffer1,
    buffer2,
    ...{ main1: main.b1.length, main2: main.b2.length / 2, main4: main.b4.length / 4, main8: main.b8.length / 8 },
  } as Stats;
}

/** Version 5 block, LZ4 method with stored (literal-only) blocks, like the game's own files minus the matching. */
export function writeKV3(doc: Doc): Buffer {
  const s = layoutKV3(doc.root) as Stats & { main1: number; main2: number; main4: number; main8: number };
  const comp1 = lz4Store(s.buffer1);
  const comp2 = lz4Store(s.buffer2);
  const head = new Out();
  head.num(4, (b) => b.writeUInt32LE(MAGIC5));
  head.push(doc.format);
  head.num(4, (b) => b.writeUInt32LE(1)); // LZ4
  head.num(2, (b) => b.writeUInt16LE(0));
  head.num(2, (b) => b.writeUInt16LE(16384));
  head.i32(s.countBytes1);
  head.i32(s.countBytes4);
  head.i32(s.countBytes8);
  head.i32(s.countTypes);
  head.num(2, (b) => b.writeUInt16LE(s.objects16));
  head.num(2, (b) => b.writeUInt16LE(s.arrays16));
  head.i32(s.buffer1.length + s.buffer2.length);
  head.i32(comp1.length + comp2.length);
  head.i32(0);
  head.i32(0);
  head.i32(s.countBytes2);
  head.i32(0);
  head.i32(s.buffer1.length);
  head.i32(comp1.length);
  head.i32(s.buffer2.length);
  head.i32(comp2.length);
  head.i32(s.main1);
  head.i32(s.main2);
  head.i32(s.main4);
  head.i32(s.main8);
  head.i32(s.nodes);
  head.i32(s.objects);
  head.i32(s.arrays);
  head.i32(s.arrayElements);
  return Buffer.concat([head.buf, comp1, comp2]);
}

// Small helpers for building and reading trees.
export const str = (v: string): Node => ({ t: T.STRING, flag: 0, v });
export const obj = (members: [string, Node][]): Node => ({
  t: T.OBJECT,
  flag: 0,
  keys: members.map((m) => m[0]),
  items: members.map((m) => m[1]),
});
export function get(n: Node, key: string): Node | undefined {
  const i = n.keys?.indexOf(key) ?? -1;
  return i < 0 ? undefined : n.items![i];
}
export function set(n: Node, key: string, value: Node, before?: string): void {
  if (!n.keys || !n.items) throw new Error('kv3: not an object');
  const i = n.keys.indexOf(key);
  if (i >= 0) {
    n.items[i] = value;
    return;
  }
  const at = before === undefined ? -1 : n.keys.indexOf(before);
  if (at < 0) {
    n.keys.push(key);
    n.items.push(value);
  } else {
    n.keys.splice(at, 0, key);
    n.items.splice(at, 0, value);
  }
}
export function remove(n: Node, key: string): void {
  const i = n.keys?.indexOf(key) ?? -1;
  if (i >= 0) {
    n.keys!.splice(i, 1);
    n.items!.splice(i, 1);
  }
}
