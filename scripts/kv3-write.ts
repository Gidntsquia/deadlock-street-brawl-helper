// Writes a KV3 tree as a version 5 binary block.
import { lz4Store } from './kv3-lz4.ts';
import { MAGIC5, NO_PAYLOAD, T, TRAILER, align, type Doc, type Node, type Stats } from './kv3.ts';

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

/** Lays the lanes out one after another, each padded to its element size; empty lanes take no room. */
function pack(start: Buffer, lanes: [Buffer, number][]): Buffer {
  const out = new Out();
  out.push(start);
  for (const [lane, size] of lanes) {
    if (lane.length === 0) continue;
    out.push(Buffer.alloc(align(out.length, size) - out.length));
    out.push(lane);
  }
  return out.buf;
}

class TreeWriter {
  readonly strings = new Map<string, number>();
  readonly main = newLanes();
  readonly aux = newLanes();
  readonly types = new Out();
  readonly objectLengths = new Out();
  nodes = 0;
  arrays = 0;
  typedArrays = 0;
  generic = 0;
  arrayElements = 0;

  private sid(s: string): number {
    if (s === '') return -1;
    let id = this.strings.get(s);
    if (id === undefined) {
      id = this.strings.size;
      this.strings.set(s, id);
    }
    return id;
  }

  type(t: number, flag: number): void {
    this.types.push(Buffer.from(flag ? [t | 0x80, flag] : [t]));
  }

  private array(n: Node): void {
    const items = n.items ?? [];
    this.arrays++;
    this.generic++;
    this.arrayElements += Math.max(items.length, 1);
    this.main.b4.i32(items.length);
    for (const e of items) {
      this.type(e.t, e.flag);
      this.value(e, this.main);
    }
  }

  private typedArray(n: Node): void {
    const items = n.items ?? [];
    if (!n.sub || items.length === 0) throw new Error('kv3: a typed array needs an element type and elements');
    this.typedArrays++;
    if (n.t !== T.ARRAY_AUX) {
      this.arrays++;
      this.arrayElements += items.length;
    }
    if (n.t === T.ARRAY_TYPED) this.main.b4.i32(items.length);
    else {
      if (items.length > 255) throw new Error('kv3: byte-length array is too long');
      this.main.b1.push(Buffer.from([items.length]));
    }
    this.type(n.sub.t, n.sub.flag);
    const to = n.t === T.ARRAY_AUX ? this.aux : this.main;
    // The header's node count leaves typed-array elements out.
    const before = this.nodes;
    for (const e of items) this.value({ ...e, t: n.sub.t, flag: n.sub.flag }, to);
    this.nodes = before + (this.nodes - before - items.length);
  }

  private object(n: Node): void {
    const items = n.items ?? [];
    const keys = n.keys ?? [];
    this.objectLengths.i32(items.length);
    items.forEach((e, i) => {
      this.type(e.t, e.flag);
      this.main.b4.i32(this.sid(keys[i]));
      this.value(e, this.main);
    });
  }

  value(n: Node, lanes: OutLanes): void {
    this.nodes++;
    if (NO_PAYLOAD.has(n.t)) return;
    switch (n.t) {
      case T.STRING:
        return this.main.b4.i32(this.sid(String(n.v ?? '')));
      case T.ARRAY:
        return this.array(n);
      case T.ARRAY_TYPED:
      case T.ARRAY_BYTE_LEN:
      case T.ARRAY_AUX:
        return this.typedArray(n);
      case T.OBJECT:
        return this.object(n);
      default:
        if (n.v === undefined || typeof n.v === 'string') throw new Error(`kv3: type ${n.t} needs a number`);
        return writeScalar(n.t, n.v, lanes);
    }
  }
}

/** The uncompressed buffers and header counts of a tree, plus the main lanes' element counts. */
interface Layout extends Stats {
  main1: number;
  main2: number;
  main4: number;
  main8: number;
}

function layoutKV3(root: Node): Layout {
  const w = new TreeWriter();
  const { main, aux, types, objectLengths } = w;
  w.type(root.t, root.flag);
  w.value(root, main);

  const stringBytes = Buffer.concat([...w.strings.keys()].map((s) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])])));
  const count = Buffer.alloc(4);
  count.writeInt32LE(w.strings.size);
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
    arrays16: Math.min(w.generic + w.typedArrays, 0xffff),
    countBytes2: aux.b2.length / 2,
    nodes: w.nodes,
    objects,
    arrays: w.arrays,
    arrayElements: w.arrayElements,
    buffer1,
    buffer2,
    main1: main.b1.length,
    main2: main.b2.length / 2,
    main4: main.b4.length / 4,
    main8: main.b8.length / 8,
  };
}

/** Version 5 block, LZ4 method with stored (literal-only) blocks, like the game's own files minus the matching. */
export function writeKV3(doc: Doc): Buffer {
  const s = layoutKV3(doc.root);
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
