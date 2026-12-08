// Keep in step with the client's src/config.js by hand.
// One dock each: the plaza has DOCK_COUNT of them (client DOCKS.count), so a room holds that many.
export const ROOM_MAX_CLIENTS = 8;
export const DOCK_COUNT = ROOM_MAX_CLIENTS;

// Longest accepted strings.
export const NAME_MAX = 64;
// Profile picture URL (Bloxity `pfp`), kept on the roster.
export const PFP_MAX_LEN = 512;

// Remote players: the Bloxity look { k: outfit key, e: equipped ids, p: proportions } as JSON, the
// equipped pets "kind:tier,..", the client's world (m) and its fishing states (client fishing.js).
export const LOOK_MAX_LEN = 3000;
export const PETS_SYNC_PATTERN = /^[A-Za-z0-9_:,-]{0,256}$/;
export const EMOTE_PATTERN = /^[A-Za-z0-9_-]{0,64}$/;
export const WORLD_LIMIT = 500;
export const FISHING_STATES = ["free", "ready", "charging", "casting", "diving", "hooked", "reeling", "reveal", "lost"];

// Colyseus drops the whole connection for a WebSocket message above this (default 4 KB).
export const MAX_PAYLOAD_BYTES = 128 * 1024;

// How long a dropped connection (WiFi blip, backgrounded tab) may reconnect with the same session.
export const RECONNECT_SECONDS = 20;

// Upper bounds for saved values, so a forged payload cannot store a bogus number. Generous
// ceilings, not game rules: the dearest magnet costs ~8.8e15 (client MAGNETS).
export const CURRENCY_MAX = 1e33; // money ($)
export const REBIRTHS_MAX = 1e9;
export const PLAY_SECONDS_MAX = 31_536_000; // ~1 year

// Owned catalog ids (client magnets 38, pet / crew kinds), with slack.
export const OWNED_MAX = 256;
// Index of discoveries: one "item|mutation" key each (client items x mutations), with slack.
export const INDEX_MAX = 1024;
export const INDEX_KEY_PATTERN = /^[A-Za-z0-9_-]{1,32}\|[A-Za-z0-9_-]{0,32}$/;
// Pets (client PETS): at most PETS_MAX owned, PET_TIERS_MAX craft tiers, slots / storage the
// counters can grow to.
export const PETS_MAX = 1000;
export const PET_TIERS_MAX = 16;
export const PET_SLOTS_MAX = 50;
// Online Gifts (client GIFTS.list, 12 of them): claimed indexes and potion counts.
export const GIFTS_MAX = 64;
export const POTION_KINDS_MAX = 32;
export const POTION_COUNT_MAX = 1e9;
// Daily Reward (client DAILY.days): days in one calendar cycle.
export const DAILY_DAYS = 7;

// Ids from the client's catalogs (magnets, pets, crew, treasure, potions): slugs, so nothing odd is
// stored.
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

// The client's per-browser fallback id for players who are not signed in to Bloxity.
// Guests are never persisted.
export const GUEST_ID_PREFIX = "guest-";

// Magnet shop (client MAGNETS.list in config.js, 38 magnets): the free starter is owned by
// everyone without being listed, so it may be equipped without appearing in `magnets`.
export const FREE_MAGNET = "rusty";

// Sell shop (client SELL in config.js): most unsold treasure a save keeps, and the market
// multiplier on sales (market.ts), which changes every MARKET_PERIOD_MS.
export const BAG_MAX = 500;

// Plaza shops (client config.js UPGRADES, PERKS, SUMMON, MERCHANT, DOCKS.floors): ceilings on
// upgrade / perk levels, dock floors, Rebirth Tokens, a potion's remaining seconds and restock ids.
export const LEVEL_MAX = 64;
// HUD windows (client src/ui): extra pet / crew slots bought, and UTC day indexes.
export const SLOTS_BOUGHT_MAX = 5;
export const DAY_INDEX_MAX = 1e6;
export const FLOORS_MAX = 16;
// Treasure on the dock's display stands (client progression.js): 8 stands a floor.
export const DISPLAY_MAX = FLOORS_MAX * 8;
// The roster's "stand:item:mutation,.." string.
export const STANDS_SYNC_PATTERN = /^[A-Za-z0-9_:,-]{0,2048}$/;
export const PITY_MAX = 1e9; // bad-luck cast counters (client FISHING.pity)
export const TOKENS_MAX = 1e9;
export const POTION_SECONDS_MAX = 24 * 3600;
export const UPGRADE_IDS = ["luck", "rope", "reel"] as const;
export const PERK_IDS = ["walk", "fish", "mutation", "payout", "offline", "auto"] as const;
export const MARKET_PERIOD_MS = 30 * 1000;
export const MARKET_MIN = 0.5;
export const MARKET_MAX = 1.5;

// In-game leaderboards (leaderboard.ts): rows per board, how often a room sends them, and how long
// one database read is reused.
export const LEADERBOARD_ROWS = 10;
export const LEADERBOARD_REFRESH_MS = 10_000;
export const LEADERBOARD_CACHE_MS = 5_000;
