import { describe, expect, it } from "vitest";
import { TANK_SPEED, TICK_HZ, TICKS_PER_SNAPSHOT } from "../shared/constants.ts";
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
