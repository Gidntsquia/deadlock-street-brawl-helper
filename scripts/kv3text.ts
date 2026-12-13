// Reads the text form of a decompiled KV3 file (Source2Viewer's `-d` output of a .vdata_c) into plain values.
// Objects become records, arrays arrays, numbers numbers; `resource_name:"x"` and other prefixed strings become 'x'.

export type Kv3 = string | number | boolean | null | Kv3[] | { [key: string]: Kv3 };

class Parser {
  private i = 0;
  private readonly n: number;
  constructor(private readonly text: string) {
    this.n = text.length;
  }

  private fail(what: string): never {
    const { text, i } = this;
    throw new Error(`kv3: ${what} at ${text.slice(0, i).split('\n').length}:${i - text.lastIndexOf('\n', i - 1)}`);
  }

  skip(): void {
    const { text, n } = this;
    for (;;) {
      while (this.i < n && /\s/.test(text[this.i])) this.i++;
      if (text.startsWith('<!--', this.i)) {
        const end = text.indexOf('-->', this.i);
        this.i = end < 0 ? n : end + 3;
      } else if (text.startsWith('//', this.i)) {
        while (this.i < n && text[this.i] !== '\n') this.i++;
      } else if (text.startsWith('/*', this.i)) {
        const end = text.indexOf('*/', this.i);
        this.i = end < 0 ? n : end + 2;
      } else return;
    }
  }

  private quoted(): string {
    const { text, n } = this;
    if (text.startsWith('"""', this.i)) {
      const end = text.indexOf('"""', this.i + 3);
      if (end < 0) this.fail('unclosed string');
      const s = text.slice(this.i + 3, end);
      this.i = end + 3;
      return s;
    }
    this.i++;
    let s = '';
    while (this.i < n && text[this.i] !== '"') {
      if (text[this.i] === '\\' && this.i + 1 < n) {
        s += text[this.i + 1];
        this.i += 2;
      } else s += text[this.i++];
    }
    if (this.i >= n) this.fail('unclosed string');
    this.i++;
    return s;
  }

  private word(): string {
    const { text, n } = this;
    const start = this.i;
    while (this.i < n && /[A-Za-z0-9_.+-]/.test(text[this.i])) this.i++;
    if (this.i === start) this.fail(`unexpected ${JSON.stringify(text[this.i])}`);
    return text.slice(start, this.i);
  }

  private key(): string {
    return this.text[this.i] === '"' ? this.quoted() : this.word();
  }

  private object(): Kv3 {
    this.i++;
    const out: { [key: string]: Kv3 } = {};
    for (;;) {
      this.skip();
      if (this.text[this.i] === '}') {
        this.i++;
        return out;
      }
      if (this.i >= this.n) this.fail('unclosed object');
      const k = this.key();
      this.skip();
      if (this.text[this.i] !== '=') this.fail('expected =');
      this.i++;
      out[k] = this.value();
      this.skip();
      if (this.text[this.i] === ',') this.i++;
    }
  }

  private array(): Kv3 {
    this.i++;
    const out: Kv3[] = [];
    for (;;) {
      this.skip();
      if (this.text[this.i] === ']') {
        this.i++;
        return out;
      }
      if (this.i >= this.n) this.fail('unclosed array');
      out.push(this.value());
      this.skip();
      if (this.text[this.i] === ',') this.i++;
    }
  }

  value(): Kv3 {
    this.skip();
    const c = this.text[this.i];
    if (c === '{') return this.object();
    if (c === '[') return this.array();
    if (c === '"') return this.quoted();
    const w = this.word();
    if (this.text[this.i] === ':' && this.text[this.i + 1] === '"') {
      this.i++;
      return this.quoted();
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    const num = Number(w);
    return Number.isFinite(num) && /^[+-]?[0-9.]/.test(w) ? num : w;
  }

  finish(): void {
    this.skip();
    if (this.i < this.n) this.fail('trailing text');
  }
}

export function parseKv3(text: string): Kv3 {
  const p = new Parser(text);
  const out = p.value();
  p.finish();
  return out;
}
