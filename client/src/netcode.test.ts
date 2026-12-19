// Plays the server, two clients and a laggy, jittery network against each
// other in simulated time, and checks what the players would see.

import { describe, expect, it } from "vitest";
import { TICK_MS } from "../../shared/constants.ts";
import type { Snapshot } from "../../shared/protocol.ts";
import { Keys, type Input } from "../../shared/sim.ts";
import { Game } from "../../server/game.ts";
import { ServerClock } from "./connection.ts";
import { SnapshotBuffer } from "./interpolation.ts";
import { Predictor } from "./prediction.ts";

/** Deterministic random numbers so the test is repeatable. */
function seeded(seed: number): () => number {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

interface Delivery {
  at: number;
  deliver: (at: number) => void;
}

function simulate(oneWayMs: number, jitterMs: number, frameMs: number) {
  const random = seeded(7);
  const game = new Game();
  const queue: Delivery[] = [];
  let lastIn = 0;
  let lastOut = 0;
  const send = (now: number, dir: "in" | "out", deliver: (at: number) => void) => {
    const at = Math.max(now + oneWayMs + random() * jitterMs, dir === "in" ? lastIn : lastOut);
    if (dir === "in") lastIn = at;
    else lastOut = at;
    queue.push({ at, deliver });
  };

  game.join("driver", { name: "DRIVER", color: "red" });
  game.join("watcher", { name: "WATCHER", color: "blue" });
  // put them well apart
  Object.assign(game.world.tanks.get("driver")!, { x: 200, y: 200, rot: 0 });
  Object.assign(game.world.tanks.get("watcher")!, { x: 800, y: 600, rot: 0 });

  const predictor = new Predictor();
  const driverBuffer = new SnapshotBuffer();
  const watcherBuffer = new SnapshotBuffer();
  const watcherClock = new ServerClock();
  let unsent: Input[] = [];
  let stepTime = 0;

  const corrections: number[] = [];
  const seen: number[] = [];

  let serverTime = 0;
  for (let now = 0; now < 4000; now += frameMs) {
    // server: fixed ticks
    while (serverTime + TICK_MS <= now) {
      serverTime += TICK_MS;
      const snapshot = game.tick();
      if (snapshot) {
        const copy: Snapshot = structuredClone(snapshot);
        send(serverTime, "in", () => {
          driverBuffer.add(copy);
          const mine = copy.tanks.find((t) => t.id === "driver");
          if (mine) {
            const before = predictor.drawn();
            predictor.reconcile(mine, copy.tanks.filter((t) => t.id !== "driver"));
            if (before) corrections.push(Math.hypot(before.x - predictor.tank!.x, before.y - predictor.tank!.y));
          }
        });
        send(serverTime, "in", (at) => {
          watcherClock.sample(copy.t, at);
          watcherBuffer.add(copy);
        });
      }
    }

    // deliver whatever has arrived
    queue.sort((a, b) => a.at - b.at);
    while (queue.length > 0 && queue[0]!.at <= now) {
      const next = queue.shift()!;
      next.deliver(next.at);
    }

    // driver: hold right for two seconds, then stop
    stepTime += frameMs;
    while (stepTime >= TICK_MS) {
      stepTime -= TICK_MS;
      const input = predictor.step(now < 2000 ? Keys.Right : 0, []);
      if (input) unsent.push(input);
    }
    if (unsent.length > 0) {
      const batch = unsent;
      unsent = [];
      send(now, "out", () => game.receiveInputs("driver", batch));
    }
    predictor.smooth(frameMs);

    // watcher: draw the driver's tank
    if (watcherClock.ready) {
      const t = watcherClock.renderTime(now, frameMs);
      const driver = watcherBuffer.sample(t).tanks.find((tank) => tank.id === "driver");
      if (driver) seen.push(driver.x);
    }
  }
  return { corrections, seen, finalServerX: game.world.tanks.get("driver")!.x, finalPredictedX: predictor.tank!.x };
}

describe.each([
  ["a LAN", 5, 1],
  ["a typical connection", 50, 15],
  ["a bad connection", 150, 60],
])("on %s", (_, oneWay, jitter) => {
  for (const frameMs of [1000 / 60, 1000 / 144, 1000 / 30]) {
    it(`agrees with the server at ${Math.round(1000 / frameMs)}fps`, () => {
      const { corrections, seen, finalServerX, finalPredictedX } = simulate(oneWay, jitter, frameMs);

      expect(corrections.length).toBeGreaterThan(50);
      expect(seen.length).toBeGreaterThan(100);

      // our own tank: the server never has to correct the prediction
      expect(Math.max(...corrections)).toBeLessThan(0.05);
      expect(finalPredictedX).toBeCloseTo(finalServerX, 1);

      // the other player: the tank only ever moves forward, and never
      // jumps more than a few frames' worth of movement at once
      const steps = seen.slice(1).map((x, i) => x - seen[i]!);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-6);
      expect(Math.max(...steps)).toBeLessThan(60 * (frameMs / 1000) * 3);
      expect(seen.at(-1)).toBeCloseTo(finalServerX, 0);
    });
  }
});
