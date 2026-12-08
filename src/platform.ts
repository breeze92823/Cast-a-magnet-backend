// What only the game server may tell Boxity: leaderboard scores, profile stats, Game Ribbons and
// the event knobs. Needs the BLOXITY_REPORT_TOKEN + BLOXITY_GAME_ID hosting injects; without them
// (local dev, tests) every call is a no-op. Values come from the sanitised save, never a raw packet.
import { apiUrl, GAME_SLUG } from "./bloxity.js";
import type { PlayerDoc } from "./db.js";

const REPORT_MS = 20_000; // Boxity asks for scores every 10-30 s
const KNOBS_MS = 60_000;
const BATCH = 200;
// Above these Boxity rejects a stat (it is not clamped), so such a value is left out.
const STAT_LIMIT = { number: 1e9, currency: 1e12 };

export const BOARDS = [
  { id: "money", label: "Richest", format: "compact", mode: "best" },
  { id: "rebirths", label: "Rebirths", format: "number", mode: "best" },
  { id: "discoveries", label: "Discoveries", format: "number", mode: "best" },
];

const STATS = [
  { key: "money", label: "Cash", type: "currency", sortOrder: 1 },
  { key: "rebirths", label: "Rebirths", type: "number", sortOrder: 2 },
  { key: "discoveries", label: "Discoveries", type: "number", sortOrder: 3 },
  { key: "magnets", label: "Magnets Owned", type: "number", sortOrder: 4 },
];

export interface Progress {
  money: number;
  rebirths: number;
  discoveries: number;
  magnets: number;
  pets: number;
  floors: number;
}

export const BADGES: { key: string; name: string; description: string; icon: string; rarity: string; test: (p: Progress) => boolean }[] = [
  { key: "first_catch", name: "First Catch", description: "Reel in your first treasure.", icon: "🧲", rarity: "common", test: (p) => p.discoveries >= 1 },
  { key: "new_magnet", name: "Upgraded", description: "Buy a magnet from the Magnet shop.", icon: "🛒", rarity: "common", test: (p) => p.magnets >= 1 },
  { key: "pet_owner", name: "Best Friend", description: "Hatch your first pet.", icon: "🥚", rarity: "uncommon", test: (p) => p.pets >= 1 },
  { key: "collector", name: "Collector", description: "Make 25 discoveries.", icon: "📖", rarity: "rare", test: (p) => p.discoveries >= 25 },
  { key: "millionaire", name: "Millionaire", description: "Hold $1,000,000.", icon: "💰", rarity: "rare", test: (p) => p.money >= 1e6 },
  { key: "reborn", name: "Reborn", description: "Rebirth for the first time.", icon: "🔁", rarity: "epic", test: (p) => p.rebirths >= 1 },
  { key: "tower", name: "Dock Tycoon", description: "Build a second floor on your dock.", icon: "🏗️", rarity: "epic", test: (p) => p.floors >= 2 },
];

// The knobs Boxity events may turn. The client applies exactly these keys (src/knobs.js).
export const KNOBS = [
  { key: "coins", kind: "multiplier", group: "reward", role: "coins", label: "Cash", describe: "Multiplies treasure sales and crew earnings.", min: 1, max: 3, step: 0.5, tags: ["generous", "any"], visible: true },
  { key: "luck", kind: "multiplier", group: "reward", label: "Luck", describe: "Multiplies fishing luck.", min: 1, max: 3, step: 0.5, tags: ["generous", "any"], visible: true },
  { key: "moveSpeed", kind: "number", group: "rules", role: "moveSpeed", label: "Walk speed", describe: "How fast players walk.", min: 1, max: 1.5, step: 0.1, default: 1, tags: ["chaotic", "any"], visible: true },
  { key: "jumpPower", kind: "number", group: "rules", role: "jumpPower", label: "Jump power", describe: "How high players jump.", min: 1, max: 1.4, step: 0.1, default: 1, tags: ["chaotic", "any"], visible: true },
  { key: "timeOfDay", kind: "choice", group: "look", role: "timeOfDay", label: "Time of day", describe: "Day or night over the docks.", choices: ["day", "night"], default: "day", tags: ["spooky", "cozy", "any"], visible: false },
];

const hosted = () => (process.env.BLOXITY_REPORT_TOKEN && process.env.BLOXITY_GAME_ID ? { token: process.env.BLOXITY_REPORT_TOKEN, gameId: process.env.BLOXITY_GAME_ID } : null);

async function call(path: string, body?: object, log = false): Promise<any> {
  const h = hosted();
  if (!h) return null;
  try {
    const res = await fetch(`${apiUrl()}${path.replace("{id}", encodeURIComponent(h.gameId))}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.token}` },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const json: any = await res.json().catch((): any => null);
    if (!res.ok) console.warn("[platform]", path, res.status, JSON.stringify(json));
    else if (log) console.log("[platform]", path, JSON.stringify(json));
    return res.ok ? json : null;
  } catch (err) {
    console.warn("[platform]", path, (err as Error)?.message);
    return null;
  }
}

const gameSlug = GAME_SLUG;

// --- Players ---------------------------------------------------------------------------
interface Tracked {
  userId: string;
  progress: Progress;
  dirty: boolean;
  badges: Set<string> | null; // null until Boxity said which they have
  gone: boolean; // left the game
}
const players = new Map<string, Tracked>(); // user id -> latest saved progress

export function progressOf(doc: Partial<PlayerDoc> | null, prev?: Progress): Progress {
  return {
    money: doc?.money ?? prev?.money ?? 0,
    rebirths: doc?.rebirths ?? prev?.rebirths ?? 0,
    discoveries: doc?.index?.length ?? prev?.discoveries ?? 0,
    magnets: doc?.magnets?.length ?? prev?.magnets ?? 0,
    pets: doc?.pets?.length ?? prev?.pets ?? 0,
    floors: doc?.floors ?? prev?.floors ?? 1,
  };
}

const statValues = (p: Progress) => {
  const out: Record<string, number> = {};
  for (const s of STATS) {
    const v = p[s.key as keyof Progress];
    if (Number.isFinite(v) && v >= 0 && v <= STAT_LIMIT[s.type as keyof typeof STAT_LIMIT]) out[s.key] = v;
  }
  return out;
};

// A batch Boxity did not take is marked dirty again, so the next round sends it. The answers are
// logged: they count what was accepted and what was dropped, and why.
async function report(list: Tracked[]) {
  for (const t of list) t.dirty = false;
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    let ok = !!(await call("/v1/games/{id}/stats", { definitions: STATS, players: batch.map((t) => ({ userId: `legion_${t.userId}`, values: statValues(t.progress) })) }, true));
    const scores = batch.flatMap((t) => BOARDS.map((b) => ({ board: b.id, userId: `legion_${t.userId}`, score: t.progress[b.id as keyof Progress] })));
    for (let j = 0; j < scores.length; j += BATCH) {
      if (!(await call("/v1/leaderboards/hosted/{id}/report", { boards: BOARDS, scores: scores.slice(j, j + BATCH) }, true))) ok = false;
    }
    if (!ok) for (const t of batch) t.dirty = true;
  }
}

export async function flushReports() {
  const dirty = [...players.values()].filter((t) => t.dirty);
  if (dirty.length) await report(dirty);
  // Players who left are kept only until their last values are through.
  for (const t of dirty) if (t.gone && !t.dirty && players.get(t.userId) === t) players.delete(t.userId);
}

async function award(t: Tracked) {
  if (!t.badges) return;
  const earned = BADGES.filter((b) => !t.badges!.has(b.key) && b.test(t.progress));
  if (!earned.length) return;
  for (const b of earned) t.badges.add(b.key); // optimistic: awarding twice is harmless
  const res = await call("/v1/game-badges/hosted/{id}/award", { gameSlug, awards: earned.map((b) => ({ userId: `legion_${t.userId}`, key: b.key })) });
  if (!res) for (const b of earned) t.badges.delete(b.key);
}

// A signed-in player's save was read: start tracking, and give badges already reached.
export async function playerLoaded(userId: string, doc: Partial<PlayerDoc> | null) {
  if (!hosted()) return;
  const t: Tracked = { userId, progress: progressOf(doc), dirty: !!doc, badges: null, gone: false };
  players.set(userId, t);
  const res = await call("/v1/game-badges/hosted/{id}/owned", { gameSlug, userIds: [`legion_${userId}`] });
  if (!res) return;
  t.badges = new Set<string>(res.owned?.[userId] ?? res.owned?.[`legion_${userId}`] ?? []);
  await award(t);
}

export function playerSaved(userId: string, patch: Partial<PlayerDoc>) {
  const t = players.get(userId);
  if (!t) return;
  t.progress = progressOf(patch, t.progress);
  t.dirty = true;
  void award(t);
  // The save sent while closing the tab is stored after the player has already left.
  if (t.gone) void flushReports();
}

// The player really left: flush their last values.
export function playerGone(userId: string) {
  const t = players.get(userId);
  if (!t) return;
  t.gone = true;
  void flushReports();
}

// --- Events ----------------------------------------------------------------------------
export type KnobValues = Record<string, number | string | boolean>;
let knobs: KnobValues | null = null;
const knobListeners = new Set<(v: KnobValues) => void>();
export const liveKnobs = () => knobs;
export function onKnobs(fn: (v: KnobValues) => void) {
  knobListeners.add(fn);
  return () => knobListeners.delete(fn);
}

async function pollKnobs() {
  const res = await call(`/v1/game-events/hosted/{id}/active?gameSlug=${encodeURIComponent(gameSlug)}`);
  if (!res?.knobs || JSON.stringify(res.knobs) === JSON.stringify(knobs)) return;
  knobs = res.knobs;
  for (const fn of knobListeners) fn(knobs!);
}

// Declares badges and knobs once, then reports and polls every minute. Call after listen().
export function installPlatform() {
  if (!hosted()) {
    const missing = ["BLOXITY_REPORT_TOKEN", "BLOXITY_GAME_ID"].filter((k) => !process.env[k]);
    console.log(`[platform] off (not set: ${missing.join(", ")}). Normal locally; on Boxity hosting the leaderboards, stats and ribbons stay empty without them.`);
    return;
  }
  void call("/v1/game-badges/hosted/{id}/declare", { gameSlug, badges: BADGES.map(({ test, ...b }) => b) }, true);
  void call("/v1/game-events/hosted/{id}/declare", { gameSlug, knobs: KNOBS }, true).then(pollKnobs);
  setInterval(() => void pollKnobs(), KNOBS_MS).unref();
  setInterval(() => void flushReports(), REPORT_MS).unref();
}
