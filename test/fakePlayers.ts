import type { Collection } from "mongodb";

import type { PlayerDoc } from "../src/db.js";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Just what WorldRoom calls: findOne(), updateOne() (upsert, $set, $setOnInsert) and the
// leaderboard's find({ stat: { $gt } }).sort().limit().toArray().
// Reads wait for release(), so a test registers its message handlers before the load answers.
export function fakePlayers(seed: PlayerDoc[] = []) {
  const docs = new Map<string, PlayerDoc>(seed.map((d) => [d._id, d]));
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const fake = {
    docs,
    gate,
    release,
    async findOne(filter: { _id: string }) {
      await gate;
      return docs.get(filter._id) ?? null;
    },
    find(filter: Record<string, { $gt: number }>) {
      const [[stat, { $gt }]] = Object.entries(filter);
      let rows: any[] = [...docs.values()].filter((d: any) => d[stat] > $gt);
      const cursor = {
        sort: () => (rows.sort((a, b) => b[stat] - a[stat]), cursor),
        limit: (n: number) => ((rows = rows.slice(0, n)), cursor),
        toArray: async () => rows,
      };
      return cursor;
    },
    async updateOne(filter: { _id: string }, update: any, options: any) {
      const existing = docs.get(filter._id);
      if (!existing && !options?.upsert) return { modifiedCount: 0 };
      const next: any = { ...(existing ?? { _id: filter._id, ...(update.$setOnInsert ?? {}) }), ...(update.$set ?? {}) };
      docs.set(filter._id, next);
      return { modifiedCount: 1 };
    },
  };
  return fake as unknown as Collection<PlayerDoc> & { docs: Map<string, PlayerDoc>; gate: Promise<void>; release: () => void };
}
