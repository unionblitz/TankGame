import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The client lives in client/. In development the game server runs Vite as
// middleware (see server/main.ts), so there is one port and one command.
// There are two pages: the 2D game (index.html) and the 3D one (3d.html).
export default defineConfig({
  root: "client",
  build: {
    outDir: "../dist/client",
    emptyOutDir: true,
    // Three.js makes the 3D page about 560 kB (140 kB gzipped)
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL("client/index.html", import.meta.url)),
        "3d": fileURLToPath(new URL("client/3d.html", import.meta.url)),
      },
    },
  },
});
