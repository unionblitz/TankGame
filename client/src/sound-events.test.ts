import { describe, expect, it } from "vitest";
import type { Snapshot, TankSnapshot } from "../../shared/protocol.ts";
import { spatial } from "./audio.ts";
import { LocalGun, soundEvents } from "./sound-events.ts";

function tank(id: string, extra: Partial<TankSnapshot> = {}): TankSnapshot {
  return { id, name: id, color: "red", x: 100, y: 100, rot: 0, damage: 0, hits: 0, ack: 0, kills: 0, deaths: 0, respawnAt: null, ...extra };
}

function snap(extra: Partial<Snapshot> = {}): Snapshot {
  return { t: 0, tanks: [], missiles: [], explosions: [], round: { endsAt: null, over: false, nextAt: null }, ...extra };
}

const missile = (id: number, owner: string) => ({ id, owner, x0: 10, y0: 20, vx: 0, vy: 297, t0: 0 });

describe("soundEvents", () => {
  it("plays nothing for the first snapshot", () => {
    expect(soundEvents(undefined, snap({ missiles: [missile(1, "b")] }), "a")).toEqual([]);
  });

  it("plays other players' new missiles but not ours", () => {
    const events = soundEvents(snap({ missiles: [missile(1, "b")] }), snap({ missiles: [missile(1, "b"), missile(2, "b"), missile(3, "a")] }), "a");
    expect(events).toEqual([{ kind: "fire", at: { x: 10, y: 20 } }]);
  });

  it("tells a hit tank from a missile reaching the edge", () => {
    const prev = snap({ tanks: [tank("a"), tank("b", { x: 500, y: 500 })] });
    const next = snap({
      tanks: [tank("a"), tank("b", { x: 500, y: 500, damage: 0.15 })],
      explosions: [
        { id: 9, missile: 1, x: 520, y: 470, rot: 0, t0: 0 },
        { id: 10, missile: 2, x: 0, y: 300, rot: 0, t0: 0 },
      ],
    });
    expect(soundEvents(prev, next, "a")).toEqual([
      { kind: "hit", at: { x: 500, y: 500 }, mine: false },
      { kind: "impact", at: { x: 0, y: 300 } },
    ]);
  });

  it("booms when a tank is destroyed, and credits our kill", () => {
    const prev = snap({ tanks: [tank("a"), tank("b", { damage: 0.9 })] });
    const next = snap({ tanks: [tank("a", { kills: 1 }), tank("b", { damage: 1 })] });
    expect(soundEvents(prev, next, "a")).toEqual([{ kind: "kill" }, { kind: "destroyed", at: { x: 100, y: 100 }, mine: false }]);
  });

  it("marks our own hits and respawns as ours", () => {
    expect(soundEvents(snap({ tanks: [tank("a")] }), snap({ tanks: [tank("a", { damage: 0.15 })] }), "a")).toEqual([
      { kind: "hit", at: { x: 100, y: 100 }, mine: true },
    ]);
    expect(soundEvents(snap({ tanks: [tank("a", { damage: 1 })] }), snap({ tanks: [tank("a", { x: 300 })] }), "a")).toEqual([
      { kind: "respawn", at: { x: 300, y: 100 }, mine: true },
    ]);
  });

  it("marks the start and end of a round", () => {
    const playing = snap();
    const over = snap({ round: { endsAt: null, over: true, nextAt: 10 } });
    expect(soundEvents(playing, over, "a")).toEqual([{ kind: "roundOver" }]);
    expect(soundEvents(over, playing, "a")).toEqual([{ kind: "roundStart" }]);
  });
});

describe("LocalGun", () => {
  it("fires on the server's cooldown while fire is held", () => {
    const gun = new LocalGun();
    const shots = [0, 100, 399, 400, 500, 800].filter((t) => gun.step(t, true, 400));
    expect(shots).toEqual([0, 400, 800]);
    expect(gun.step(2000, false, 400)).toBe(false);
  });
});

describe("spatial", () => {
  it("is full volume and centred with no listener or place", () => {
    expect(spatial(undefined, { x: 0, y: 0 })).toEqual({ gain: 1, pan: 0 });
    expect(spatial({ x: 5, y: 5 }, null)).toEqual({ gain: 1, pan: 0 });
  });

  it("gets quieter with distance", () => {
    const near = spatial({ x: 100, y: 0 }, { x: 0, y: 0 }).gain;
    const far = spatial({ x: 900, y: 0 }, { x: 0, y: 0 }).gain;
    expect(far).toBeLessThan(near);
    expect(spatial({ x: 450, y: 0 }, { x: 0, y: 0 }).gain).toBeCloseTo(0.5);
  });

  it("pans by x looking down on the 2D field", () => {
    expect(spatial({ x: 300, y: 0 }, { x: 0, y: 0 }).pan).toBeGreaterThan(0);
    expect(spatial({ x: -300, y: 0 }, { x: 0, y: 0 }).pan).toBeLessThan(0);
  });

  it("pans by the camera's view in 3D", () => {
    // facing 0 looks along +y, which puts -x on the right (see placeCamera)
    expect(spatial({ x: -100, y: 0 }, { x: 0, y: 0, facing: 0 }).pan).toBeGreaterThan(0.5);
    expect(spatial({ x: 0, y: 100 }, { x: 0, y: 0, facing: 0 }).pan).toBeCloseTo(0);
    // turned a quarter turn, +y is now on one side
    expect(Math.abs(spatial({ x: 0, y: 100 }, { x: 0, y: 0, facing: Math.PI / 2 }).pan)).toBeGreaterThan(0.5);
  });
});
