import { describe, expect, it } from "vitest";
import { INTERMISSION_MS, RESPAWN_DELAY_MS, TANK_SPEED, TICK_HZ, TICK_MS, TICKS_PER_SNAPSHOT } from "../shared/constants.ts";
import { Keys } from "../shared/sim.ts";
import { cleanName, Game } from "./game.ts";

describe("joining", () => {
  it("cleans names the same way the name screen does", () => {
    expect(cleanName("  sam  the   tank!! ")).toBe("SAM THE TA");
    expect(cleanName("123")).toBeNull();
    expect(cleanName(42)).toBeNull();
  });

  it("rejects unknown colours", () => {
    const game = new Game();
    expect(game.join("a", { name: "A", color: "purple" as never }).ok).toBe(false);
    expect(game.join("a", { name: "A", color: "red" }).ok).toBe(true);
  });
});

describe("inputs", () => {
  it("applies inputs in order and reports the last one applied", () => {
    const game = new Game();
    game.join("a", { name: "A", color: "red" });
    game.receiveInputs("a", [{ seq: 1, keys: Keys.Right }, { seq: 2, keys: Keys.Right }]);
    game.receiveInputs("a", [{ seq: 2, keys: Keys.Right }, { seq: 1, keys: Keys.Left }]); // replays: ignored
    let snapshot = null;
    for (let i = 0; i < TICKS_PER_SNAPSHOT; i++) snapshot = game.tick() ?? snapshot;
    expect(snapshot!.tanks[0]!.ack).toBe(2);
  });

  it("aims the turret from the 3D client, and ignores an aim that isn't a number", () => {
    const game = new Game();
    game.join("a", { name: "A", color: "red" });
    game.receiveInputs("a", [{ seq: 1, keys: 0, aim: 1.25 }]);
    game.tick();
    expect(game.world.tanks.get("a")!.turret).toBeCloseTo(1.25);
    game.receiveInputs("a", [{ seq: 2, keys: 0, aim: "left" as never }, { seq: 3, keys: 0, aim: Infinity }]);
    game.tick();
    game.tick();
    expect(game.world.tanks.get("a")!.turret).toBeCloseTo(1.25);
  });

  it("won't let a client move faster by sending extra inputs", () => {
    const game = new Game();
    game.join("a", { name: "A", color: "red" });
    const start = game.world.tanks.get("a")!.x;
    // a second's worth of ticks, but ten seconds' worth of inputs
    game.receiveInputs("a", Array.from({ length: 10 * TICK_HZ }, (_, i) => ({ seq: i + 1, keys: Keys.Right })));
    for (let i = 0; i < TICK_HZ; i++) game.tick();
    const moved = game.world.tanks.get("a")!.x - start;
    expect(moved).toBeLessThanOrEqual(TANK_SPEED * 1.4);
  });

  it("ignores inputs that aren't well formed", () => {
    const game = new Game();
    game.join("a", { name: "A", color: "red" });
    expect(() => game.receiveInputs("a", [null, { seq: "x" }, "junk"])).not.toThrow();
    expect(() => game.receiveInputs("a", "junk")).not.toThrow();
  });
});

/** Two tanks facing each other; "a" is above "b" and faces down at it. */
function duel(options: { roundMinutes?: number } = {}): Game {
  const game = new Game({ roundMinutes: 0, ...options });
  game.join("a", { name: "A", color: "red" });
  game.join("b", { name: "B", color: "blue" });
  Object.assign(game.world.tanks.get("a")!, { x: 300, y: 200, rot: 0 });
  Object.assign(game.world.tanks.get("b")!, { x: 300, y: 500, rot: 0 });
  return game;
}

function ticks(game: Game, n: number): void {
  for (let i = 0; i < n; i++) game.tick();
}

/** "a" holds fire until "b" is destroyed. */
function destroyB(game: Game): void {
  let seq = 0;
  for (let i = 0; i < 20 * TICK_HZ && game.world.tanks.get("b")!.damage < 1; i++) {
    game.receiveInputs("a", [{ seq: ++seq, keys: Keys.Fire }]);
    game.tick();
  }
  expect(game.world.tanks.get("b")!.damage).toBe(1);
}

describe("scores and respawning", () => {
  it("counts kills and deaths", () => {
    const game = duel();
    destroyB(game);
    const [a, b] = game.snapshot().tanks;
    expect([a!.kills, a!.deaths, b!.kills, b!.deaths]).toEqual([1, 0, 0, 1]);
    expect(b!.respawnAt).toBe(game.world.time + RESPAWN_DELAY_MS);
    expect(a!.respawnAt).toBeNull();
  });

  it("lets a destroyed tank respawn only after the delay", () => {
    const game = duel();
    destroyB(game);
    expect(game.respawn("a")).toBe(false); // not destroyed
    expect(game.respawn("b")).toBe(false); // too soon
    ticks(game, Math.ceil(RESPAWN_DELAY_MS / TICK_MS));
    expect(game.respawn("b")).toBe(true);
    const b = game.snapshot().tanks.find((t) => t.id === "b")!;
    expect(b.damage).toBe(0);
    expect(b.respawnAt).toBeNull();
    expect(b.deaths).toBe(1); // the score stays
  });
});

describe("rounds", () => {
  it("are off with roundMinutes 0", () => {
    const game = duel();
    expect(game.snapshot().round).toEqual({ endsAt: null, over: false, nextAt: null });
  });

  it("end on time, freeze everyone, then restart with clean scores", () => {
    const game = duel({ roundMinutes: 0.5 });
    destroyB(game);
    const endsAt = game.snapshot().round.endsAt!;
    expect(endsAt).toBeCloseTo(30_000);
    ticks(game, Math.ceil((endsAt - game.world.time) / TICK_MS));
    expect(game.snapshot().round.over).toBe(true);

    // nobody moves or respawns between rounds
    const a = game.world.tanks.get("a")!;
    const x = a.x;
    game.receiveInputs("a", [{ seq: 100000, keys: Keys.Right }]);
    game.tick();
    expect(a.x).toBe(x);
    expect(game.respawn("b")).toBe(false);
    expect(game.snapshot().tanks.find((t) => t.id === "a")!.ack).toBe(100000);

    ticks(game, Math.ceil(INTERMISSION_MS / TICK_MS));
    const snap = game.snapshot();
    expect(snap.round.over).toBe(false);
    expect(snap.round.endsAt).toBeCloseTo(snap.t + 30_000, -2);
    for (const tank of snap.tanks) {
      expect([tank.kills, tank.deaths, tank.damage]).toEqual([0, 0, 0]);
    }
  });
});
