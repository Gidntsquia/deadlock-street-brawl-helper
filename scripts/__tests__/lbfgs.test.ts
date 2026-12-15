import assert from 'node:assert/strict';
import { test } from 'node:test';
import { logit, minimize, sigmoid, softplus } from '../lbfgs.ts';

test('L-BFGS finds the minimum of a badly scaled quadratic', () => {
  const c = [1, 100, 0.01];
  const at = [3, -2, 50];
  const r = minimize(
    (x, g) => {
      let f = 0;
      for (let i = 0; i < 3; i++) {
        f += 0.5 * c[i] * (x[i] - at[i]) ** 2;
        g[i] = c[i] * (x[i] - at[i]);
      }
      return f;
    },
    new Float64Array(3),
    { gradTol: 1e-9, relTol: 0 },
  );
  assert.ok(r.converged);
  r.x.forEach((v, i) => assert.ok(Math.abs(v - at[i]) < 1e-5, `${i}: ${v}`));
});

test('a logistic fit on one yes/no feature gives the log odds of each side, and a penalty pulls the feature toward 0', () => {
  // 300 rows without the feature winning 150, 200 rows with it winning 140
  const rows: [number, number][] = [];
  for (let k = 0; k < 300; k++) rows.push([0, k < 150 ? 1 : 0]);
  for (let k = 0; k < 200; k++) rows.push([1, k < 140 ? 1 : 0]);
  const fit = (lambda: number): Float64Array =>
    minimize(
      (x, g) => {
        g.fill(0);
        let f = 0.5 * lambda * x[1] ** 2;
        g[1] = lambda * x[1];
        for (const [feat, y] of rows) {
          const z = x[0] + x[1] * feat;
          f += softplus(z) - y * z;
          const r = sigmoid(z) - y;
          g[0] += r;
          g[1] += r * feat;
        }
        return f;
      },
      new Float64Array(2),
      { gradTol: 1e-8, relTol: 0 },
    ).x;
  const x = fit(0);
  assert.ok(Math.abs(x[0] - logit(0.5)) < 1e-5);
  assert.ok(Math.abs(x[1] - (logit(0.7) - logit(0.5))) < 1e-5);
  const shrunk = fit(100);
  assert.ok(shrunk[1] > 0 && shrunk[1] < x[1]);
});
