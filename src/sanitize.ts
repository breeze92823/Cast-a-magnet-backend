import {
  CURRENCY_MAX, REBIRTHS_MAX, PLAY_SECONDS_MAX, INDEX_MAX, INDEX_KEY_PATTERN, OWNED_MAX, PETS_MAX, PET_TIERS_MAX,
  PET_SLOTS_MAX, GIFTS_MAX, POTION_KINDS_MAX, POTION_COUNT_MAX, ID_PATTERN, FREE_MAGNET, BAG_MAX,
  SLOTS_BOUGHT_MAX, DAY_INDEX_MAX, LEVEL_MAX, FLOORS_MAX, PITY_MAX, TOKENS_MAX, POTION_SECONDS_MAX, UPGRADE_IDS, PERK_IDS, DISPLAY_MAX,
} from "./constants.js";
import type { PlayerDoc, SavedCatch, SavedDisplay, SavedPet } from "./db.js";

export function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
export function clampNum(v: number, max: number): number {
  return Math.min(max, Math.max(0, v));
}
export function clampInt(v: number, max: number, min = 0): number {
  return Math.min(max, Math.max(min, Math.floor(v)));
}
function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);

// Catalog ids (magnets, pet / crew kinds): slug strings, no duplicates, bounded count.
export function sanitizeIds(raw: unknown, max = OWNED_MAX): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isId))].slice(0, max);
}

// Owned pets { kind, tier, equipped, locked }: slug kinds, integer tiers, at most PETS_MAX, and no
// more than `slots` of them equipped (the extra ones are unequipped, never dropped).
export function sanitizePets(raw: unknown, slots = PET_SLOTS_MAX): SavedPet[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedPet[] = [];
  let equipped = 0;
  for (const p of raw) {
    if (out.length >= PETS_MAX) break;
    if (!isObject(p) || !isId(p.kind) || !Number.isInteger(p.tier) || (p.tier as number) < 0 || (p.tier as number) >= PET_TIERS_MAX) continue;
    const on = p.equipped === true && equipped < slots;
    if (on) equipped++;
    out.push({ kind: p.kind, tier: p.tier as number, equipped: on, locked: p.locked === true });
  }
  return out;
}

// Potion counts { id: n }: slug ids, whole non-negative counts, bounded kinds.
function sanitizePotions(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  for (const [id, n] of Object.entries(raw)) {
    if (Object.keys(out).length >= POTION_KINDS_MAX) break;
    if (isId(id) && finite(n)) out[id] = clampInt(n, POTION_COUNT_MAX);
  }
  return out;
}

// Levels for the known ids only: whole numbers 0..LEVEL_MAX.
function sanitizeLevels(raw: unknown, ids: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  for (const id of ids) {
    const n = raw[id];
    if (finite(n)) out[id] = clampInt(n, LEVEL_MAX);
  }
  return out;
}

// Unsold treasure { id, kg, value, mutation, fav }: slug ids, bounded numbers, at most BAG_MAX
// (the newest are kept).
export function sanitizeBag(raw: unknown): SavedCatch[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedCatch[] = [];
  for (const c of raw) {
    if (!isObject(c) || !isId(c.id) || !finite(c.kg) || !finite(c.value)) continue;
    out.push({ id: c.id, kg: clampNum(c.kg, CURRENCY_MAX), value: clampNum(c.value, CURRENCY_MAX), mutation: isId(c.mutation) ? c.mutation : "", fav: c.fav === true });
  }
  return out.slice(-BAG_MAX);
}

// Displayed treasure { s, id, kg, value, mutation, fav }: one per stand.
export function sanitizeDisplays(raw: unknown): SavedDisplay[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<number, SavedDisplay>();
  for (const d of raw) {
    if (!isObject(d) || !Number.isInteger(d.s) || (d.s as number) < 0 || (d.s as number) >= DISPLAY_MAX) continue;
    const [c] = sanitizeBag([d]);
    if (c) out.set(d.s as number, { s: d.s as number, ...c });
  }
  return [...out.values()];
}

// The game is client-authoritative -- no server-side gameplay validation. What IS enforced:
// shape and bounds, so a malformed payload can never corrupt this player's own Mongo document.
// A forged number can only ever affect the sender's own save.
export function sanitizeProgress(raw: unknown): Partial<PlayerDoc> | null {
  if (!isObject(raw)) return null;
  const out: Partial<PlayerDoc> = {};

  if (finite(raw.money)) out.money = clampNum(raw.money, CURRENCY_MAX);
  if (finite(raw.rebirths)) out.rebirths = clampInt(raw.rebirths, REBIRTHS_MAX);
  if (typeof raw.autoRebirth === "boolean") out.autoRebirth = raw.autoRebirth;
  if (finite(raw.lastSeen)) out.lastSeen = clampInt(raw.lastSeen, Date.now() + 10 * 60 * 1000);

  // Fishing: the Index of discoveries and whether the tutorial is done (it never un-does).
  if (Array.isArray(raw.index)) {
    out.index = [...new Set(raw.index.filter((k): k is string => typeof k === "string" && INDEX_KEY_PATTERN.test(k)))].slice(0, INDEX_MAX);
  }
  if (raw.tutorialDone === true) out.tutorialDone = true;

  // Sell shop: the unsold treasure.
  if (raw.bag !== undefined) out.bag = sanitizeBag(raw.bag);

  if (raw.displays !== undefined) out.displays = sanitizeDisplays(raw.displays);

  // Magnet shop: owned magnet ids + the equipped one (owned, or the free starter).
  if (raw.magnets !== undefined) out.magnets = sanitizeIds(raw.magnets);
  if (isId(raw.magnet) && (raw.magnet === FREE_MAGNET || !out.magnets || out.magnets.includes(raw.magnet))) out.magnet = raw.magnet;

  if (raw.pets !== undefined) out.pets = sanitizePets(raw.pets);
  if (raw.eggsSeen !== undefined) out.eggsSeen = sanitizeIds(raw.eggsSeen);
  if (finite(raw.giftTime)) out.giftTime = clampInt(raw.giftTime, PLAY_SECONDS_MAX);
  if (raw.giftsClaimed !== undefined) {
    const claimed = Array.isArray(raw.giftsClaimed) ? raw.giftsClaimed.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < GIFTS_MAX) : [];
    out.giftsClaimed = [...new Set(claimed)];
  }
  if (raw.potions !== undefined) {
    out.potions = sanitizePotions(raw.potions);
    for (const id of Object.keys(out.potions)) out.potions[id] = Math.min(out.potions[id], POTION_SECONDS_MAX);
  }

  // Plaza shops: upgrades, Rebirth Shop, crew, Merchant, dock floors.
  if (raw.upgrades !== undefined) out.upgrades = sanitizeLevels(raw.upgrades, UPGRADE_IDS);
  if (raw.perks !== undefined) out.perks = sanitizeLevels(raw.perks, PERK_IDS);
  if (finite(raw.tokens)) out.tokens = clampInt(raw.tokens, TOKENS_MAX);
  if (raw.crew !== undefined) out.crew = sanitizePets(raw.crew);
  if (raw.crewSeen !== undefined) out.crewSeen = sanitizeIds(raw.crewSeen);
  if (isObject(raw.merchant) && finite(raw.merchant.window)) {
    out.merchant = { window: clampInt(raw.merchant.window, Number.MAX_SAFE_INTEGER), bought: sanitizePotions(raw.merchant.bought) };
  }
  if (typeof raw.autoOpen === "boolean") out.autoOpen = raw.autoOpen;
  if (isObject(raw.autoSell)) {
    const level = (v: unknown) => (finite(v) ? clampInt(v, LEVEL_MAX) : 0);
    out.autoSell = { egg: level(raw.autoSell.egg), chest: level(raw.autoSell.chest) };
  }
  if (finite(raw.floors)) out.floors = clampInt(raw.floors, FLOORS_MAX, 1);
  if (isObject(raw.pity) && finite(raw.pity.rare) && finite(raw.pity.legend)) {
    out.pity = { rare: clampInt(raw.pity.rare, PITY_MAX, -1), legend: clampInt(raw.pity.legend, PITY_MAX) };
  }

  // HUD windows: gifts, bounties, bought slots, offline Daily Login fallback.
  if (finite(raw.giftDay)) out.giftDay = clampInt(raw.giftDay, DAY_INDEX_MAX);
  if (raw.potionBag !== undefined) out.potionBag = sanitizePotions(raw.potionBag);
  if (finite(raw.bountyDay)) out.bountyDay = clampInt(raw.bountyDay, DAY_INDEX_MAX);
  if (raw.bountyProgress !== undefined) {
    const progress: Record<string, number> = {};
    if (isObject(raw.bountyProgress)) {
      for (const [id, n] of Object.entries(raw.bountyProgress).slice(0, OWNED_MAX)) if (isId(id) && finite(n)) progress[id] = clampNum(n, CURRENCY_MAX);
    }
    out.bountyProgress = progress;
  }
  if (raw.bountyClaimed !== undefined) out.bountyClaimed = sanitizeIds(raw.bountyClaimed);
  if (finite(raw.petSlotsBought)) out.petSlotsBought = clampInt(raw.petSlotsBought, SLOTS_BOUGHT_MAX);
  if (finite(raw.crewSlotsBought)) out.crewSlotsBought = clampInt(raw.crewSlotsBought, SLOTS_BOUGHT_MAX);
  if (isObject(raw.dailyLocal) && finite(raw.dailyLocal.day) && finite(raw.dailyLocal.last)) {
    const claimed = Array.isArray(raw.dailyLocal.claimed) ? raw.dailyLocal.claimed.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < GIFTS_MAX) : [];
    out.dailyLocal = { day: clampInt(raw.dailyLocal.day, DAY_INDEX_MAX), last: clampInt(raw.dailyLocal.last, DAY_INDEX_MAX), claimed: [...new Set(claimed)] };
  }
  return out;
}
