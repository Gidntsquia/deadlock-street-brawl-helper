import { itemTiers } from '@app/src/brawl/tierlist';
import type { BrawlInput } from '@app/src/brawl/types';

/** `file://{images}/upgrades/mods_weapon/ricochet_psd.vtex` or `.../ricochet.psd` -> `mods_weapon/ricochet`; '' when no file name. */
export function imageKey(src: string): string {
  const m = /([A-Za-z0-9_]+)\/([A-Za-z0-9_]+?)(?:_psd|_png)?(?:\.[A-Za-z0-9]+)*["')]*\s*$/.exec(String(src || '').replace(/\\/g, '/'));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : '';
}

/** A Panorama panel as the picture reads see it; a read the panel lacks throws, and `safe` turns that into ''. */
export interface Panel {
  GetImage(): unknown;
  GetImageSrc(): unknown;
  GetAttributeString(name: string, fallback: string): unknown;
  GetAttributeInt(name: string, fallback: number): unknown;
  GetChildCount(): unknown;
  GetChild(i: number): Panel;
  BHasClass(name: string): unknown;
  style: { backgroundImage?: unknown };
  src?: unknown;
  defaultsrc?: unknown;
  image?: unknown;
  paneltype?: unknown;
  id?: unknown;
  contentwidth?: unknown;
  contentheight?: unknown;
}
/** Calls that may give an Image panel's source, tried in this order; the first whose answer names a file wins. */
const IMAGE_READS: [string, (p: Panel) => unknown][] = [
  ['GetImage', (p) => p.GetImage()],
  ['src', (p) => p.src],
  ['defaultsrc', (p) => p.defaultsrc],
  ['GetAttributeString src', (p) => p.GetAttributeString('src', '')],
  ['style.backgroundImage', (p) => p.style.backgroundImage],
  ['GetImageSrc', (p) => p.GetImageSrc()],
  ['image', (p) => p.image],
];
const safe = (fn: () => unknown): string => {
  try {
    const v = fn();
    return v === undefined || v === null || typeof v === 'function' ? '' : String(v);
  } catch (e) {
    return '';
  }
};
/** A bonus picture's source: the first read that names a file, and what every read gave (for the log). */
export function imageSrcOf(img: Panel | null | undefined): { src: string; via: string; tried: Record<string, string> } {
  const tried: Record<string, string> = {};
  let src = '';
  let via = '';
  if (!img) return { src, via, tried };
  for (const [name, fn] of IMAGE_READS) {
    const v = safe(() => fn(img));
    if (v) tried[name] = v.slice(0, 160);
    if (!src && imageKey(v)) {
      src = v;
      via = name;
    }
  }
  return { src, via, tried };
}
/**
 * Everything a script can read of a bonus picture, for the log when no source names an item: its reads, attributes,
 * classes and each child's type, id and classes.
 */
export function bonusProbe(img: Panel | null | undefined, attrs: string[], classes: string[]): Record<string, unknown> {
  if (!img) return { found: false };
  const kidsOf = (p: Panel): Panel[] => {
    const n = Number(safe(() => p.GetChildCount())) || 0;
    const out: Panel[] = [];
    for (let i = 0; i < n && i < 20; i++) {
      try {
        out.push(p.GetChild(i));
      } catch (e) {
        /* gone */
      }
    }
    return out;
  };
  const cls = (p: Panel): string[] => classes.filter((c) => safe(() => p.BHasClass(c)) === 'true');
  const at: Record<string, string> = {};
  for (const k of attrs) {
    const v = safe(() => img.GetAttributeString(k, ''));
    const n = safe(() => img.GetAttributeInt(k, 0));
    if (v || (n && n !== '0')) at[k] = `${v}/${n}`;
  }
  return {
    found: true,
    type: safe(() => img.paneltype),
    id: safe(() => img.id),
    reads: imageSrcOf(img).tried,
    attrs: at,
    cls: cls(img),
    size: [safe(() => img.contentwidth), safe(() => img.contentheight)],
    children: kidsOf(img).map((k) => ({ type: safe(() => k.paneltype), id: safe(() => k.id), cls: cls(k), bg: safe(() => k.style.backgroundImage) })),
  };
}

/**
 * The bonus item a picture shows: the items whose shop image is that file (`images`: image key -> item ids), cut to
 * the tier given (the used-up item's tier) when two share the picture. null when none or still more than one.
 */
export function itemByImage(images: Record<string, number[]>, items: AnyItem[], src: string, tier = 0): AnyItem | null {
  const ids = images[imageKey(src)] ?? [];
  let hits = ids.map((id) => items.find((i) => i.id === id)).filter((i): i is AnyItem => !!i && draftable(i));
  if (hits.length > 1 && tier) hits = hits.filter((i) => i.item_tier === tier);
  return hits.length === 1 ? hits[0] : null;
}

export const norm = (s: string): string =>
  String(s || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

export type AnyItem = BrawlInput['items'][number];
export const draftable = (i: AnyItem): boolean => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name);

const nameMaps = new WeakMap<object, Map<string, AnyItem>>();
/** Item by the exact name a card prints (case and spacing aside); the first of two items under one name. */
export function itemByName(items: AnyItem[], name: string): AnyItem | null {
  let m = nameMaps.get(items);
  if (!m) {
    m = new Map();
    for (const i of items) if (draftable(i) && !m.has(norm(i.name))) m.set(norm(i.name), i);
    nameMaps.set(items, m);
  }
  return m.get(norm(name)) ?? null;
}

const gradeMaps = new WeakMap<object, Map<number, string>>();
/** The plate's letter: the app's tier list grade of the item among its own tier. */
export function gradesOf(tiers: unknown, items: AnyItem[]): Map<number, string> {
  let m = gradeMaps.get(tiers as object);
  if (!m) {
    m = new Map(itemTiers(tiers as Parameters<typeof itemTiers>[0], items).map((r) => [r.subject.id, r.grade as string]));
    gradeMaps.set(tiers as object, m);
  }
  return m;
}

/** Class names of every item `item` is built from, directly or through another item. */
export function componentsOf(items: AnyItem[], item: AnyItem): Set<string> {
  const out = new Set<string>();
  const stack = [...(item.component_items ?? [])];
  while (stack.length && out.size < 20) {
    const c = stack.pop() as string;
    if (out.has(c)) continue;
    out.add(c);
    const it = items.find((i) => i.class_name === c);
    if (it) for (const k of it.component_items ?? []) stack.push(k);
  }
  return out;
}
