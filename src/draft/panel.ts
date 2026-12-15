export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const ctx: Panel = $.GetContextPanel();
export const loadedAt = Date.now();

export const tryGet = <T>(fn: () => T): T | null => {
  try {
    const v = fn();
    return v === undefined ? null : v;
  } catch (e) {
    return null;
  }
};
export const find = (p: Panel | null, id: string): Panel | null => (p ? tryGet(() => p.FindChildTraverse(id)) : null);
export const has = (p: Panel | null, cls: string): boolean => !!p && tryGet(() => p.BHasClass(cls)) === true;
export const hoverStyle = (p: Panel | null): boolean => !!p && tryGet(() => p.BHasHoverStyle()) === true;
export const text = (p: Panel | null): string => (p ? String(tryGet(() => p.text) ?? '') : '');
export const parentOf = (p: Panel): Panel | null => tryGet(() => p.GetParent());
export function kids(p: Panel | null): Panel[] {
  const out: Panel[] = [];
  if (!p) return out;
  const n = Number(tryGet(() => p.GetChildCount())) || 0;
  for (let i = 0; i < n; i++) {
    const c = tryGet(() => p.GetChild(i));
    if (c) out.push(c);
  }
  return out;
}
export function setClass(p: Panel | null, cls: string, on: boolean): void {
  if (!p) return;
  tryGet(() => (on ? p.AddClass(cls) : p.RemoveClass(cls)));
}
export function setText(p: Panel | null, t: string): void {
  if (p && text(p) !== t) tryGet(() => (p.text = t));
}

export function say(kind: string, value: unknown): void {
  const s =
    typeof value === 'string'
      ? value
      : JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? { t: Date.now() - loadedAt, ...value } : value);
  const parts = Math.max(1, Math.ceil(s.length / 400));
  for (let i = 0; i < parts; i++) tryGet(() => $.Msg(`SBH ${kind} ${i + 1}/${parts}: ${s.slice(i * 400, (i + 1) * 400)}`));
}
const errors = new Set<string>();
export function fail(where: string, e: unknown): void {
  const m = `${where}: ${String((e as { message?: unknown } | null)?.message ?? e).slice(0, 200)}`;
  if (errors.has(m) || errors.size > 20) return;
  errors.add(m);
  say('error', m);
}

export function cursor(): [number, number] | null {
  const c = tryGet(() => $.MousePosition()) as { [k: string]: unknown } | null;
  if (!c) return null;
  const x = typeof c[0] === 'number' ? c[0] : c.x;
  const y = typeof c[1] === 'number' ? c[1] : c.y;
  return typeof x === 'number' && typeof y === 'number' ? [Math.round(x), Math.round(y)] : null;
}
export const round1 = (b: Box | null): number[] | null => (b ? [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)] : null);

let hudRoot: Panel | null = null;
export function hud(): Panel {
  if (hudRoot) return hudRoot;
  let p = ctx;
  for (let i = 0; i < 40; i++) {
    const up = parentOf(p);
    if (!up) break;
    p = up;
  }
  hudRoot = p;
  return p;
}
const kept = new Map<string, Panel>();
export function hudPanel(id: string): Panel | null {
  const p = kept.get(id) ?? find(hud(), id);
  if (p) kept.set(id, p);
  return p;
}
export const hudAttr = (name: string): string => String(tryGet(() => hud().GetAttributeString(name, '')) ?? '');
export const setHudAttr = (name: string, value: string): void => void tryGet(() => hud().SetAttributeString(name, value));

function offsetTo(p: Panel, stop: Panel | null, depth: number): { x: number; y: number; reached: Panel | null } | null {
  let x = 0;
  let y = 0;
  let q: Panel | null = p;
  for (let i = 0; i < depth && q && q !== stop; i++) {
    const at: Panel = q;
    const dx = tryGet(() => at.actualxoffset);
    const dy = tryGet(() => at.actualyoffset);
    if (typeof dx !== 'number' || typeof dy !== 'number' || !(Math.abs(dx) < 1e7) || !(Math.abs(dy) < 1e7)) return null;
    x += dx;
    y += dy;
    q = parentOf(at);
  }
  return { x, y, reached: q };
}
function sizeOf(p: Panel): { w: number; h: number } | null {
  const w = tryGet(() => p.actuallayoutwidth);
  const h = tryGet(() => p.actuallayoutheight);
  return typeof w === 'number' && typeof h === 'number' && w && h ? { w, h } : null;
}
export function uiScale(): number {
  const s = tryGet(() => ctx.actualuiscale_x);
  return typeof s === 'number' && s ? s : 1;
}
export function relPos(p: Panel | null): Box | null {
  const o = p && offsetTo(p, ctx, 30);
  const size = p && sizeOf(p);
  if (!o || o.reached !== ctx || !size) return null;
  const s = uiScale();
  const r = (n: number): number => Math.round(n / s);
  return { x: r(o.x), y: r(o.y), w: r(size.w), h: r(size.h) };
}
export function absPos(p: Panel | null): Box | null {
  const o = p && offsetTo(p, null, 40);
  const size = p && sizeOf(p);
  return o && size ? { x: o.x, y: o.y, ...size } : null;
}
const placed = new WeakMap<Panel, string>();
export function place(p: Panel | null, b: Box): void {
  if (!p) return;
  const key = `${b.x},${b.y},${b.w},${b.h}`;
  if (placed.get(p) === key) return;
  try {
    p.style.marginLeft = `${b.x}px`;
    p.style.marginTop = `${b.y}px`;
    p.style.width = `${b.w}px`;
    p.style.height = `${b.h}px`;
    placed.set(p, key);
  } catch (e) {
    fail('place', e);
  }
}
