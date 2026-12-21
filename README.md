# Tank Game

A small multiplayer 2D tank shooter. Pick a name and a tank, then destroy the other players' tanks with missiles. The game is written in TypeScript: a Node server with Socket.IO, and a Canvas client built with Vite.

When a tank takes damage, the side that was hit shows damage, an explosion plays, and the tank's health bar fills with red. After seven hits the tank is destroyed and can no longer move or fire.

Each kill scores a point for the shooter and a death for the tank destroyed. After 3 seconds a destroyed tank can respawn, repaired, somewhere clear. Rounds last 5 minutes: the clock is at the top of the field, and when it runs out the final scores show for 10 seconds, then everyone's score is cleared and every tank is put back on the field for the next round.

### Game controls

Key                       | Action
------------------------- | ------------
<kbd>W</kbd> / <kbd>↑</kbd> | Up
<kbd>S</kbd> / <kbd>↓</kbd> | Down
<kbd>A</kbd> / <kbd>←</kbd> | Left
<kbd>D</kbd> / <kbd>→</kbd> | Right
<kbd>Shift</kbd>          | Speed boost
<kbd>Space</kbd>          | Fire (hold to keep firing)
<kbd>Tab</kbd>            | Show the scoreboard (hold)
<kbd>Enter</kbd> / <kbd>R</kbd> | Respawn, once your tank is destroyed
<kbd>`</kbd>              | Show hitboxes and network stats

On a phone or tablet, tap the name line to bring up the keyboard, tap a tank and then PLAY, and drive with the on-screen stick, with FIRE and BOOST buttons on the right. SCORES (above the stick) opens and closes the scoreboard, and a RESPAWN button appears when your tank is destroyed. Landscape gives the most room.

### 3D first-person version (prototype)

Open **/3d.html** (for example http://localhost:1337/3d.html) for a low-poly first-person view of the same game, built with Three.js. It plays on the same server, so 2D and 3D players are in the same match.

Key                       | Action
------------------------- | ------------
<kbd>W</kbd> / <kbd>S</kbd> | Drive forward / back
<kbd>A</kbd> / <kbd>D</kbd> | Turn the tank
Mouse (click to capture it) | Aim the turret; <kbd>Esc</kbd> lets the mouse go
<kbd>←</kbd> / <kbd>→</kbd> | Aim the turret without a mouse
Click / <kbd>Space</kbd>   | Fire
<kbd>Shift</kbd>, <kbd>Tab</kbd>, <kbd>Enter</kbd> | Boost, scoreboard, respawn, as in 2D

On a phone the stick drives (up/down forward and back, left/right turn), dragging anywhere else on the screen aims, and FIRE, BOOST and SCORES work as in 2D.

## Running it

You need Node.js 22.18 or newer (Node 24 or 26 LTS recommended). Node runs the TypeScript server directly, so there's no server build step.

```sh
npm install
npm run dev        # http://localhost:1337, reloads when you change code
```

For a deployment:

```sh
npm run build      # bundles the client into dist/client
npm start          # serves the game and dist/client on $PORT (default 1337)
```

Set `ROUND_MINUTES` to change the round length, e.g. `ROUND_MINUTES=10 npm start`, or `ROUND_MINUTES=0` for one endless round where scores last until a player leaves.

Other players on your network can join at `http://<your IP>:1337`; you may need to allow the port through your firewall.

Other commands: `npm test` runs the tests and `npm run typecheck` checks types.

### Testing with lag

Add `?lag=200&jitter=50` to the page address to fake a 200ms round trip with up to 50ms of random variation each way. Open two windows, one with lag and one without, to see how the game feels on a slow connection. `?debug` turns on the hitbox and network overlay from the start.

## How it works

```
shared/    game rules used by both sides: movement, missiles, hits (sim.ts)
server/    Express + Socket.IO server and the authoritative game loop
client/    the browser game: menus, prediction, interpolation, Canvas drawing
art/       source art (Photoshop files and unused textures)
```

**The server decides everything.** Clients send only which keys are held, one numbered input per 1/60s step. The server runs the game at a fixed 60 steps a second, applies each player's inputs, moves missiles, decides hits, and sends the world to everyone 20 times a second. A client can't move faster or teleport by sending something different.

**Your own tank moves instantly.** The client runs the same `stepTank` code from `shared/sim.ts` on its own inputs straight away. Each snapshot from the server says which of your inputs it has applied; the client starts from the server's position and replays the ones still in flight. Because both sides run the same code, the answer is normally identical. When it isn't (for example, another tank was in the way), the difference is blended out over a few frames.

**Other tanks are drawn slightly in the past**, blended between the two snapshots either side of that moment, so they move smoothly however unevenly packets arrive. The delay is about 75ms on a steady connection and grows on a jittery one. Missiles and explosions carry their start time and velocity, so they're placed exactly, with no blending needed.

Movement uses fixed time steps on both sides, so the game plays the same at 30, 60 or 144 frames a second.

`client/src/netcode.test.ts` plays a server, two clients and a simulated network against each other in fake time, at several frame rates and connection qualities, and checks that your own tank is never corrected and the other player's tank never jumps or moves backwards.
