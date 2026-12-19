import { defineConfig } from "vite";

// The client lives in client/. In development the game server runs Vite as
// middleware (see server/main.ts), so there is one port and one command.
export default defineConfig({
  root: "client",
  build: {
    outDir: "../dist/client",
    emptyOutDir: true,
  },
});
