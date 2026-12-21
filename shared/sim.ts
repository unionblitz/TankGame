// The game rules. The server runs all of this; the client runs stepTank to
// predict its own tank, so the two agree on where it ends up.

import {
  BOOST_MULTIPLIER,
  DAMAGE_PER_HIT,
  EXPLOSION_MS,
  FIRE_COOLDOWN_MS,
  MISSILE_LENGTH,
  MISSILE_SPEED,
  MISSILE_THICKNESS,
  TANK_HEIGHT,
  TANK_SPEED,
  TANK_WIDTH,
  TICK_MS,
  TURN_SPEED,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type TankColor,
} from "./constants.ts";
import { bounds, polygonsIntersect, rotatedRect, toLocal, type Vec } from "./geometry.ts";

//#region input

export const Keys = {
  Up: 1,
  Down: 2,
  Left: 4,
  Right: 8,
  Boost: 16,
  Fire: 32,
} as const;

/**
 * One fixed step of a player's input. `keys` is a bitmask of Keys.
 *
 * With `aim` (the 3D client), the tank drives like a real tank: Up and Down
 * go forward and back along the hull, Left and Right turn it, and the turret
 * points at `aim` (a world rotation, like `rot`) and fires that way. Without
 * it, the keys pick one of 8 directions and the gun faces the way it drives.
 */
export interface Input {
  seq: number;
  keys: number;
  aim?: number;
}

//#endregion

//#region tanks

/**
 * A tank, by its centre. `rot` is the canvas rotation of the sprite, which
 * faces down at rot = 0, so the tank drives towards (-sin rot, cos rot).
 */
export interface TankState {
  id: string;
  name: string;
  color: TankColor;
  x: number;
  y: number;
  rot: number;
  /** 0 = untouched, 1 = destroyed */
  damage: number;
  /** Bitmask of the damage decals to show; see HitZone. */
  hits: number;
  /** Where the turret points, for tanks aimed separately from the hull (see Input.aim). */
  turret?: number;
}

/** Which corner of the tank (in the sprite's own frame) a missile hit. */
export const HitZone = {
  UpperLeft: 1,
  LowerLeft: 2,
  UpperRight: 4,
  LowerRight: 8,
} as const;

export function isDestroyed(tank: TankState): boolean {
  return tank.damage >= 1;
}

export function tankPolygon(tank: Pick<TankState, "x" | "y" | "rot">): Vec[] {
  return rotatedRect(tank.x, tank.y, TANK_WIDTH, TANK_HEIGHT, tank.rot);
}

const QUARTER = Math.PI / 4;

/** Direction for the held keys, matching the original 8-way controls. */
function heading(keys: number): { dx: number; dy: number; rot: number } | null {
  const up = (keys & Keys.Up) !== 0;
  const down = (keys & Keys.Down) !== 0;
  const left = (keys & Keys.Left) !== 0;
  const right = (keys & Keys.Right) !== 0;

  if (left && up) return { dx: -1, dy: -1, rot: 3 * QUARTER };
  if (left && down) return { dx: -1, dy: 1, rot: QUARTER };
  if (right && up) return { dx: 1, dy: -1, rot: -3 * QUARTER };
  if (right && down) return { dx: 1, dy: 1, rot: -QUARTER };
  // one key at a time; as before, a later key in this list wins
  if (right) return { dx: 1, dy: 0, rot: -2 * QUARTER };
  if (left) return { dx: -1, dy: 0, rot: 2 * QUARTER };
  if (down) return { dx: 0, dy: 1, rot: 0 };
  if (up) return { dx: 0, dy: -1, rot: Math.PI };
  return null;
}

/** Keep an angle in (-PI, PI], so it doesn't grow without bound as a tank turns. */
export function wrapAngle(a: number): number {
  const wrapped = a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/** Tank-style driving: forward/back along the hull, and turning. Null when nothing is held. */
function drive(tank: TankState, keys: number): { dx: number; dy: number; rot: number } | null {
  const forward = Number((keys & Keys.Up) !== 0) - Number((keys & Keys.Down) !== 0);
  const turn = Number((keys & Keys.Right) !== 0) - Number((keys & Keys.Left) !== 0);
  if (forward === 0 && turn === 0) return null;
  const rot = wrapAngle(tank.rot + (turn * TURN_SPEED * TICK_MS) / 1000);
  return { dx: -Math.sin(rot) * forward, dy: Math.cos(rot) * forward, rot };
}

/**
 * Move a tank for one fixed step. Destroyed tanks don't move (issue #1).
 * A move that would overlap another living tank is undone. With `aim`, the
 * tank drives tank-style and its turret turns to `aim` (see Input).
 */
export function stepTank(tank: TankState, keys: number, others: readonly TankState[], aim?: number): void {
  if (isDestroyed(tank)) return;
  if (aim !== undefined) tank.turret = wrapAngle(aim);
  const dir = aim === undefined ? heading(keys) : drive(tank, keys);
  if (!dir) return;

  const step = (TANK_SPEED * ((keys & Keys.Boost) !== 0 ? BOOST_MULTIPLIER : 1) * TICK_MS) / 1000;
  const prior = { x: tank.x, y: tank.y, rot: tank.rot };

  tank.rot = dir.rot;
  tank.x += dir.dx * step;
  tank.y += dir.dy * step;

  // keep the whole (rotated) tank on the field
  const box = bounds(tankPolygon(tank));
  if (box.minX < 0) tank.x -= box.minX;
  if (box.maxX > WORLD_WIDTH) tank.x -= box.maxX - WORLD_WIDTH;
  if (box.minY < 0) tank.y -= box.minY;
  if (box.maxY > WORLD_HEIGHT) tank.y -= box.maxY - WORLD_HEIGHT;

  const mine = tankPolygon(tank);
  for (const other of others) {
    if (other.id === tank.id || isDestroyed(other)) continue;
    if (polygonsIntersect(mine, tankPolygon(other))) {
      tank.x = prior.x;
      tank.y = prior.y;
      tank.rot = prior.rot;
      return;
    }
  }
}

//#endregion

//#region missiles and explosions

/**
 * Missiles fly in a straight line, so a spawn point, velocity and spawn time
 * describe one completely: clients can draw it at any moment without
 * waiting for updates.
 */
export interface MissileState {
  id: number;
  owner: string;
  x0: number;
  y0: number;
  /** pixels per second */
  vx: number;
  vy: number;
  /** sim time (ms) it was fired */
  t0: number;
}

export interface ExplosionState {
  id: number;
  /** The missile that made it, so clients know when to stop drawing that missile. */
  missile: number;
  x: number;
  y: number;
  rot: number;
  /** sim time (ms) it started */
  t0: number;
}

export function missilePosition(m: MissileState, t: number): Vec {
  const secs = (t - m.t0) / 1000;
  return { x: m.x0 + m.vx * secs, y: m.y0 + m.vy * secs };
}

/** The missile's direction of travel, as a canvas rotation for a sprite pointing right. */
export function missileRotation(m: MissileState): number {
  return Math.atan2(m.vy, m.vx);
}

function missileTip(m: MissileState, t: number): Vec {
  const p = missilePosition(m, t);
  const rot = missileRotation(m);
  return { x: p.x + Math.cos(rot) * MISSILE_LENGTH, y: p.y + Math.sin(rot) * MISSILE_LENGTH };
}

export function missilePolygon(m: MissileState, t: number): Vec[] {
  const p = missilePosition(m, t);
  const rot = missileRotation(m);
  const half = MISSILE_LENGTH / 2;
  return rotatedRect(p.x + Math.cos(rot) * half, p.y + Math.sin(rot) * half, MISSILE_LENGTH, MISSILE_THICKNESS, rot);
}

//#endregion

//#region world

export interface World {
  /** sim time in ms; advances TICK_MS per step */
  time: number;
  tanks: Map<string, TankState>;
  missiles: MissileState[];
  explosions: ExplosionState[];
  nextId: number;
  /** sim time each tank last fired, for the cooldown */
  lastFired: Map<string, number>;
}

export function createWorld(): World {
  return { time: 0, tanks: new Map(), missiles: [], explosions: [], nextId: 1, lastFired: new Map() };
}

/** Apply one input from a player: movement, and firing if the gun is ready. */
export function applyInput(world: World, tankId: string, keys: number, aim?: number): void {
  const tank = world.tanks.get(tankId);
  if (!tank) return;

  stepTank(tank, keys, [...world.tanks.values()], aim);
  const gun = tank.turret ?? tank.rot;

  if ((keys & Keys.Fire) !== 0 && !isDestroyed(tank)) {
    const last = world.lastFired.get(tankId) ?? -Infinity;
    if (world.time - last >= FIRE_COOLDOWN_MS) {
      world.lastFired.set(tankId, world.time);
      world.missiles.push({
        id: world.nextId++,
        owner: tankId,
        x0: tank.x,
        y0: tank.y,
        vx: -Math.sin(gun) * MISSILE_SPEED,
        vy: Math.cos(gun) * MISSILE_SPEED,
        t0: world.time,
      });
    }
  }
}

function zoneOf(tank: TankState, p: Vec): number {
  const local = toLocal(p, tank.x, tank.y, tank.rot);
  if (local.x < 0) return local.y < 0 ? HitZone.UpperLeft : HitZone.LowerLeft;
  return local.y < 0 ? HitZone.UpperRight : HitZone.LowerRight;
}

/** A tank destroyed by another tank's missile. */
export interface Kill {
  killer: string;
  victim: string;
}

/** Advance missiles and explosions by one fixed step. Returns the tanks destroyed in it. */
export function stepWorld(world: World): Kill[] {
  world.time += TICK_MS;
  const t = world.time;

  const living = [...world.tanks.values()].filter((tank) => !isDestroyed(tank));
  const flying: MissileState[] = [];
  const kills: Kill[] = [];

  for (const m of world.missiles) {
    const tip = missileTip(m, t);
    const poly = missilePolygon(m, t);
    const target = living.find((tank) => tank.id !== m.owner && !isDestroyed(tank) && polygonsIntersect(poly, tankPolygon(tank)));

    if (target) {
      target.hits |= zoneOf(target, tip);
      target.damage = Math.min(1, Math.round((target.damage + DAMAGE_PER_HIT) * 100) / 100);
      if (isDestroyed(target)) kills.push({ killer: m.owner, victim: target.id });
      world.explosions.push({ id: world.nextId++, missile: m.id, x: tip.x, y: tip.y, rot: -missileRotation(m), t0: t });
      continue;
    }

    const out = tip.x < 0 || tip.y < 0 || tip.x > WORLD_WIDTH || tip.y > WORLD_HEIGHT;
    if (out) {
      const x = Math.min(Math.max(tip.x, 0), WORLD_WIDTH);
      const y = Math.min(Math.max(tip.y, 0), WORLD_HEIGHT);
      world.explosions.push({ id: world.nextId++, missile: m.id, x, y, rot: -missileRotation(m), t0: t });
      continue;
    }

    flying.push(m);
  }

  world.missiles = flying;
  world.explosions = world.explosions.filter((e) => t - e.t0 < EXPLOSION_MS);
  return kills;
}

/** Pick a spot for a new tank that doesn't overlap a living one. */
export function spawnPoint(world: World, random: () => number = Math.random): { x: number; y: number; rot: number } {
  const others = [...world.tanks.values()].filter((tank) => !isDestroyed(tank));
  let candidate = { x: 0, y: 0, rot: 0 };
  for (let attempt = 0; attempt < 30; attempt++) {
    candidate = {
      x: 100 + TANK_WIDTH / 2 + random() * (WORLD_WIDTH - 200 - TANK_WIDTH),
      y: 100 + TANK_HEIGHT / 2 + random() * (WORLD_HEIGHT - 200 - TANK_HEIGHT),
      rot: random() < 0.5 ? 0 : Math.PI,
    };
    const poly = tankPolygon(candidate);
    if (!others.some((tank) => polygonsIntersect(poly, tankPolygon(tank)))) break;
  }
  return candidate;
}

/** Put a tank back on the field, repaired, somewhere clear. */
export function respawnTank(world: World, tank: TankState, random: () => number = Math.random): void {
  // it's still a wreck while picking the spot, so the wreck doesn't block it
  Object.assign(tank, spawnPoint(world, random), { damage: 0, hits: 0 });
  world.lastFired.delete(tank.id);
}

//#endregion
