// Reads a version 5 binary KV3 block into a tree and the header counts needed to compare a rewrite with it.
import { lz4Decode } from './kv3-lz4.ts';
import { MAGIC5, NO_PAYLOAD, T, TRAILER, align, type Doc, type Node, type Stats } from './kv3.ts';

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

interface LaneCounts {
  c1: number;
  c2: number;
  c4: number;
  c8: number;
}

function splitLanes(buf: Buffer, start: number, counts: LaneCounts): { lanes: Lanes; end: number } {
  let o = start;
  const cut = (count: number, size: number): Lane => {
    if (count === 0) return new Lane(Buffer.alloc(0));
    o = align(o, size);
    const lane = new Lane(buf.subarray(o, o + count * size));
    o += count * size;
    return lane;
  };
  const lanes = { b1: cut(counts.c1, 1), b2: cut(counts.c2, 2), b4: cut(counts.c4, 4), b8: cut(counts.c8, 8) };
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

interface Header extends LaneCounts {
  compression: number;
  countBytes1: number;
  countBytes2: number;
  countBytes4: number;
  countBytes8: number;
  countTypes: number;
  objects16: number;
  arrays16: number;
  nodes: number;
  objects: number;
  arrays: number;
  arrayElements: number;
  unc1: number;
  comp1: number;
  unc2: number;
  comp2: number;
  /** Where the two compressed buffers start. */
  end: number;
}

function readHeader(block: Buffer): Header {
  if (block.readUInt32LE(0) !== MAGIC5) throw new Error('kv3: not a version 5 binary block');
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
  return {
    compression,
    countBytes1,
    countBytes2,
    countBytes4,
    countBytes8,
    countTypes,
    objects16,
    arrays16,
    nodes,
    objects,
    arrays,
    arrayElements,
    unc1,
    comp1,
    unc2,
    comp2,
    c1,
    c2,
    c4,
    c8,
    end: p,
  };
}

/** Buffer 1 holds the strings (1-byte lane), then the string count and auxiliary values. */
function readStrings(aux: Lanes): string[] {
  const stringCount = aux.b4.take(4).readInt32LE();
  const strings: string[] = [];
  for (let i = 0; i < stringCount; i++) {
    const from = aux.b1.pos;
    const end = aux.b1.buf.indexOf(0, from);
    strings.push(aux.b1.buf.toString('utf8', from, end));
    aux.b1.pos = end + 1;
  }
  return strings;
}

/** Buffer 2 holds the object lengths, the value lanes and the types. */
class TreeReader {
  constructor(
    private readonly strings: string[],
    private readonly aux: Lanes,
    private readonly main: Lanes,
    private readonly types: Lane,
    private readonly objectLengths: Lane,
  ) {}

  private str(id: number): string {
    return id >= 0 && id < this.strings.length ? this.strings[id] : '';
  }

  type(): { t: number; flag: number } {
    let b = this.types.take(1)[0];
    let flag = 0;
    if (b & 0x80) flag = this.types.take(1)[0];
    if (b & 0x40) this.types.take(1);
    b &= 0x3f;
    return { t: b, flag };
  }

  private array(t: number, flag: number): Node {
    const n = this.main.b4.take(4).readInt32LE();
    const items: Node[] = [];
    for (let i = 0; i < n; i++) {
      const e = this.type();
      items.push(this.value(e.t, e.flag, this.main));
    }
    return { t, flag, items };
  }

  private typedArray(t: number, flag: number): Node {
    const n = t === T.ARRAY_TYPED ? this.main.b4.take(4).readInt32LE() : this.main.b1.take(1)[0];
    const sub = this.type();
    const from = t === T.ARRAY_AUX ? this.aux : this.main;
    const items: Node[] = [];
    for (let i = 0; i < n; i++) items.push(this.value(sub.t, sub.flag, from));
    return { t, flag, sub, items };
  }

  private object(t: number, flag: number): Node {
    const n = this.objectLengths.take(4).readInt32LE();
    const keys: string[] = [];
    const items: Node[] = [];
    for (let i = 0; i < n; i++) {
      const e = this.type();
      keys.push(this.str(this.main.b4.take(4).readInt32LE()));
      items.push(this.value(e.t, e.flag, this.main));
    }
    return { t, flag, keys, items };
  }

  value(t: number, flag: number, lanes: Lanes): Node {
    if (NO_PAYLOAD.has(t)) return { t, flag };
    switch (t) {
      case T.STRING:
        return { t, flag, v: this.str(this.main.b4.take(4).readInt32LE()) };
      case T.ARRAY:
        return this.array(t, flag);
      case T.ARRAY_TYPED:
      case T.ARRAY_BYTE_LEN:
      case T.ARRAY_AUX:
        return this.typedArray(t, flag);
      case T.OBJECT:
        return this.object(t, flag);
      default:
        return { t, flag, v: readScalar(t, lanes) };
    }
  }
}

export function readKV3(block: Buffer): { doc: Doc; stats: Stats } {
  const h = readHeader(block);
  const format = Buffer.from(block.subarray(4, 20));
  let p = h.end;
  const grab = (unc: number, comp: number): Buffer => {
    const n = h.compression === 0 ? unc : comp;
    const raw = block.subarray(p, p + n);
    p += n;
    return h.compression === 0 ? Buffer.from(raw) : lz4Decode(raw, unc);
  };
  const buffer1 = grab(h.unc1, h.comp1);
  const buffer2 = grab(h.unc2, h.comp2);

  const aux = splitLanes(buffer1, 0, { c1: h.countBytes1, c2: h.countBytes2, c4: h.countBytes4, c8: h.countBytes8 }).lanes;
  const strings = readStrings(aux);

  const objectLengths = new Lane(buffer2.subarray(0, h.objects * 4));
  const main = splitLanes(buffer2, h.objects * 4, h);
  const types = new Lane(buffer2.subarray(main.end, main.end + h.countTypes));
  if (buffer2.readUInt32LE(main.end + h.countTypes) !== TRAILER) throw new Error('kv3: trailer not found');

  const reader = new TreeReader(strings, aux, main.lanes, types, objectLengths);
  const rootType = reader.type();
  const root = reader.value(rootType.t, rootType.flag, main.lanes);
  for (const [name, lane] of Object.entries({ ...main.lanes, types, objectLengths })) {
    if (!lane.done) throw new Error(`kv3: ${name} lane has unread bytes`);
  }
  return {
    doc: { format, root },
    stats: {
      compression: h.compression,
      countBytes1: h.countBytes1,
      countBytes4: h.countBytes4,
      countBytes8: h.countBytes8,
      countTypes: h.countTypes,
      objects16: h.objects16,
      arrays16: h.arrays16,
      countBytes2: h.countBytes2,
      nodes: h.nodes,
      objects: h.objects,
      arrays: h.arrays,
      arrayElements: h.arrayElements,
      buffer1,
      buffer2,
    },
  };
}
