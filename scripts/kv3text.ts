// Reads the text form of a decompiled KV3 file (Source2Viewer's `-d` output of a .vdata_c) into plain values.
// Objects become records, arrays arrays, numbers numbers; `resource_name:"x"` and other prefixed strings become 'x'.

export type Kv3 = string | number | boolean | null | Kv3[] | { [key: string]: Kv3 };

export function parseKv3(text: string): Kv3 {
  let i = 0;
  const n = text.length;
  const fail = (what: string): never => {
    throw new Error(`kv3: ${what} at ${text.slice(0, i).split('\n').length}:${i - text.lastIndexOf('\n', i - 1)}`);
  };
  const skip = (): void => {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i);
        i = end < 0 ? n : end + 3;
      } else if (text.startsWith('//', i)) {
        while (i < n && text[i] !== '\n') i++;
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i);
        i = end < 0 ? n : end + 2;
      } else return;
    }
  };
  const quoted = (): string => {
    if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      if (end < 0) fail('unclosed string');
      const s = text.slice(i + 3, end);
      i = end + 3;
      return s;
    }
    i++;
    let s = '';
    while (i < n && text[i] !== '"') {
      if (text[i] === '\\' && i + 1 < n) {
        s += text[i + 1];
        i += 2;
      } else s += text[i++];
    }
    if (i >= n) fail('unclosed string');
    i++;
    return s;
  };
  const word = (): string => {
    const start = i;
    while (i < n && /[A-Za-z0-9_.+-]/.test(text[i])) i++;
    if (i === start) fail(`unexpected ${JSON.stringify(text[i])}`);
    return text.slice(start, i);
  };
  const key = (): string => (text[i] === '"' ? quoted() : word());
  const value = (): Kv3 => {
    skip();
    const c = text[i];
    if (c === '{') {
      i++;
      const out: { [key: string]: Kv3 } = {};
      for (;;) {
        skip();
        if (text[i] === '}') {
          i++;
          return out;
        }
        if (i >= n) fail('unclosed object');
        const k = key();
        skip();
        if (text[i] !== '=') fail('expected =');
        i++;
        out[k] = value();
        skip();
        if (text[i] === ',') i++;
      }
    }
    if (c === '[') {
      i++;
      const out: Kv3[] = [];
      for (;;) {
        skip();
        if (text[i] === ']') {
          i++;
          return out;
        }
        if (i >= n) fail('unclosed array');
        out.push(value());
        skip();
        if (text[i] === ',') i++;
      }
    }
    if (c === '"') return quoted();
    const w = word();
    if (text[i] === ':' && text[i + 1] === '"') {
      i++;
      return quoted();
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    const num = Number(w);
    return Number.isFinite(num) && /^[+-]?[0-9.]/.test(w) ? num : w;
  };
  const out = value();
  skip();
  if (i < n) fail('trailing text');
  return out;
}
