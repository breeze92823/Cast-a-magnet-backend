import { MongoClient, type Collection } from "mongodb";

// Bloxity Legion hosting injects MONGODB_URI per game+channel -- an isolated database with
// scoped credentials. A local `npm start` normally has no Mongo reachable, so a missing or
// unreachable URI must degrade to "no persistence" rather than crash the room.

// The persisted client state (what `saveProgress` carries, see sanitize.ts). For a signed-in
// player this document is the only save: the client keeps nothing.
export interface PlayerDoc {
  _id: string; // Bloxity user id -- see WorldRoom.ts (guests are never saved)
  username?: string; // display name as of the last save
  money?: number; // $ (client economy.js): sold treasure, spent in the Magnet shop
  magnets?: string[]; // owned magnet ids (client MAGNETS.list; the free starter is implied)
  magnet?: string; // the equipped magnet (owned, or FREE_MAGNET)
  bag?: SavedCatch[]; // unsold treasure (client Sell shop), at most BAG_MAX
  displays?: SavedDisplay[]; // treasure on the dock's stands
  rebirths?: number;
  autoRebirth?: boolean;
  index?: string[]; // discoveries, "item|mutation" (client fishing/save.js)
  discoveries?: number; // index.length, kept by the server for the leaderboard to sort on
  tutorialDone?: boolean;
  pets?: SavedPet[]; // owned pets, at most PETS_MAX
  eggsSeen?: string[]; // pet kinds ever hatched (the NEW! tag)
  giftTime?: number; // Playtime Gifts clock, s played that UTC day
  giftsClaimed?: number[]; // gift indexes claimed that day
  potions?: Record<string, number>; // Merchant boost -> seconds left (client progression.js)
  // Plaza shops (client progression.js; `pets`, `eggsSeen`, `lastSeen` too).
  upgrades?: Record<string, number>; // Upgrades stall levels (luck, rope, reel)
  perks?: Record<string, number>; // Rebirth Shop levels
  tokens?: number; // Rebirth Tokens
  crew?: SavedPet[]; // owned crew, same shape as pets
  crewSeen?: string[]; // crew ids ever obtained
  merchant?: { window: number; bought: Record<string, number> }; // bought from this restock
  autoOpen?: boolean; // the egg / chest AUTO button is unlocked
  autoSell?: { egg: number; chest: number };
  floors?: number; // dock floors built (1 = just the dock)
  pity?: { rare: number; legend: number }; // bad-luck counters: casts without a Rare (-1 = had one) / a Legendary+
  // HUD windows (client src/ui): gifts, bounties, bought slots, the offline Daily Login fallback.
  giftDay?: number; // UTC day the gift clock belongs to
  potionBag?: Record<string, number>; // potions held, not yet drunk
  bountyDay?: number;
  bountyProgress?: Record<string, number>;
  bountyClaimed?: string[];
  petSlotsBought?: number;
  crewSlotsBought?: number;
  dailyLocal?: { day: number; last: number; claimed: number[] };
  lastSeen?: number; // epoch ms of the last activity
  // Daily Reward (daily.ts): written by the server only, never by saveProgress.
  dailyDay?: number; // days unlocked this cycle
  dailyLast?: number; // UTC day index of the last unlock
  dailyClaimed?: number[]; // claimed day indexes this cycle
  version: number;
  updatedAt: Date;
}

// One unsold catch: its item (client fishing/items.js) and what this one weighs and is worth.
export interface SavedCatch {
  id: string;
  kg: number;
  value: number;
  mutation: string; // "" or a client MUTATIONS_INFO id
  fav: boolean; // favorites are never sold
}

// A catch placed on display stand `s`.
export interface SavedDisplay extends SavedCatch {
  s: number;
}

// One owned pet / crew member: its kind (client PET_BY_ID / CREW_BY_ID) and tier (size x variant).
export interface SavedPet {
  kind: string;
  tier: number;
  equipped: boolean;
  locked: boolean;
}

let client: MongoClient | null = null;
let players: Collection<PlayerDoc> | null = null;

export async function connectDb(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn("[db] MONGODB_URI not set -- player progress will not persist");
    return;
  }
  try {
    client = new MongoClient(uri);
    await client.connect();
    // No dbName passed to .db() -- the injected URI already points at this game+channel's database.
    players = client.db().collection<PlayerDoc>("players");
    console.log("[db] connected to MongoDB");
    void prepareLeaderboards(players);
  } catch (err) {
    console.warn("[db] connect failed -- player progress will not persist:", err);
    client = null;
    players = null;
  }
}

// Indexes for the leaderboard sorts, and `discoveries` for saves written before it existed. A
// failure only slows or thins the boards.
async function prepareLeaderboards(c: Collection<PlayerDoc>): Promise<void> {
  try {
    await c.updateMany({ discoveries: { $exists: false }, index: { $exists: true } }, [{ $set: { discoveries: { $size: "$index" } } }]);
    await Promise.all([c.createIndex({ money: -1 }), c.createIndex({ rebirths: -1 }), c.createIndex({ discoveries: -1 })]);
  } catch (err) {
    console.warn("[db] leaderboard setup failed:", err);
  }
}

// Null whenever Mongo is unset/unreachable -- every caller must treat that as "skip persistence".
export function getPlayers(): Collection<PlayerDoc> | null {
  return players;
}

// Test-only seam: exercise the save/load logic against an in-memory fake collection.
export function __setPlayersForTest(fake: Collection<PlayerDoc> | null): void {
  players = fake;
}
