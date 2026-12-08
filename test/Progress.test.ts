import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("progress", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("sends a saved player their progress and saves what they send back", async () => {
    const fake = fakePlayers([{ _id: "u1", money: 5000, index: ["compass|"], tutorialDone: true, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "u1", username: "Ann", pfp: "javascript:1" });
    let got: any = null;
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    assert.deepStrictEqual([got?.money, got?.index, got?.tutorialDone], [5000, ["compass|"], true]);
    assert.strictEqual(room.state.players.get(c.sessionId)?.pfp, "", "only http(s) pictures");

    c.send("saveProgress", { money: 7000, index: ["compass|", "compass|frozen", "bad key", 3], tutorialDone: false, hack: 1 });
    await sleep(150);
    const doc = fake.docs.get("u1")! as any;
    assert.strictEqual(doc.money, 7000);
    assert.deepStrictEqual(doc.index, ["compass|", "compass|frozen"]);
    assert.strictEqual(doc.tutorialDone, true, "a finished tutorial stays finished");
    assert.strictEqual(doc.username, "Ann");
    assert.ok(!("hack" in doc));
  });

  it("tells the older session of an account that it was replaced", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const first = await colyseus.connectTo(room, { userId: "dup" });
    let replaced = false;
    first.onMessage("replaced", () => (replaced = true));
    await sleep(150);
    const second = await colyseus.connectTo(room, { userId: "dup" });
    await sleep(200);
    assert.ok(replaced);
    assert.ok(!room.state.players.has(first.sessionId));
    assert.ok(room.state.players.has(second.sessionId));
  });

  it("round-trips the Magnet shop save (money, owned + equipped magnet)", async () => {
    const fake = fakePlayers([{ _id: "u7", money: 310, magnets: ["iron"], magnet: "iron", version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "u7", username: "Mag" });
    let got: any = null;
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    assert.deepStrictEqual([got?.money, got?.magnets, got?.magnet], [310, ["iron"], "iron"]);

    c.send("saveProgress", { money: 10, rebirths: 0, magnets: ["iron", "steel"], magnet: "steel" });
    await sleep(150);
    const doc = fake.docs.get("u7")! as any;
    assert.deepStrictEqual([doc.money, doc.magnets, doc.magnet], [10, ["iron", "steel"], "steel"]);
  });

  it("saves the bag of treasure, bounded, and sends the market", async () => {
    const saved = { id: "old_boot", kg: 1, value: 5, mutation: "", fav: true };
    const fake = fakePlayers([{ _id: "u8", bag: [saved], version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "u8" });
    let got: any = null;
    let market: any = null;
    c.onMessage("progress", (m: any) => (got = m));
    c.onMessage("market", (m: any) => (market = m));
    fake.release();
    await sleep(150);
    assert.deepStrictEqual(got?.bag, [saved]);
    assert.ok(market.mult >= 0.5 && market.mult <= 1.5);
    assert.ok(market.nextAt > market.serverTime && market.nextAt - market.serverTime <= 30_000);

    const entry = { id: "compass", kg: 0.3, value: 210, mutation: "frozen", fav: false };
    c.send("saveProgress", { money: 50, bag: [entry, { id: "bad id!", kg: 1, value: 1 }, { id: "x", kg: "1", value: 2 }, null] });
    await sleep(150);
    assert.deepStrictEqual((fake.docs.get("u8") as any).bag, [entry]);
  });

  it("creates a new account's save and never saves a guest", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "new1" });
    let none = false;
    c.onMessage("noProgress", () => (none = true));
    fake.release();
    await sleep(150);
    assert.ok(none);
    c.send("saveProgress", { money: 10 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("new1")?.money, 10);

    const guest = await colyseus.connectTo(room, { userId: "guest-abc" });
    guest.onMessage("noProgress", () => {});
    await sleep(150);
    guest.send("saveProgress", { money: 99 });
    await sleep(150);
    assert.strictEqual(fake.docs.size, 1, "a guest is never written");
    assert.strictEqual(room.state.players.get(guest.sessionId)?.signedIn, false);
  });

  it("loads the new identity when a guest signs in mid-session", async () => {
    const fake = fakePlayers([{ _id: "u2", money: 42, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-x" });
    let got: any = null;
    c.onMessage("noProgress", () => {});
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    c.send("identify", { userId: "u2", username: "Bea" });
    await sleep(150);
    assert.strictEqual(got?.money, 42);
    assert.strictEqual(room.state.players.get(c.sessionId)?.signedIn, true);
  });

  it("keeps saving off when the save could not be read", async () => {
    const fake = fakePlayers([{ _id: "u3", money: 1e9, version: 1, updatedAt: new Date() }]);
    (fake as any).findOne = async () => {
      await fake.gate;
      throw new Error("down");
    };
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "u3" });
    let failed = false;
    c.onMessage("serverError", () => (failed = true));
    fake.release();
    await sleep(150);
    assert.ok(failed);
    c.send("saveProgress", { money: 0 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("u3")!.money, 1e9, "the unread save is never overwritten");
  });
});
