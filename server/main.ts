import express from "express";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "../shared/protocol.ts";
import { Game, runFixedLoop } from "./game.ts";

const production = process.argv.includes("--production") || process.env.NODE_ENV === "production";
const port = Number(process.env.PORT) || 1337;
const root = fileURLToPath(new URL("..", import.meta.url));

const app = express();
const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  // Vite's live-reload socket shares this server in development
  destroyUpgrade: production,
});

if (production) {
  app.use(express.static(`${root}dist/client`));
} else {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: `${root}vite.config.ts`,
    server: { middlewareMode: true, hmr: { server: httpServer } },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

// ROUND_MINUTES=0 turns rounds off: one endless game, scores kept until you leave
const roundMinutes = process.env.ROUND_MINUTES === undefined ? undefined : Number(process.env.ROUND_MINUTES);
const game = new Game({ roundMinutes });

io.on("connection", (socket) => {
  socket.on("join", (request, reply) => {
    game.leave(socket.id); // joining again replaces the old tank
    const result = game.join(socket.id, request);
    if (result.ok) console.log(`${game.world.tanks.get(socket.id)?.name} joined (${game.world.tanks.size} playing)`);
    if (typeof reply === "function") reply(result);
  });
  socket.on("input", (inputs) => game.receiveInputs(socket.id, inputs));
  socket.on("respawn", () => game.respawn(socket.id));
  socket.on("ping", (reply) => typeof reply === "function" && reply());
  socket.on("disconnect", () => game.leave(socket.id));
});

runFixedLoop(() => {
  const snapshot = game.tick();
  if (snapshot) io.volatile.emit("snapshot", snapshot);
});

httpServer.listen(port, () => {
  console.log(`Tank game running at http://localhost:${port}${production ? "" : " (development)"}`);
});
