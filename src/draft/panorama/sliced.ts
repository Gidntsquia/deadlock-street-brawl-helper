import { type Job, jobOf, slice, type Steps } from '../core/slices.ts';

export interface Ran {
  slices: number;
  workMs: number;
}
let running: Job<unknown> | null = null;
export const jobRunning = (): boolean => !!running;
export function cancelJob(): void {
  running = null;
}
export function runJob<T>(steps: Steps<T>, done: (value: T, ran: Ran) => void, failed: (error: unknown) => void): void {
  const job = jobOf(steps, Date.now());
  running = job;
  const go = (): void => {
    if (running !== job) return;
    let result: IteratorResult<void, T>;
    try {
      result = slice(job, Date.now);
    } catch (e) {
      running = null;
      return failed(e);
    }
    if (!result.done) return void $.Schedule(0, go);
    running = null;
    done(result.value, { slices: job.slices, workMs: job.workMs });
  };
  $.Schedule(0, go);
}
