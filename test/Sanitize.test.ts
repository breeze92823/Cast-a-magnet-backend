import assert from "assert";

import { CURRENCY_MAX } from "../src/constants.js";
import { sanitizeProgress } from "../src/sanitize.js";

describe("sanitizeProgress", () => {
  it("rejects non-objects and bounds numbers", () => {
    assert.strictEqual(sanitizeProgress(null), null);
    assert.strictEqual(sanitizeProgress([1]), null);
    const out = sanitizeProgress({ money: 1e40, tokens: -5, floors: NaN, rebirths: 3.7, autoRebirth: "yes", hack: "x" })!;
    assert.strictEqual(out.money, CURRENCY_MAX);
    assert.strictEqual(out.tokens, 0);
    assert.strictEqual(out.floors, undefined);
    assert.strictEqual(out.rebirths, 3);
    assert.strictEqual(out.autoRebirth, undefined);
    assert.ok(!("hack" in out));
  });

  it("keeps well-formed discoveries and only a finished tutorial", () => {
    const out = sanitizeProgress({ index: ["compass|", "compass|", "compass|gold", "compass", "bad id|"], tutorialDone: "yes" })!;
    assert.deepStrictEqual(out.index, ["compass|", "compass|gold"]);
    assert.strictEqual(out.tutorialDone, undefined);
  });

  it("keeps well-formed pets", () => {
    const out = sanitizeProgress({
      pets: [
        { kind: "dog", tier: 0, equipped: true, locked: false },
        { kind: "cat", tier: 1.5, equipped: true },
        { kind: "Bad Id!", tier: 0 },
        { kind: "fox", tier: 2, equipped: true, locked: true },
        { kind: "bear", tier: 0, equipped: true },
        "x",
      ],
    })!;
    assert.deepStrictEqual(sanitizeProgress({ eggsSeen: ["dog", "dog", "Bad Id!", "dragon"] })!.eggsSeen, ["dog", "dragon"]);
    assert.deepStrictEqual(out.pets, [
      { kind: "dog", tier: 0, equipped: true, locked: false },
      { kind: "fox", tier: 2, equipped: true, locked: true },
      { kind: "bear", tier: 0, equipped: true, locked: false },
    ]);
  });

  it("bounds the Playtime Gifts state", () => {
    const out = sanitizeProgress({ giftTime: -4, giftsClaimed: [0, 0, 3, 99, "1"], potions: { golden: 2.9, "bad id": 1, doubleWin: "x" } })!;
    assert.strictEqual(out.giftTime, 0);
    assert.deepStrictEqual(out.giftsClaimed, [0, 3]);
    assert.deepStrictEqual(out.potions, { golden: 2 });
  });

  it("bounds money and only equips an owned (or the free) magnet", () => {
    const out = sanitizeProgress({ money: 1e40, magnets: ["iron", "steel", "steel", "Bad Id!"], magnet: "steel" })!;
    assert.strictEqual(out.money, CURRENCY_MAX);
    assert.deepStrictEqual(out.magnets, ["iron", "steel"]);
    assert.strictEqual(out.magnet, "steel");
    assert.strictEqual(sanitizeProgress({ money: -3 })!.money, 0);
    assert.strictEqual(sanitizeProgress({ magnets: ["iron"], magnet: "north_pole" })!.magnet, undefined);
    assert.strictEqual(sanitizeProgress({ magnets: [], magnet: "rusty" })!.magnet, "rusty");
    assert.strictEqual(sanitizeProgress({ magnet: "Bad Id!" })!.magnet, undefined);
  });

  it("bounds the plaza shop progress", () => {
    const out = sanitizeProgress({
      upgrades: { luck: 3.9, rope: -1, hack: 5 },
      perks: { walk: 1e9, auto: 1 },
      tokens: -2,
      crew: [{ kind: "driftwood_0", tier: 3, equipped: true, locked: false }, { kind: "Bad Id!", tier: 0 }],
      crewSeen: ["driftwood_0", "driftwood_0"],
      potions: { luck2: 900.5, gold: 1e8 },
      merchant: { window: 5, bought: { gold: 1.5, "bad id": 1 } },
      autoOpen: true,
      autoSell: { egg: 2, chest: "x" },
      floors: 99,
    })!;
    assert.deepStrictEqual(out.upgrades, { luck: 3, rope: 0 });
    assert.deepStrictEqual(out.perks, { walk: 64, auto: 1 });
    assert.strictEqual(out.tokens, 0);
    assert.deepStrictEqual(out.crew, [{ kind: "driftwood_0", tier: 3, equipped: true, locked: false }]);
    assert.deepStrictEqual(out.crewSeen, ["driftwood_0"]);
    assert.deepStrictEqual(out.potions, { luck2: 900, gold: 86400 });
    assert.deepStrictEqual(out.merchant, { window: 5, bought: { gold: 1 } });
    assert.strictEqual(out.autoOpen, true);
    assert.deepStrictEqual(out.autoSell, { egg: 2, chest: 0 });
    assert.strictEqual(out.floors, 16);
  });

  it("bounds the HUD window progress", () => {
    const out = sanitizeProgress({
      giftDay: 20800.7,
      potionBag: { luck2s: 2, "bad id": 1 },
      bountyDay: -1,
      bountyProgress: { catch10: 4, "bad id": 2, sell: "x" },
      bountyClaimed: ["catch10", "catch10"],
      petSlotsBought: 9,
      crewSlotsBought: 2,
      dailyLocal: { day: 2, last: 20800, claimed: [0, 0, 1] },
    })!;
    assert.strictEqual(out.giftDay, 20800);
    assert.deepStrictEqual(out.potionBag, { luck2s: 2 });
    assert.strictEqual(out.bountyDay, 0);
    assert.deepStrictEqual(out.bountyProgress, { catch10: 4 });
    assert.deepStrictEqual(out.bountyClaimed, ["catch10"]);
    assert.deepStrictEqual([out.petSlotsBought, out.crewSlotsBought], [5, 2]);
    assert.deepStrictEqual(out.dailyLocal, { day: 2, last: 20800, claimed: [0, 1] });
  });
});

import { sanitizeDisplays } from "../src/sanitize.js";

describe("sanitizeDisplays", () => {
  it("keeps one valid treasure per stand", () => {
    const d = { s: 2, id: "tin_cup", kg: 0.2, value: 6, mutation: "", fav: false };
    assert.deepStrictEqual(sanitizeDisplays([d, { ...d, value: 7 }, { ...d, s: -1 }, { ...d, s: 999 }, null]), [{ ...d, value: 7 }]);
  });
});
