// Limited-memory BFGS for the approaches' logistic fits (B's ridge regression, C's row weights). The caller gives the
// objective and its gradient; nothing here knows about heroes or items.

export interface Minimized {
  x: Float64Array;
  f: number;
  iterations: number;
  /** Largest absolute gradient entry at the end. */
  gradMax: number;
  converged: boolean;
}

/** Minimizes f from x0. `fg(x, g)` returns f(x) and writes the gradient into g. */
export function minimize(
  fg: (x: Float64Array, g: Float64Array) => number,
  x0: Float64Array,
  opts: { memory?: number; maxIter?: number; gradTol?: number; relTol?: number; log?: (s: string) => void } = {},
): Minimized {
  const m = opts.memory ?? 10;
  const maxIter = opts.maxIter ?? 500;
  const gradTol = opts.gradTol ?? 1e-6;
  const relTol = opts.relTol ?? 1e-10;
  const n = x0.length;
  let x = Float64Array.from(x0);
  let g = new Float64Array(n);
  let f = fg(x, g);
  const S: Float64Array[] = [];
  const Y: Float64Array[] = [];
  const rho: number[] = [];
  const d = new Float64Array(n);
  const alpha = new Float64Array(m);
  const dot = (a: Float64Array, b: Float64Array): number => {
    let s = 0;
    for (let i = 0; i < n; i++) s += a[i] * b[i];
    return s;
  };
  const absMax = (a: Float64Array): number => {
    let s = 0;
    for (let i = 0; i < n; i++) s = Math.max(s, Math.abs(a[i]));
    return s;
  };
  let it = 0;
  let converged = absMax(g) < gradTol;
  while (!converged && it < maxIter) {
    it++;
    // two-loop recursion: d = -H g
    for (let i = 0; i < n; i++) d[i] = -g[i];
    const k = S.length;
    for (let j = k - 1; j >= 0; j--) {
      alpha[j] = rho[j] * dot(S[j], d);
      for (let i = 0; i < n; i++) d[i] -= alpha[j] * Y[j][i];
    }
    if (k) {
      const gamma = dot(S[k - 1], Y[k - 1]) / dot(Y[k - 1], Y[k - 1]);
      for (let i = 0; i < n; i++) d[i] *= gamma;
    } else {
      const s = 1 / Math.max(1, absMax(g));
      for (let i = 0; i < n; i++) d[i] *= s;
    }
    for (let j = 0; j < k; j++) {
      const beta = rho[j] * dot(Y[j], d);
      for (let i = 0; i < n; i++) d[i] += S[j][i] * (alpha[j] - beta);
    }
    let slope = dot(g, d);
    if (!(slope < 0)) {
      // not a descent direction: restart from the gradient
      S.length = Y.length = rho.length = 0;
      for (let i = 0; i < n; i++) d[i] = -g[i] / Math.max(1, absMax(g));
      slope = dot(g, d);
    }
    // backtracking line search (Armijo)
    let step = 1;
    const xn = new Float64Array(n);
    const gn = new Float64Array(n);
    let fn = Infinity;
    for (let tries = 0; tries < 40; tries++) {
      for (let i = 0; i < n; i++) xn[i] = x[i] + step * d[i];
      fn = fg(xn, gn);
      if (Number.isFinite(fn) && fn <= f + 1e-4 * step * slope) break;
      step *= 0.5;
    }
    if (!(fn <= f)) break;
    const s = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      s[i] = xn[i] - x[i];
      y[i] = gn[i] - g[i];
    }
    const sy = dot(s, y);
    if (sy > 1e-12) {
      S.push(s);
      Y.push(y);
      rho.push(1 / sy);
      if (S.length > m) {
        S.shift();
        Y.shift();
        rho.shift();
      }
    }
    const rel = Math.abs(f - fn) / Math.max(1, Math.abs(f));
    x = xn;
    g = gn;
    f = fn;
    const gm = absMax(g);
    if (opts.log && it % 10 === 0) opts.log(`    iteration ${it}: f ${f.toFixed(3)}, largest gradient ${gm.toExponential(2)}`);
    converged = gm < gradTol || rel < relTol;
  }
  return { x, f, iterations: it, gradMax: absMax(g), converged };
}

/** log(1 + e^z) without overflow. */
export const softplus = (z: number): number => (z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z)));
export const sigmoid = (z: number): number => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));
export const logit = (p: number): number => Math.log(p / (1 - p));
