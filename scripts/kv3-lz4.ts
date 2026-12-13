// LZ4 block coding for the KV3 buffers.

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
