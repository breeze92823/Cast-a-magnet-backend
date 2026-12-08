// The in-game leaderboards (client leaderboards.js): the top saved players per stat, merged with
// the room's live values so a change shows before (or without) the database. Signed-in players
// only, like the Boxity boards (platform.ts); account ids never leave the server.
import { LEADERBOARD_CACHE_MS, LEADERBOARD_ROWS } from "./constants.js";
import { getPlayers } from "./db.js";

export const LEADERBOARD_STATS = ["money", "rebirths", "discoveries"] as const;
type Stat = (typeof LEADERBOARD_STATS)[number];

export type Entry = { name: string } & Record<Stat, number>;
export type LiveEntry = Entry & { userId: string };
export type Row = { name: string; value: number; sid?: string }; // sid: set when they are in this room
export type Boards = Record<Stat, Row[]>;

type Saved = Record<Stat, (Entry & { userId: string })[]>;

let cache: { at: number; from: unknown; saved: Promise<Saved> } | null = null;

async function query(): Promise<Saved> {
  const out: Saved = { money: [], rebirths: [], discoveries: [] };
  const players = getPlayers();
  if (!players) return out;
  await Promise.all(
    LEADERBOARD_STATS.map(async (stat) => {
      try {
        const docs = await players
          .find({ [stat]: { $gt: 0 } }, { projection: { username: 1, money: 1, rebirths: 1, discoveries: 1 } })
          .sort({ [stat]: -1 })
          .limit(LEADERBOARD_ROWS)
          .toArray();
        out[stat] = docs.map((d) => ({ userId: d._id, name: d.username || "Player", money: d.money ?? 0, rebirths: d.rebirths ?? 0, discoveries: d.discoveries ?? 0 }));
      } catch (err) {
        console.warn("[leaderboard] query failed", stat, (err as Error)?.message);
      }
    }),
  );
  return out;
}

// One database read per LEADERBOARD_CACHE_MS for the whole process, however many rooms ask.
function saved(): Promise<Saved> {
  const from = getPlayers();
  if (!cache || cache.from !== from || Date.now() - cache.at >= LEADERBOARD_CACHE_MS) cache = { at: Date.now(), from, saved: query() };
  return cache.saved;
}

// `live` is the room's signed-in players by session id; their values replace the saved ones.
export async function boards(live: Map<string, LiveEntry>): Promise<Boards> {
  const stored = await saved();
  const out = {} as Boards;
  for (const stat of LEADERBOARD_STATS) {
    const byUser = new Map<string, Row>();
    for (const e of stored[stat]) byUser.set(e.userId, { name: e.name, value: e[stat] });
    for (const [sid, e] of live) byUser.set(e.userId, { name: e.name, value: e[stat], sid });
    out[stat] = [...byUser.values()]
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, LEADERBOARD_ROWS);
  }
  return out;
}

// Test-only seam.
export function __clearLeaderboardCacheForTest(): void {
  cache = null;
}
