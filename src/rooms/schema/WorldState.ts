import { schema, t, type SchemaType } from "@colyseus/schema";

// The live roster: who is in the room. Durable progress lives in Mongo (src/db.ts).
// To sync something new about a player, add a field here and accept it in a WorldRoom message.
export const PlayerState = schema(
  {
    username: t.string().default(""), // client-reported Bloxity displayName/username, not validated
    signedIn: t.boolean().default(false), // has a Bloxity id: only signed-in players are saved
    pfp: t.string().default(""), // Bloxity profile picture URL ("" = none)
    // Boxity account id from the verified token ("" = none): chat bubbles find the speaker by it.
    bid: t.string().default(""),
    // What the other clients draw (client src/remotePlayers.js).
    x: t.float32().default(0),
    y: t.float32().default(0),
    z: t.float32().default(-25),
    yaw: t.float32().default(0),
    speed: t.float32().default(0), // m/s on the ground
    grounded: t.boolean().default(true),
    placed: t.boolean().default(false), // a first pose arrived: draw them
    fishing: t.string().default("free"), // the fishing state (pose, magnet / rod)
    look: t.string().default(""), // Bloxity avatar JSON, relayed as is
    pets: t.string().default(""),
    // Their own dock (0..7, given on join), the floors built on it and the crew on its stands.
    dock: t.uint8().default(0),
    floors: t.uint8().default(1),
    crew: t.string().default(""), // "kind:tier,.."
    stands: t.string().default(""), // displayed treasure, "stand:item:mutation,.."
    emote: t.string().default(""), // Boxity emote id ("" = none)
    emoteAt: t.float64().default(0), // server clock, ms
  },
  "PlayerState",
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const WorldState = schema(
  {
    players: t.map(PlayerState), // keyed by sessionId
  },
  "WorldState",
);
export type WorldState = SchemaType<typeof WorldState>;
