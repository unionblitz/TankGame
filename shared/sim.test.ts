import { describe, expect, it } from "vitest";
import { EXPLOSION_MS, FIRE_COOLDOWN_MS, TANK_SPEED, TICK_HZ, TURN_SPEED, WORLD_WIDTH } from "./constants.ts";
import { bounds, polygonsIntersect, rotatedRect } from "./geometry.ts";
import { applyInput, createWorld, HitZone, isDestroyed, Keys, respawnTank, stepTank, stepWorld, tankPolygon, wrapAngle, type Kill, type TankState, type World } from "./sim.ts";

function tank(overrides: Partial<TankState> = {}): TankState {
  return { id: "a", name: "A", color: "red", x: 300, y: 300, rot: 0, damage: 0, hits: 0, ...overrides };
}

function addTank(world: World, t: TankState): TankState {
  world.tanks.set(t.id, t);
  return t;
}

function run(world: World, steps: number, inputs: Record<string, number> = {}): Kill[] {
  const kills: Kill[] = [];
  for (let i = 0; i < steps; i++) {
    for (const [id, keys] of Object.entries(inputs)) applyInput(world, id, keys);
    kills.push(...stepWorld(world));
  }
  return kills;
}

describe("geometry", () => {
  it("finds overlapping and separate rectangles", () => {
    const a = rotatedRect(0, 0, 10, 10, 0);
    expect(polygonsIntersect(a, rotatedRect(5, 5, 10, 10, Math.PI / 4))).toBe(true);
    expect(polygonsIntersect(a, rotatedRect(20, 0, 10, 10, 0))).toBe(false);
  });
});

describe("tank movement", () => {
  it("moves at the same speed per second as the original game", () => {
    const t = tank();
    for (let i = 0; i < TICK_HZ; i++) stepTank(t, Keys.Right, []);
    expect(t.x).toBeCloseTo(300 + TANK_SPEED);
    expect(t.y).toBe(300);
  });

  it("goes three times as fast with boost", () => {
    const t = tank();
    for (let i = 0; i < TICK_HZ; i++) stepTank(t, Keys.Down | Keys.Boost, []);
    expect(t.y).toBeCloseTo(300 + 3 * TANK_SPEED);
  });

  it("turns to face the direction it drives", () => {
    const facing = (keys: number) => {
      const t = tank();
      stepTank(t, keys, []);
      return { dx: Math.round(-Math.sin(t.rot) * 100) / 100, dy: Math.round(Math.cos(t.rot) * 100) / 100, moved: { x: Math.sign(t.x - 300), y: Math.sign(t.y - 300) } };
    };
    for (const keys of [Keys.Up, Keys.Down, Keys.Left, Keys.Right, Keys.Up | Keys.Left, Keys.Down | Keys.Right]) {
      const f = facing(keys);
      expect(Math.sign(f.dx) + 0).toBe(f.moved.x + 0);
      expect(Math.sign(f.dy) + 0).toBe(f.moved.y + 0);
    }
  });

  it("stays on the field", () => {
    const t = tank({ x: WORLD_WIDTH - 50, rot: -Math.PI / 2 });
    for (let i = 0; i < 200; i++) stepTank(t, Keys.Right | Keys.Boost, []);
    expect(bounds(tankPolygon(t)).maxX).toBeLessThanOrEqual(WORLD_WIDTH + 1e-9);
  });

  it("can't drive into another tank", () => {
    const t = tank();
    const other = tank({ id: "b", y: 300 + 113 });
    for (let i = 0; i < 60; i++) stepTank(t, Keys.Down, [other]);
    expect(polygonsIntersect(tankPolygon(t), tankPolygon(other))).toBe(false);
    expect(t.y).toBeCloseTo(301); // stops touching, 1px further on
  });

  it("can drive through a wreck", () => {
    const t = tank();
    const wreck = tank({ id: "b", y: 300 + 113, damage: 1 });
    stepTank(t, Keys.Down, [wreck]);
    expect(t.y).toBeGreaterThan(300);
  });
});

describe("missiles", () => {
  it("damages the tank it hits and shows a decal on the side it hit", () => {
    const world = createWorld();
    addTank(world, tank({ id: "shooter", x: 300, y: 200, rot: 0 })); // facing down
    const target = addTank(world, tank({ id: "target", x: 300, y: 500, rot: Math.PI })); // facing up
    run(world, 1, { shooter: Keys.Fire });
    run(world, 120);
    expect(target.damage).toBeCloseTo(0.15);
    // the missile came from above; the target faces up, so in its own frame the hit is at the bottom (lower)
    expect(target.hits & (HitZone.LowerLeft | HitZone.LowerRight)).not.toBe(0);
    expect(world.missiles).toHaveLength(0);
  });

  it("destroys a tank after seven hits, which then can't move or fire (issue #1)", () => {
    const world = createWorld();
    addTank(world, tank({ id: "shooter", x: 300, y: 200 }));
    const target = addTank(world, tank({ id: "target", x: 300, y: 500 }));
    for (let i = 0; i < 7; i++) run(world, (FIRE_COOLDOWN_MS / 1000) * TICK_HZ + 1, { shooter: Keys.Fire });
    run(world, 120);
    expect(isDestroyed(target)).toBe(true);

    const before = { x: target.x, y: target.y };
    run(world, 60, { target: Keys.Left | Keys.Fire });
    expect({ x: target.x, y: target.y }).toEqual(before);
    expect(world.missiles.filter((m) => m.owner === "target")).toHaveLength(0);
  });

  it("reports who destroyed whom, once", () => {
    const world = createWorld();
    addTank(world, tank({ id: "shooter", x: 300, y: 200 }));
    addTank(world, tank({ id: "target", x: 300, y: 500 }));
    const kills: Kill[] = [];
    for (let i = 0; i < 9; i++) kills.push(...run(world, (FIRE_COOLDOWN_MS / 1000) * TICK_HZ + 1, { shooter: Keys.Fire }));
    kills.push(...run(world, 120));
    expect(kills).toEqual([{ killer: "shooter", victim: "target" }]);
  });

  it("respawns a wreck repaired, clear of other tanks", () => {
    const world = createWorld();
    const other = addTank(world, tank({ id: "other", x: 500, y: 400 }));
    const wreck = addTank(world, tank({ id: "wreck", damage: 1, hits: 15 }));
    respawnTank(world, wreck);
    expect(isDestroyed(wreck)).toBe(false);
    expect(wreck.hits).toBe(0);
    expect(polygonsIntersect(tankPolygon(wreck), tankPolygon(other))).toBe(false);
  });

  it("fires at most once per cooldown while fire is held", () => {
    const world = createWorld();
    addTank(world, tank({ id: "a", x: 100, y: 100, rot: -Math.PI / 2 }));
    run(world, TICK_HZ, { a: Keys.Fire });
    const fired = world.nextId - 1 - world.explosions.length;
    expect(fired).toBe(Math.ceil(1000 / FIRE_COOLDOWN_MS));
  });

  it("explodes at the edge of the field, and the explosion ends", () => {
    const world = createWorld();
    addTank(world, tank({ id: "a", x: 900, y: 400, rot: -Math.PI / 2 })); // facing right
    run(world, 1, { a: Keys.Fire });
    run(world, 30);
    expect(world.missiles).toHaveLength(0);
    expect(world.explosions).toHaveLength(1);
    expect(world.explosions[0]!.x).toBe(WORLD_WIDTH);
    run(world, (EXPLOSION_MS / 1000) * TICK_HZ + 1);
    expect(world.explosions).toHaveLength(0);
  });
});

describe("tank-style driving (the 3D client)", () => {
  const second = TICK_HZ;

  it("drives forward along the hull and turns with left and right", () => {
    const t = tank({ rot: 0 }); // facing down the field (+y)
    for (let i = 0; i < second; i++) stepTank(t, Keys.Up, [], 0);
    expect(t.x).toBeCloseTo(300);
    expect(t.y).toBeCloseTo(300 + TANK_SPEED);

    for (let i = 0; i < second; i++) stepTank(t, Keys.Right, [], 0);
    expect(t.rot).toBeCloseTo(wrapAngle(TURN_SPEED));
    expect(t.y).toBeCloseTo(300 + TANK_SPEED); // turning on the spot doesn't move it

    const before = { x: t.x, y: t.y };
    stepTank(t, Keys.Down, [], 0);
    // backwards is away from (-sin rot, cos rot)
    expect(t.x - before.x).toBeCloseTo((Math.sin(t.rot) * TANK_SPEED) / TICK_HZ);
    expect(t.y - before.y).toBeCloseTo((-Math.cos(t.rot) * TANK_SPEED) / TICK_HZ);
  });

  it("points the turret at the aim and fires that way, whatever way the hull faces", () => {
    const world = createWorld();
    const shooter = addTank(world, tank({ id: "shooter", x: 300, y: 400, rot: 0 })); // hull faces down
    const target = addTank(world, tank({ id: "target", x: 700, y: 400 }));
    applyInput(world, "shooter", Keys.Fire, -Math.PI / 2); // aim right
    expect(shooter.turret).toBeCloseTo(-Math.PI / 2);
    expect(shooter.rot).toBe(0);
    run(world, 120);
    expect(target.damage).toBeCloseTo(0.15);
  });

  it("keeps angles in range as a tank keeps turning", () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI / 2 - 4 * Math.PI)).toBeCloseTo(-Math.PI / 2);
    const t = tank();
    for (let i = 0; i < 20 * second; i++) stepTank(t, Keys.Left, [], 0);
    expect(Math.abs(t.rot)).toBeLessThanOrEqual(Math.PI);
  });

  it("leaves the 2D controls as they were: no aim, no turret", () => {
    const t = tank();
    stepTank(t, Keys.Right, []);
    expect(t.rot).toBeCloseTo(-Math.PI / 2);
    expect(t.turret).toBeUndefined();
  });
});
