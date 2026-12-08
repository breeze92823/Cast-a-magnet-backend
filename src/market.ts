import { MARKET_MAX, MARKET_MIN, MARKET_PERIOD_MS } from "./constants.js";

// The treasure market (client Sell window): one multiplier on every sale, changing every
// MARKET_PERIOD_MS. It is a pure function of the server clock, so every room and pod agrees.
// Keep multFor in step with the client's src/market.js (its offline fallback).
export function multFor(window: number): number {
  let h = Math.imul(window ^ 0x5f3759df, 0x9e3779b1);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return Math.round((MARKET_MIN + ((h >>> 0) / 4294967296) * (MARKET_MAX - MARKET_MIN)) * 100) / 100;
}

export function marketAt(now: number) {
  const w = Math.floor(now / MARKET_PERIOD_MS);
  return { mult: multFor(w), nextAt: (w + 1) * MARKET_PERIOD_MS, serverTime: now };
}
