// A demo query is sent once. A job in flight when the fetch stops is polled after the restart, never sent again.
// Runs demo() against a stubbed fetch in a temporary folder; no network.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';

function must<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined);
  return x;
}

const dir = mkdtempSync(join(tmpdir(), 'sbh-drafts-'));
process.env.SBH_DRAFTS_DIR = dir;
const { demo } = await import('../train/drafts-fetch.ts');
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const ROW = { entity_index: 7, id: 'ff00000000000000', rr: 3, t0: 100, t1: 200 };
/** A stand-in for the API: POST answers with the next job id, a poll answers `done` or `failed`. Records every call. */
function stub(state: Record<string, 'done' | 'failed'>): { posts: string[]; polls: string[] } {
  const seen = { posts: [] as string[], polls: [] as string[] };
  let next = 1;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const job = `J${next++}`;
      seen.posts.push(`${JSON.parse(String(init.body)).match_id} ${job}`);
      return new Response(JSON.stringify({ job_id: job }), { status: 200 });
    }
    if (url === 'https://results/x.ndjson.zst') return new Response(zstdCompressSync(Buffer.from(JSON.stringify(ROW) + '\n')));
    const job = must(String(url).split('/').at(-1));
    seen.polls.push(job);
    const status = state[job] ?? 'done';
    return new Response(JSON.stringify(status === 'done' ? { status, result_url: 'https://results/x.ndjson.zst' } : { status, error: 'stopped' }));
  }) as typeof fetch;
  return seen;
}
const postsFile = (): string[] => (existsSync(join(dir, 'posts.jsonl')) ? readFileSync(join(dir, 'posts.jsonl'), 'utf8').trim().split('\n') : []);
const pending = (): { m: number; job: string } | null =>
  existsSync(join(dir, 'pending.json')) ? JSON.parse(readFileSync(join(dir, 'pending.json'), 'utf8')) : null;

test('a job sent before a stop is polled after the restart, not sent again', async () => {
  // first run: the query is sent, the job is written to pending.json before it is polled; the job then ends without rows
  const run1 = stub({ J1: 'failed' });
  const r1 = await demo(333);
  assert.equal(r1.status, 'failed');
  assert.deepEqual(run1.posts, ['333 J1']);
  assert.deepEqual(pending(), { m: 333, job: 'J1' });
  assert.equal(postsFile().length, 1);
  // restart on the same match: pending.json names it, so the job is polled and nothing is sent
  const run2 = stub({});
  const r2 = await demo(333);
  assert.deepEqual(run2.posts, []);
  assert.deepEqual(run2.polls, ['J1']);
  assert.equal(r2.status, 'ok');
  assert.equal(r2.job, 'J1');
  assert.deepEqual(r2.rows, [ROW]);
  assert.equal(postsFile().length, 1);
});

test('a pending job of another match does not stop the next query', async () => {
  writeFileSync(join(dir, 'pending.json'), JSON.stringify({ m: 333, job: 'J1' }));
  // the earlier query an hour back, so the 18.5 s gap between queries (tested in drafts.test.ts) does not slow this test
  const back = postsFile().map((l) => JSON.stringify({ ...JSON.parse(l), at: Date.now() - 3600_000 }));
  writeFileSync(join(dir, 'posts.jsonl'), back.join('\n') + '\n');
  const run = stub({});
  const r = await demo(444);
  assert.equal(r.status, 'ok');
  assert.deepEqual(run.posts, ['444 J1']);
  assert.deepEqual(pending(), { m: 444, job: 'J1' });
  const sent = postsFile().map((l) => JSON.parse(l) as { m: number; status: number });
  assert.deepEqual(
    sent.map((p) => [p.m, p.status]),
    [
      [333, 200],
      [444, 200],
    ],
  );
});

test('past the deadline no demo query is sent', async () => {
  const before = postsFile().length;
  const run = stub({});
  const r = await demo(555, dir, Date.now() - 1);
  assert.equal(r.status, 'deadline');
  assert.deepEqual(run.posts, []);
  assert.equal(postsFile().length, before);
});
