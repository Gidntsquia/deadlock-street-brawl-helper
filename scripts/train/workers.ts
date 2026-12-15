import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

export const PART = '--part';

export function workerCount(): number {
  const n = Number(process.env.SBH_WORKERS ?? Math.min(3, availableParallelism() - 1));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function partOf(args: string[]): { part: number; of: number } | null {
  return args[0] === PART ? { part: Number(args[1]), of: Number(args[2]) } : null;
}

export async function servePart<T>(at: { part: number; of: number }, count: number, one: (i: number) => T | null): Promise<never> {
  const send = (msg: unknown): Promise<void> =>
    new Promise((done) => {
      if (process.send) process.send(msg, () => done());
    });
  for (let i = at.part; i < count; i += at.of) await send({ i, value: one(i) });
  await send({ done: true });
  process.exit(0);
}

export function fromWorkers<T>(script: string, n: number, count: number): Promise<(T | null)[]> {
  const out: (T | null)[] = new Array(count).fill(null);
  return new Promise((resolve, reject) => {
    let left = n;
    for (let part = 0; part < n; part++) {
      const child = fork(script, [PART, String(part), String(n)]);
      let done = false;
      child.on('message', (msg: { i: number; value: T | null } | { done: true }) => {
        if ('done' in msg) done = true;
        else out[msg.i] = msg.value;
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code !== 0 || !done) reject(new Error(`process ${part} of ${n} stopped with exit ${code} before its last set`));
        else if (!--left) resolve(out);
      });
    }
  });
}

type Part = { part: number; of: number };
export function runScript(url: string, work: (at: Part) => Promise<void>, main: (args: string[]) => Promise<void>): void {
  if (process.argv[1] !== fileURLToPath(url)) return;
  const at = partOf(process.argv.slice(2));
  (at ? work(at) : main(process.argv.slice(2))).catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
