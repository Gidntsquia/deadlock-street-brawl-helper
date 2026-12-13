// Binary KeyValues3, version 5: the encoding of the RED2 and LaCo blocks in the game's compiled Panorama files.
// The reader (kv3-read.ts) keeps every node's exact binary type so a tree read from a game file is written back
// the same way by kv3-write.ts.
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

export const MAGIC5 = 0x4b563305;
export const TRAILER = 0xffeedd00;
export const align = (n: number, a: number): number => Math.ceil(n / a) * a;

/** Types that carry no payload: the type byte is the whole value. */
export const NO_PAYLOAD: ReadonlySet<number> = new Set([
  T.NULL,
  T.TRUE,
  T.FALSE,
  T.INT64_ZERO,
  T.INT64_ONE,
  T.DOUBLE_ZERO,
  T.DOUBLE_ONE,
  T.UINT32_ZERO,
  T.UINT32_ONE,
]);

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
  return i < 0 ? undefined : n.items?.[i];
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
    n.keys?.splice(i, 1);
    n.items?.splice(i, 1);
  }
}
