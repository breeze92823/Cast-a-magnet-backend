import { listen } from "@colyseus/tools";

import app from "./app.config.js";
import { connectDb } from "./db.js";
import { installRoomReporter } from "./legion-room-reporter.js";
import { installPlatform } from "./platform.js";

// Player-progress persistence (src/db.ts) connects before the room accepts
// players; connectDb() itself never throws or hangs (degrades to "no persistence").
await connectDb();

// Listens on PORT (or 2567).
await listen(app);

// Both are no-ops outside a Boxity deployment.
installRoomReporter(); // Open Rooms on the game page
installPlatform(); // leaderboards, profile stats, ribbons, event knobs
