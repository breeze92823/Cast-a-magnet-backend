import assert from "assert";

import { testServer } from "./server.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { __setPlayersForTest, type PlayerDoc } from "../src/db.js";
import { __clearLeaderboardCacheForTest, boards, type Boards } from "../src/leaderboard.js";
import { flushReports, playerGone, playerLoaded, playerSaved } from "../src/platform.js";
import { sanitizeProgress } from "../src/sanitize.js";

const doc = (_id: string, extra: Partial<PlayerDoc>): PlayerDoc => ({ _id, username: _id, version: 1, updatedAt: new Date(), ...extra });

describe("in-game leaderboards", () => {
  beforeEach(() => __clearLeaderboardCacheForTest());
  afterEach(() => __setPlayersForTest(null));

  it("ranks saved players, with a room's live values over their saved ones", async () => {
    __setPlayersForTest(fakePlayers([doc("ann", { money: 50, rebirths: 2 }), doc("bob", { money: 900 }), doc("zero", { money: 0 })]));
    const live = new Map([["s1", { userId: "ann", name: "Ann", money: 5000, rebirths: 2, discoveries: 3 }]]);
    const b = await boards(live);
    assert.deepStrictEqual(b.money, [{ name: "Ann", value: 5000, sid: "s1" }, { name: "bob", value: 900 }]);
    assert.deepStrictEqual(b.rebirths, [{ name: "Ann", value: 2, sid: "s1" }]);
    assert.deepStrictEqual(b.discoveries, [{ name: "Ann", value: 3, sid: "s1" }]);
  });

  it("sends a signed-in player the boards and stores the discovery count", async () => {
    const fake = fakePlayers([doc("rich", { money: 1000 })]);
    __setPlayersForTest(fake);
    const server = await testServer();
    const room = await server.createRoom("world", {});
    const client = await server.connectTo(room, { userId: "ann", username: "Ann" });
    let got: Boards | null = null;
    client.onMessage("leaderboard", (b: Boards) => (got = b));
    for (const t of ["noProgress", "progress", "market", "daily"]) client.onMessage(t, () => {});
    fake.release(); // the load answers only now that the handlers are in place
    await sleep(200);
    assert.deepStrictEqual(got!.money, [{ name: "rich", value: 1000 }]);
    client.send("saveProgress", { money: 25, index: ["boot|", "can|"] });
    await sleep(200);
    assert.strictEqual(fake.docs.get("ann")!.discoveries, 2);
    await client.leave();
  });
});

describe("Boxity reporting", () => {
  const realFetch = globalThis.fetch;
  let sent: { url: string; body: any }[] = [];
  let down = false;
  before(() => {
    process.env.BLOXITY_REPORT_TOKEN = "t";
    process.env.BLOXITY_GAME_ID = "g";
    globalThis.fetch = (async (url: string, init: any) => {
      if (down) throw new Error("offline");
      sent.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
  });
  after(() => {
    delete process.env.BLOXITY_REPORT_TOKEN;
    delete process.env.BLOXITY_GAME_ID;
    globalThis.fetch = realFetch;
  });
  const scores = () => sent.filter((c) => c.url.endsWith("/v1/leaderboards/hosted/g/report")).flatMap((c) => c.body.scores);

  it("reports every board for a changed player, and again after a failed try", async () => {
    await playerLoaded("u1", null);
    playerSaved("u1", sanitizeProgress({ money: 70, rebirths: 1, index: ["boot|"] })!);
    down = true;
    await flushReports();
    down = false;
    sent = [];
    await flushReports();
    assert.deepStrictEqual(scores(), [
      { board: "money", userId: "legion_u1", score: 70 },
      { board: "rebirths", userId: "legion_u1", score: 1 },
      { board: "discoveries", userId: "legion_u1", score: 1 },
    ]);
    playerGone("u1");
    await sleep(20);
  });

  it("still reports a save that lands after the player left", async () => {
    await playerLoaded("u2", { money: 5 });
    await flushReports();
    down = true; // so the player is still tracked when the last save arrives
    playerSaved("u2", { money: 6 });
    playerGone("u2");
    await sleep(20);
    down = false;
    sent = [];
    playerSaved("u2", { money: 99 });
    await sleep(20);
    assert.strictEqual(scores().find((s) => s.board === "money")?.score, 99);
  });
});
