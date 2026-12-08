import { Room, Client, CloseCode } from "colyseus";
import { WorldState, PlayerState } from "./schema/WorldState.js";
import {
  DOCK_COUNT, EMOTE_PATTERN, FISHING_STATES, FLOORS_MAX, GUEST_ID_PREFIX, LEADERBOARD_REFRESH_MS, LOOK_MAX_LEN, NAME_MAX, PETS_SYNC_PATTERN, PFP_MAX_LEN, RECONNECT_SECONDS,
  ROOM_MAX_CLIENTS, STANDS_SYNC_PATTERN, WORLD_LIMIT,
} from "../constants.js";
import { verifyReward, verifyToken } from "../bloxity.js";
import { liveKnobs, onKnobs, playerGone, playerLoaded, playerSaved } from "../platform.js";
import { getPlayers, type PlayerDoc } from "../db.js";
import { sanitizeProgress } from "../sanitize.js";
import { claimDaily, dailyFields, dailyView, readDaily, rollDaily, type DailyState } from "../daily.js";
import { marketAt } from "../market.js";
import { boards, type LiveEntry } from "../leaderboard.js";

function sanitizeName(raw: unknown): string {
  return typeof raw === "string" ? raw.slice(0, NAME_MAX) : "";
}

function sanitizePfp(raw: unknown): string {
  return typeof raw === "string" && raw.length <= PFP_MAX_LEN && /^https?:\/\//i.test(raw) ? raw : "";
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const within = (n: number) => Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, n));
const sanitizeLook = (raw: unknown) => (typeof raw === "string" && raw.length <= LOOK_MAX_LEN ? raw : null);

type Identity = { username?: string; userId?: string; pfp?: string; token?: string; look?: string; dock?: number };

/**
 * Room every client joins via `client.joinOrCreate("world", { userId, username, pfp, token, look })`. Loads and
 * saves each signed-in player's progress (MongoDB, see db.ts): the stored doc is the only save,
 * the client keeps nothing. The game is client-authoritative: no gameplay
 * rules live here, saves are only bounded (sanitize.ts). Full rooms spill into a fresh one
 * automatically (maxClients).
 */
export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();
  maxClients = ROOM_MAX_CLIENTS;

  // sessionId -> user id (Bloxity id). Deliberately NOT part of WorldState: it only gates this
  // room's own Mongo reads/writes. Guests have no entry.
  userIds = new Map<string, string>();

  // sessionIds that already got a progress/noProgress answer for their current identity.
  private identified = new Set<string>();
  // sessionIds whose current identity's save has been read: only these may write. A save sent
  // before the load answered would overwrite the stored progress with a fresh player's defaults.
  private loaded = new Set<string>();
  // sessionId -> Daily Reward state (daily.ts), read with the save. Only for
  // sessions the server can store it for: the others run the calendar in the client.
  private dailies = new Map<string, DailyState>();
  // sessionId -> counter of identity changes, so a slow token check never overrides a newer one.
  private asked = new Map<string, number>();
  private offKnobs: (() => void) | null = null;
  // sessionId -> what the leaderboards rank for a signed-in player (leaderboard.ts).
  private ranked = new Map<string, LiveEntry>();
  private sentBoards = "";

  messages = {
    // Debounced push of the client's whole progress. Upserts, so a first save creates the document.
    saveProgress: async (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const patch = sanitizeProgress(msg);
      if (!p || !patch || !this.loaded.has(client.sessionId)) return;

      const userId = this.userIds.get(client.sessionId);
      if (!userId) return;
      this.rank(client.sessionId, userId, p, patch);
      const players = getPlayers();
      if (!players) return; // Mongo unset/unreachable -- degrade silently
      try {
        await players.updateOne(
          { _id: userId },
          {
            // Display name comes from this connection's own PlayerState, not `msg`.
            $set: { ...patch, ...(patch.index && { discoveries: patch.index.length }), username: p.username || "Player", updatedAt: new Date() },
            $setOnInsert: { version: 1 },
          },
          { upsert: true },
        );
        playerSaved(userId, patch);
      } catch (err) {
        console.warn("[WorldRoom] saveProgress failed", err);
      }
    },
    // Claims Daily Reward day `msg.day` (0-based). The server decides: answers `dailyResult`
    // { ok, day, ...state }; the client only grants the reward on ok.
    claimDaily: async (client: Client, msg: { day?: unknown }) => {
      const s = this.dailies.get(client.sessionId);
      const day = msg?.day;
      if (!s || !this.loaded.has(client.sessionId)) return client.send("dailyResult", { ok: false, day, reason: "loading" });
      if (rollDaily(s)) void this.saveDaily(client.sessionId, s); // midnight passed while online
      if (!claimDaily(s, day)) return client.send("dailyResult", { ok: false, day, reason: "locked", ...dailyView(s) });
      if (!(await this.saveDaily(client.sessionId, s))) {
        s.claimed = s.claimed.filter((i) => i !== day); // not stored: not claimed
        return client.send("dailyResult", { ok: false, day, reason: "save", ...dailyView(s) });
      }
      client.send("dailyResult", { ok: true, day, ...dailyView(s) });
    },
    // The client's countdown reached the next UTC day: unlock it (server clock) and answer `daily`.
    dailyRefresh: (client: Client) => {
      const s = this.dailies.get(client.sessionId);
      if (!s || !this.loaded.has(client.sessionId)) return;
      if (rollDaily(s)) void this.saveDaily(client.sessionId, s);
      client.send("daily", dailyView(s));
    },
    // Re-states identity after a login/logout that happens AFTER join (a guest who signs in
    // mid-session). The server answers with progress/noProgress for the new identity.
    identify: (client: Client, msg: Identity) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      if (typeof msg?.username === "string") p.username = sanitizeName(msg.username);
      if (typeof msg?.pfp === "string") p.pfp = sanitizePfp(msg.pfp);
      if (typeof msg?.userId === "string") void this.authenticate(client, p, msg);
    },
    // Position and what the character is doing, throttled client-side. Cosmetic only.
    pose: (client: Client, msg: any) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || !finite(msg?.x) || !finite(msg?.y) || !finite(msg?.z)) return;
      p.x = within(msg.x);
      p.y = within(msg.y);
      p.z = within(msg.z);
      if (finite(msg.yaw)) p.yaw = msg.yaw;
      if (finite(msg.speed)) p.speed = Math.min(50, Math.max(0, msg.speed));
      p.grounded = msg.grounded !== false;
      if (FISHING_STATES.includes(msg.fishing)) p.fishing = msg.fishing;
      p.placed = true;
    },
    // Bloxity look ("" = default), equipped pets, and what stands on their dock; sent on join and
    // on every change.
    look: (client: Client, msg: { look?: unknown; pets?: unknown; crew?: unknown; floors?: unknown; stands?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      const look = sanitizeLook(msg?.look);
      if (look !== null) p.look = look;
      if (typeof msg?.pets === "string" && PETS_SYNC_PATTERN.test(msg.pets)) p.pets = msg.pets;
      if (typeof msg?.crew === "string" && PETS_SYNC_PATTERN.test(msg.crew)) p.crew = msg.crew;
      if (typeof msg?.stands === "string" && STANDS_SYNC_PATTERN.test(msg.stands)) p.stands = msg.stands;
      if (finite(msg?.floors)) p.floors = Math.min(FLOORS_MAX, Math.max(1, Math.floor(msg.floors)));
    },
    // Boxity only tells the picker; everyone else plays it from here ("" = stop).
    emote: (client: Client, msg: { id?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || typeof msg?.id !== "string" || !EMOTE_PATTERN.test(msg.id)) return;
      p.emote = msg.id;
      p.emoteAt = Date.now();
    },
    // A rewarded ad finished: Boxity confirms the token before the client pays the reward.
    adReward: async (client: Client, msg: { token?: unknown; id?: unknown }) => {
      const ok = typeof msg?.token === "string" && msg.token.length <= 512 && (await verifyReward(msg.token));
      client.send("adRewardResult", { ok, id: msg?.id });
    },
  };

  onCreate() {
    // The treasure market (market.ts): everyone hears each change within a second.
    let marketNext = marketAt(Date.now()).nextAt;
    this.clock.setInterval(() => {
      const m = marketAt(Date.now());
      if (m.nextAt === marketNext) return;
      marketNext = m.nextAt;
      this.broadcast("market", m);
    }, 1000);
    this.offKnobs = onKnobs((v) => this.broadcast("knobs", v));
    this.clock.setInterval(() => {
      this.broadcastBoards();
    }, LEADERBOARD_REFRESH_MS);
  }

  private async broadcastBoards() {
    if (!this.clients.length) return;
    const next = await boards(this.ranked);
    const key = JSON.stringify(next);
    if (key === this.sentBoards) return;
    this.sentBoards = key;
    this.broadcast("leaderboard", next);
  }

  // What this session counts for on the leaderboards, from its save (a partial one keeps the rest).
  private rank(sessionId: string, userId: string, p: PlayerState, doc: Partial<PlayerDoc> | null) {
    const prev = this.ranked.get(sessionId);
    this.ranked.set(sessionId, {
      userId,
      name: p.username || "Player",
      money: doc?.money ?? prev?.money ?? 0,
      rebirths: doc?.rebirths ?? prev?.rebirths ?? 0,
      discoveries: doc?.index?.length ?? prev?.discoveries ?? 0,
    });
  }

  onDispose() {
    this.offKnobs?.();
  }

  onJoin(client: Client, options?: Identity) {
    const p = new PlayerState();
    p.username = sanitizeName(options?.username);
    p.pfp = sanitizePfp(options?.pfp);
    p.look = sanitizeLook(options?.look) ?? "";
    p.dock = this.freeDock(options?.dock);
    this.state.players.set(client.sessionId, p);
    if (liveKnobs()) client.send("knobs", liveKnobs());
    void this.authenticate(client, p, options ?? {});
  }

  // The dock a joining player gets: the one they had (a rejoin) if free, else the first free one.
  private freeDock(wanted?: number): number {
    const taken = new Set<number>();
    this.state.players.forEach((p) => taken.add(p.dock));
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < DOCK_COUNT && !taken.has(wanted)) return wanted;
    for (let i = 0; i < DOCK_COUNT; i++) if (!taken.has(i)) return i;
    return 0;
  }

  // Works out who this session is. The account id is the one Boxity verifies from the token, never
  // the client's `userId` (that only says "signed in" or "guest-..."). Outside production a client
  // without a token is taken at its word, so local dev and tests need no Boxity.
  private async authenticate(client: Client, p: PlayerState, who: Identity) {
    const sid = client.sessionId;
    const turn = (this.asked.get(sid) ?? 0) + 1;
    this.asked.set(sid, turn);
    const claimed = typeof who.userId === "string" ? who.userId : "";
    const guest = !claimed || claimed.startsWith(GUEST_ID_PREFIX);
    const token = typeof who.token === "string" && who.token.length <= 4096 ? who.token : "";

    if (!token) {
      p.bid = "";
      if (guest || process.env.NODE_ENV !== "production") return this.setUserId(client, p, claimed);
      return this.refuse(client, p);
    }
    this.loaded.delete(sid); // no writes while the identity is being checked
    const user = await verifyToken(token);
    if (this.state.players.get(sid) !== p || this.asked.get(sid) !== turn) return;
    p.bid = user?.userId.slice(0, 128) ?? "";
    if (user?.username) p.username = sanitizeName(user.username);
    if (sanitizePfp(user?.pfp)) p.pfp = sanitizePfp(user!.pfp);
    if (!guest && !user) return this.refuse(client, p);
    this.identified.delete(sid); // always answer with progress / noProgress
    this.setUserId(client, p, guest ? "" : user!.userId);
  }

  // A signed-in player whose token could not be checked: nothing is loaded or saved.
  private refuse(client: Client, p: PlayerState) {
    this.userIds.delete(client.sessionId);
    this.identified.delete(client.sessionId);
    this.loaded.delete(client.sessionId);
    this.dailies.delete(client.sessionId);
    this.ranked.delete(client.sessionId);
    p.signedIn = false;
    client.send("serverError", {});
  }

  // A deliberate `room.leave()` closes with CONSENTED -- drop the player at once. Anything
  // else (WiFi blip, backgrounded tab) gets RECONNECT_SECONDS to reconnect with the same session.
  async onLeave(client: Client, code?: number) {
    if (code === CloseCode.CONSENTED) {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
      return;
    }
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
    }
  }

  // Server-clock "last seen" for a player who has really gone. Call before forgetSession.
  private async stampLastSeen(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne({ _id: userId }, { $set: { lastSeen: Date.now() } });
    } catch (err) {
      console.warn("[WorldRoom] stampLastSeen failed", err);
    }
  }

  // Drops a session's per-connection bookkeeping.
  private forgetSession(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    if (userId) playerGone(userId);
    this.asked.delete(sessionId);
    this.state.players.delete(sessionId);
    this.userIds.delete(sessionId);
    this.identified.delete(sessionId);
    this.loaded.delete(sessionId);
    this.dailies.delete(sessionId);
    this.ranked.delete(sessionId);
  }

  // Stores a session's Daily Reward state. True when stored, or when there is nowhere to store it
  // (signed out meanwhile / no database).
  private async saveDaily(sessionId: string, s: DailyState): Promise<boolean> {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return true;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { ...dailyFields(s), updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      console.warn("[WorldRoom] saveDaily failed", err);
      return false;
    }
  }

  // Client-trusted Bloxity user id (guest ids are dropped, see GUEST_ID_PREFIX). A forged id can
  // only read/overwrite the SENDER's own save (there is no cross-player read in `saveProgress`).
  // Called from both onJoin and `identify`; answers with progress / noProgress / serverError.
  private setUserId(client: Client, p: PlayerState, raw: string) {
    let userId = raw.slice(0, 128);
    // Guests (client-made `guest-...` ids) get no identity: nothing is loaded or saved for them.
    if (userId.startsWith(GUEST_ID_PREFIX)) userId = "";
    const prev = this.userIds.get(client.sessionId) || "";
    // No change (e.g. a username-only identify) -- but the very first call must still answer.
    if (userId === prev && this.identified.has(client.sessionId)) return;
    this.identified.add(client.sessionId);
    this.loaded.delete(client.sessionId); // no writes until the new identity's save is read
    this.dailies.delete(client.sessionId); // nor claims
    this.ranked.delete(client.sessionId);
    p.signedIn = !!userId;

    if (userId) {
      // Evict any OTHER live session already claiming this account, so one account never has
      // two racing Mongo writers (a crashed tab lingers up to RECONNECT_SECONDS via
      // allowReconnection in onLeave).
      for (const [sid, uid] of this.userIds) {
        if (sid === client.sessionId || uid !== userId) continue;
        this.forgetSession(sid);
        const stale = this.clients.find((c) => c.sessionId === sid);
        if (stale) {
          try {
            stale.send("replaced", {}); // so that tab stops reconnecting and evicting this one
            stale.leave(CloseCode.CONSENTED);
          } catch {
            // Already gone -- nothing to clean up.
          }
        }
      }
      this.userIds.set(client.sessionId, userId);
    } else {
      // No identity: stop persisting for this connection. (The client flushes a final
      // saveProgress under the OLD id before sending `identify`.)
      this.userIds.delete(client.sessionId);
    }

    void this.loadProgress(client, userId, p);
  }

  // Sends the saved doc to just this client so it can hydrate its state ("progress"), or
  // "noProgress" when there is nothing to load (new account, guest, or Mongo unset). A failed read
  // sends "serverError" and keeps saving off, so a save that could not be read is never overwritten.
  private async loadProgress(client: Client, userId: string, p: PlayerState) {
    const players = getPlayers();
    let doc: PlayerDoc | null = null;
    if (userId && players) {
      try {
        doc = await players.findOne({ _id: userId });
      } catch (err) {
        console.warn("[WorldRoom] loadProgress failed", err);
        client.send("serverError", {});
        return;
      }
    }
    // The player may have left, or switched identity again, while the read was in flight.
    if (this.state.players.get(client.sessionId) !== p || (this.userIds.get(client.sessionId) ?? "") !== userId) return;

    this.loaded.add(client.sessionId);
    const now = Date.now();
    if (!doc) client.send("noProgress", { serverTime: now });
    else client.send("progress", { ...(sanitizeProgress(doc) ?? {}), serverTime: now });
    client.send("market", marketAt(now));
    if (userId) {
      void playerLoaded(userId, doc);
      this.rank(client.sessionId, userId, p, doc);
    }
    void boards(this.ranked).then((b) => client.send("leaderboard", b));

    // Daily Reward: with nowhere to store it (guest / no database) the client keeps its own
    // calendar, otherwise a reload would hand out day 1 again.
    if (!userId || !players) {
      client.send("daily", { local: true });
      return;
    }
    // Today's day unlocks on join (server clock), then the client gets the calendar.
    const daily = readDaily(doc);
    this.dailies.set(client.sessionId, daily);
    if (rollDaily(daily)) await this.saveDaily(client.sessionId, daily);
    if (this.dailies.get(client.sessionId) === daily) client.send("daily", dailyView(daily));
  }
}
