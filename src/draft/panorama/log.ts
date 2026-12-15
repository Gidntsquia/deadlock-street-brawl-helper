export const loadedAt = Date.now();

export function say(kind: string, value: unknown): void {
  const s =
    typeof value === 'string'
      ? value
      : JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? { t: Date.now() - loadedAt, ...value } : value);
  const parts = Math.max(1, Math.ceil(s.length / 400));
  try {
    for (let i = 0; i < parts; i++) $.Msg(`SBH ${kind} ${i + 1}/${parts}: ${s.slice(i * 400, (i + 1) * 400)}`);
  } catch (e) {
    return;
  }
}

const errors = new Set<string>();
export function fail(where: string, e: unknown): void {
  const m = `${where}: ${String((e as { message?: unknown } | null)?.message ?? e).slice(0, 200)}`;
  if (errors.has(m) || errors.size > 20) return;
  errors.add(m);
  say('error', m);
}
