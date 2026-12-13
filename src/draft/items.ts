import { itemTiers } from '@app/src/brawl/tierlist';
import type { BrawlInput } from '@app/src/brawl/types';

/** `file://{images}/upgrades/mods_weapon/ricochet_psd.vtex` or `.../ricochet.psd` -> `mods_weapon/ricochet`; '' when no file name. */
export function imageKey(src: string): string {
  const m = /([A-Za-z0-9_]+)\/([A-Za-z0-9_]+?)(?:_psd|_png)?(?:\.[A-Za-z0-9]+)*["')]*\s*$/.exec(String(src || '').replace(/\\/g, '/'));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : '';
}

/** Reads that may give an Image panel's source, tried in this order; the first whose answer names a file wins. */
const IMAGE_READS: ((p: Panel) => unknown)[] = [
  (p) => p.GetImage?.(),
  (p) => p.src,
  (p) => p.defaultsrc,
  (p) => p.GetAttributeString('src', ''),
  (p) => p.style.backgroundImage,
  (p) => p.GetImageSrc?.(),
  (p) => p.image,
];
/** A bonus picture's source file, or '' when no read names one (the game has given none so far). */
export function imageSrcOf(img: Panel | null): string {
  if (!img) return '';
  for (const read of IMAGE_READS) {
    let v: unknown;
    try {
      v = read(img);
    } catch (e) {
      // a read this panel type lacks throws: try the next
      continue;
    }
    const s = v === undefined || v === null || typeof v === 'function' ? '' : String(v);
    if (imageKey(s)) return s;
  }
  return '';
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
