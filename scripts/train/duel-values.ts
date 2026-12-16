import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullData } from '../build/bundle-data.ts';
import { parseKv3, type Kv3 } from '../build/vdata-text.ts';
import { EXTRACTED, ROOT } from '../paths.ts';
import { gameFactsOf } from './sets.ts';

export const DUEL_VALUES = join(ROOT, 'data', 'duel-values.json');
const VDATA = join(EXTRACTED, 'vdata', 'scripts');

export interface Gun {
  health: number;
  damage: number;
  cycle: number;
  burst: number;
  burstGap: number;
  clip: number;
  reload: number;
}
export interface Stats {
  damagePct: number;
  fireRatePct: number;
  clipPct: number;
  clip: number;
  health: number;
  baseHealthPct: number;
  maxHealthPct: number;
  bulletResistPct: number;
}
export interface DuelFile {
  source: string;
  items: number[];
  heroes: Record<string, { plain: number[]; enhanced: number[] }>;
}
type Block = { [key: string]: Kv3 };

const STAT_OF: Record<string, keyof Stats> = {
  BaseAttackDamagePercent: 'damagePct',
  BonusFireRate: 'fireRatePct',
  BonusClipSizePercent: 'clipPct',
  BonusClipSize: 'clip',
  BonusHealth: 'health',
  BonusBaseHealth: 'baseHealthPct',
  MaxHealthLossPercent: 'maxHealthPct',
  BulletResist: 'bulletResistPct',
};
const NONE: Stats = { damagePct: 0, fireRatePct: 0, clipPct: 0, clip: 0, health: 0, baseHealthPct: 0, maxHealthPct: 0, bulletResistPct: 0 };

const block = (v: Kv3 | undefined): Block => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v: Kv3 | undefined): Kv3[] => (Array.isArray(v) ? v : []);
const num = (v: Kv3 | undefined): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v) : 0;
  return Number.isFinite(n) ? n : 0;
};

export function gunDps(g: Gun, s: Stats): number {
  const shot = g.damage * (1 + s.damagePct / 100);
  const perSecond = (g.burst / (g.cycle + g.burstGap * (g.burst - 1))) * (1 + s.fireRatePct / 100);
  const clip = Math.max(1, Math.round(g.clip * (1 + s.clipPct / 100)) + s.clip);
  return (shot * clip) / (clip / perSecond + g.reload);
}
export function effectiveHealth(g: Gun, s: Stats): number {
  const health = (g.health * (1 + s.baseHealthPct / 100) + s.health) * (1 + s.maxHealthPct / 100);
  return health / (1 - Math.min(90, s.bulletResistPct) / 100);
}
export function duelValue(g: Gun, s: Stats): number {
  const v = Math.log((gunDps(g, s) * effectiveHealth(g, s)) / (gunDps(g, NONE) * effectiveHealth(g, NONE)));
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
}

export function statsOf(item: Block, enhanced: boolean): Stats {
  const out = { ...NONE };
  for (const [key, raw] of Object.entries(block(item.m_mapAbilityProperties))) {
    const stat = STAT_OF[key];
    const p = block(raw);
    if (stat && !String(p.m_eStatsUsageFlags ?? '').includes('ConditionallyApplied')) out[stat] += num(p.m_strStreetBrawlValue ?? p.m_strValue);
  }
  if (!enhanced) return out;
  for (const tier of list(item.m_vecAbilityUpgrades)) {
    for (const raw of list(block(tier).m_vecPropertyUpgrades)) {
      const up = block(raw);
      const stat = STAT_OF[String(up.m_strPropertyName)];
      if (stat) out[stat] += num(up.m_strBonus);
    }
  }
  return out;
}

export function gunOf(hero: Block, abilities: Block): Gun | null {
  const weapon = block(abilities[String(block(hero.m_mapBoundAbilities).ESlot_Weapon_Primary)]);
  const info = block(Object.values(block(weapon.m_mapWeaponInfos))[0]);
  const gun: Gun = {
    health: num(block(hero.m_mapStartingStats).EMaxHealth),
    damage: num(info.m_flBulletDamage) * Math.max(1, num(info.m_iBullets)),
    cycle: num(info.m_flCycleTime),
    burst: Math.max(1, num(info.m_iBurstShotCount)),
    burstGap: num(info.m_flIntraBurstCycleTime),
    clip: num(info.m_iClipSize),
    reload: num(info.m_reloadDuration),
  };
  return gun.health > 0 && gun.damage > 0 && gun.cycle > 0 && gun.clip > 0 ? gun : null;
}

function main(): void {
  const full = fullData();
  const g = gameFactsOf(full);
  const read = (f: string): Block => block(parseKv3(readFileSync(join(VDATA, `${f}.vdata`), 'utf8')));
  const abilities = read('abilities');
  const heroBlocks = read('heroes');
  const items = full.items.filter((i) => g.draftable(i.id)).sort((a, b) => a.id - b.id);
  const out: DuelFile = {
    source: 'npm run duel: log of gun DPS times effective health with the item over without, from the stat properties of abilities.vdata and heroes.vdata',
    items: items.map((i) => i.id),
    heroes: {},
  };
  let none = 0;
  for (const i of items) if (Object.values(statsOf(block(abilities[i.class_name]), true)).every((v) => v === 0)) none++;
  for (const h of full.heroes) {
    const gun = gunOf(block(heroBlocks[h.class_name]), abilities);
    if (!gun) throw new Error(`no gun or health for ${h.name} in the vdata`);
    const row = (enhanced: boolean): number[] => items.map((i) => duelValue(gun, statsOf(block(abilities[i.class_name]), enhanced)));
    out.heroes[String(h.id)] = { plain: row(false), enhanced: row(true) };
  }
  writeFileSync(DUEL_VALUES, JSON.stringify(out) + '\n');
  console.log(`duel values: ${full.heroes.length} heroes by ${items.length} items in ${DUEL_VALUES}; ${none} items have no gun or health property and get 0`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
