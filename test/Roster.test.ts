import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setVerifierForTest } from "../src/bloxity.js";
import { __setPlayersForTest } from "../src/db.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("roster", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  let restore: (() => void) | null = null;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => {
    restore?.();
    restore = null;
    __setPlayersForTest(null);
  });

  it("shows a player's look, pose, pets and emote to the others", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const look = JSON.stringify({ k: "o1", e: { hatId: "abc" } });
    const a = await colyseus.connectTo(room, { userId: "guest-a", username: "A", look });
    const b = await colyseus.connectTo(room, { userId: "guest-b", username: "B" });
    a.send("pose", { x: 3, y: 0.5, z: -9999, yaw: 1, speed: 5, grounded: true, fishing: "reeling" });
    a.send("look", { pets: "dog:0,cat:3" });
    a.send("emote", { id: "000000000000000000000e01" });
    await sleep(250);
    const seen = (b.state as any).players.get(a.sessionId);
    assert.deepStrictEqual([seen.x, seen.z, seen.fishing, seen.placed, seen.look, seen.pets, seen.emote], [3, -500, "reeling", true, look, "dog:0,cat:3", "000000000000000000000e01"]);

    a.send("look", { look: "x".repeat(4000), pets: "<script>" });
    a.send("pose", { x: "1", y: 0, z: 0, fishing: "hacking" });
    await sleep(150);
    const p = room.state.players.get(a.sessionId)!;
    assert.deepStrictEqual([p.look, p.pets, p.x, p.fishing], [look, "dog:0,cat:3", 3, "reeling"]);
  });

  it("gives every player their own dock and shares what is on it", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const join = (name: string, dock?: number) => colyseus.connectTo(room, { userId: `guest-${name}`, dock });
    const a = await join("a");
    const b = await join("b");
    const c = await join("c", 5);
    const d = await join("d", 5); // taken: the first free one instead
    const dock = (x: { sessionId: string }) => room.state.players.get(x.sessionId)!.dock;
    assert.deepStrictEqual([a, b, c, d].map(dock), [0, 1, 5, 2]);

    a.send("look", { floors: 99, crew: "sailor:1" });
    await sleep(150);
    const p = room.state.players.get(a.sessionId)!;
    assert.deepStrictEqual([p.floors, p.crew], [16, "sailor:1"]);

    await b.leave();
    await sleep(150);
    assert.strictEqual(dock(await join("e")), 1, "a freed dock is handed out again");
    assert.strictEqual(room.maxClients, 8);
  });

  it("saves under the verified account id, not the one the client claims", async () => {
    restore = __setVerifierForTest(async (token) => {
      await sleep(60); // a real check takes a round trip
      return token === "good" ? { userId: "real", username: "Verified", pfp: "" } : null;
    });
    const fake = fakePlayers([{ _id: "victim", money: 999, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "victim", username: "Mallory", token: "good" });
    await sleep(150);
    c.send("saveProgress", { money: 1 });
    await sleep(150);
    const p = room.state.players.get(c.sessionId)!;
    assert.deepStrictEqual([p.bid, p.username, p.signedIn], ["real", "Verified", true]);
    assert.strictEqual((fake.docs.get("victim") as any).money, 999);
    assert.strictEqual((fake.docs.get("real") as any).money, 1);

    const bad = await colyseus.connectTo(room, { userId: "victim", token: "forged" });
    let refused = false;
    bad.onMessage("serverError", () => (refused = true));
    await sleep(150);
    bad.send("saveProgress", { money: 0 });
    await sleep(150);
    assert.ok(refused);
    assert.strictEqual((fake.docs.get("victim") as any).money, 999);
  });
});
