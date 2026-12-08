// Boxity cross-pod room directory: pushes this pod's live rooms to the matchmaker every ~2s so
// "Open Rooms", friend joins and join-by-id work across pods. Runs only where Boxity hosting set
// MATCHMAKER_REPORT_URL, BLOXITY_REPORT_TOKEN and BLOXITY_GAME_ID, and says in the log which of
// the two it is doing. Call after listen().

import { matchMaker } from "colyseus";

const EVERY_MS = 2000;

export function installRoomReporter(): void {
  const base = process.env.MATCHMAKER_REPORT_URL;
  const token = process.env.BLOXITY_REPORT_TOKEN;
  const gameId = process.env.BLOXITY_GAME_ID;
  const podName = process.env.POD_NAME || process.env.HOSTNAME || "";
  const missing = [!base && "MATCHMAKER_REPORT_URL", !token && "BLOXITY_REPORT_TOKEN", !gameId && "BLOXITY_GAME_ID"].filter(Boolean);
  if (missing.length) {
    console.log(`[rooms] reporter off (not set: ${missing.join(", ")}). Normal locally; on Boxity hosting the room list stays empty without them.`);
    return;
  }

  const url = `${base!.replace(/\/$/, "")}/${gameId}/rooms`;
  console.log(`[rooms] reporter on: ${url} (pod "${podName}")`);

  // Logged only when it changes, so a steady state is quiet and every change is visible.
  let last = "";
  const note = (what: string) => {
    if (what === last) return;
    last = what;
    console.log(`[rooms] ${what}`);
  };

  const tick = async (): Promise<void> => {
    try {
      const listings = await matchMaker.query({});
      const rooms = listings.map((listing) => {
        const metadata = (listing.metadata || {}) as Record<string, unknown>;
        return {
          colyseusRoomId: listing.roomId,
          name: listing.name || undefined,
          clients: listing.clients ?? 0,
          maxClients: listing.maxClients ?? 0,
          locked: !!listing.locked,
          private: !!listing.private,
          started: !!metadata.started,
          metadata: listing.metadata || undefined,
        };
      });
      const players = rooms.reduce((total, room) => total + (room.clients || 0), 0);
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ podName, players, rooms }),
        signal: AbortSignal.timeout(4_000),
      });
      note(res.ok ? `reported ${rooms.length} room(s), ${players} player(s)` : `report refused: HTTP ${res.status}`);
    } catch (err) {
      note(`report failed: ${(err as Error)?.message ?? err}`); // best-effort; the directory tolerates gaps
    }
  };

  setInterval(() => void tick(), EVERY_MS).unref();
  void tick();
}
