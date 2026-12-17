export const SLICE_MS = 25;
export type Steps<T> = Generator<void, T, void>;
export interface Job<T> {
  steps: Steps<T>;
  slices: number;
  workMs: number;
  startedAt: number;
}

export const jobOf = <T>(steps: Steps<T>, startedAt: number): Job<T> => ({ steps, slices: 0, workMs: 0, startedAt });

export function finish<T>(steps: Steps<T>): T {
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

export function slice<T>(job: Job<T>, now: () => number): IteratorResult<void, T> {
  const from = now();
  let at = from;
  job.slices++;
  for (;;) {
    const result = job.steps.next();
    const then = now();
    const step = then - at;
    at = then;
    if (result.done || at - from + step > SLICE_MS) {
      job.workMs += at - from;
      return result;
    }
  }
}
