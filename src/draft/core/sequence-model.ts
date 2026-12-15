export type Token = number;
export const abilityToken = (ability: number, tier: number): Token => -(ability * 3 + tier);
export const tokenAbility = (t: Token): { ability: number; tier: number } | null =>
  t < 0 && t >= -12 ? { ability: Math.floor((-t - 1) / 3), tier: ((-t - 1) % 3) + 1 } : null;

interface HeroModel {
  q: string;
  s: number[];
  abilities: boolean;
}
export interface ModelFile {
  version?: string;
  tokens: Token[];
  embed: number;
  hidden: number;
  heroes: Record<string, HeroModel>;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function int8Of(b64: string): Int8Array {
  const clean = b64.replace(/=+$/, '');
  const out = new Int8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let k = 0;
  for (let i = 0; i < clean.length; i++) {
    acc = (acc << 6) | B64.indexOf(clean[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      const v = (acc >> bits) & 255;
      out[k++] = v > 127 ? v - 256 : v;
    }
  }
  return out;
}

interface Net {
  V: number;
  E: number;
  H: number;
  emb: Float32Array;
  wih: Float32Array;
  whh: Float32Array;
  bih: Float32Array;
  bhh: Float32Array;
  wout: Float32Array;
  bout: Float32Array;
  index: Map<Token, number>;
  abilities: boolean;
}

let lastNet: { file: ModelFile; hero: number; net: Net | null } | null = null;
function netOf(file: ModelFile, hero: number): Net | null {
  if (lastNet && lastNet.file === file && lastNet.hero === hero) return lastNet.net;
  const m = file.heroes[String(hero)];
  let net: Net | null = null;
  if (m) {
    const V = file.tokens.length;
    const E = file.embed;
    const H = file.hidden;
    const q = int8Of(m.q);
    const sizes = [(V + 1) * E, 3 * H * E, 3 * H * H, 3 * H, 3 * H, V * H, V];
    const parts: Float32Array[] = [];
    let at = 0;
    sizes.forEach((n, t) => {
      const f = new Float32Array(n);
      for (let i = 0; i < n; i++) f[i] = q[at + i] * m.s[t];
      at += n;
      parts.push(f);
    });
    const index = new Map<Token, number>();
    file.tokens.forEach((t, i) => index.set(t, i));
    net = { V, E, H, emb: parts[0], wih: parts[1], whh: parts[2], bih: parts[3], bhh: parts[4], wout: parts[5], bout: parts[6], index, abilities: m.abilities };
  }
  lastNet = { file, hero, net };
  return net;
}

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

function stepGru(n: Net, x: number, h: Float32Array): Float32Array {
  const { E, H } = n;
  const out = new Float32Array(H);
  const xo = x * E;
  const gi = new Float32Array(3 * H);
  const gh = new Float32Array(3 * H);
  for (let r = 0; r < 3 * H; r++) {
    let a = n.bih[r];
    const wo = r * E;
    for (let k = 0; k < E; k++) a += n.wih[wo + k] * n.emb[xo + k];
    gi[r] = a;
    let b = n.bhh[r];
    const ho = r * H;
    for (let k = 0; k < H; k++) b += n.whh[ho + k] * h[k];
    gh[r] = b;
  }
  for (let j = 0; j < H; j++) {
    const rg = sigmoid(gi[j] + gh[j]);
    const zg = sigmoid(gi[H + j] + gh[H + j]);
    const ng = Math.tanh(gi[2 * H + j] + rg * gh[2 * H + j]);
    out[j] = (1 - zg) * ng + zg * h[j];
  }
  return out;
}

let lastLogits: { net: Net; key: string; out: { logits: Float32Array; index: Map<Token, number>; abilities: boolean } } | null = null;
export function nextLogits(
  file: ModelFile | null | undefined,
  hero: number,
  seq: Token[],
): { logits: Float32Array; index: Map<Token, number>; abilities: boolean } | null {
  if (!file) return null;
  const n = netOf(file, hero);
  if (!n) return null;
  const key = seq.join(',');
  if (lastLogits && lastLogits.net === n && lastLogits.key === key) return lastLogits.out;
  let h: Float32Array = new Float32Array(n.H);
  h = stepGru(n, n.V, h);
  for (const t of seq) {
    const i = n.index.get(t);
    if (i !== undefined) h = stepGru(n, i, h);
  }
  const logits = new Float32Array(n.V);
  for (let v = 0; v < n.V; v++) {
    let a = n.bout[v];
    const o = v * n.H;
    for (let k = 0; k < n.H; k++) a += n.wout[o + k] * h[k];
    logits[v] = a;
  }
  const out = { logits, index: n.index, abilities: n.abilities };
  lastLogits = { net: n, key, out };
  return out;
}

export function nextChances(file: ModelFile | null | undefined, hero: number, seq: Token[], tokens: Token[]): number[] | null {
  const r = nextLogits(file, hero, seq);
  if (!r) return null;
  let max = -Infinity;
  for (let v = 0; v < r.logits.length; v++) if (r.logits[v] > max) max = r.logits[v];
  let sum = 0;
  for (let v = 0; v < r.logits.length; v++) sum += Math.exp(r.logits[v] - max);
  return tokens.map((t) => {
    const i = r.index.get(t);
    return i === undefined ? 0 : Math.exp(r.logits[i] - max) / sum;
  });
}

export function modelHasAbilities(file: ModelFile | null | undefined, hero: number): boolean {
  return !!file?.heroes[String(hero)]?.abilities;
}
