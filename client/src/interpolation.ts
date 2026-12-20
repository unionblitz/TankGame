// Other players' tanks are drawn a little in the past, blended between the
// two snapshots either side of that moment. Missiles and explosions carry
// their start time and velocity, so they're placed exactly at that moment
// instead of being blended.

import { EXPLOSION_MS } from "../../shared/constants.ts";
import type { Snapshot, TankSnapshot } from "../../shared/protocol.ts";
import { missilePosition, missileRotation, wrapAngle, type ExplosionState, type MissileState } from "../../shared/sim.ts";

/** Blend two angles the short way round. */
export function lerpAngle(a: number, b: number, alpha: number): number {
  return a + wrapAngle(b - a) * alpha;
}

export interface DrawnMissile {
  x: number;
  y: number;
  rot: number;
  age: number;
}

export interface DrawnExplosion {
  x: number;
  y: number;
  rot: number;
  age: number;
}

export interface Frame {
  tanks: TankSnapshot[];
  missiles: DrawnMissile[];
  explosions: DrawnExplosion[];
}

export class SnapshotBuffer {
  private snapshots: Snapshot[] = [];
  private missiles = new Map<number, MissileState>();
  private explosions = new Map<number, ExplosionState>();
  /** when each missile stopped (its explosion's start time) */
  private missileEnds = new Map<number, number>();

  add(snapshot: Snapshot): void {
    const newest = this.snapshots.at(-1);
    if (newest && snapshot.t <= newest.t) return; // late duplicate
    this.snapshots.push(snapshot);
    if (this.snapshots.length > 100) this.snapshots.shift(); // e.g. the tab is in the background
    for (const m of snapshot.missiles) this.missiles.set(m.id, m);
    for (const e of snapshot.explosions) {
      this.explosions.set(e.id, e);
      this.missileEnds.set(e.missile, e.t0);
    }
  }

  get latest(): Snapshot | undefined {
    return this.snapshots.at(-1);
  }

  /** The world as it was at server time `t`. */
  sample(t: number): Frame {
    // keep one snapshot at or before t, and everything after it
    while (this.snapshots.length > 2 && this.snapshots[1]!.t <= t) this.snapshots.shift();
    this.forgetBefore(t - EXPLOSION_MS - 1000);

    const older = this.snapshots[0];
    const newer = this.snapshots[1];
    if (!older) return { tanks: [], missiles: [], explosions: [] };

    let tanks = older.tanks;
    if (newer && older.t <= t) {
      const alpha = Math.min(1, (t - older.t) / (newer.t - older.t));
      const next = new Map(newer.tanks.map((tank) => [tank.id, tank]));
      tanks = older.tanks
        .filter((tank) => next.has(tank.id))
        .map((tank) => {
          const to = next.get(tank.id)!;
          const nearer = alpha < 0.5 ? tank : to;
          const blended = {
            ...nearer,
            x: tank.x + (to.x - tank.x) * alpha,
            y: tank.y + (to.y - tank.y) * alpha,
            rot: lerpAngle(tank.rot, to.rot, alpha),
          };
          if (tank.turret !== undefined && to.turret !== undefined) blended.turret = lerpAngle(tank.turret, to.turret, alpha);
          return blended;
        });
      // players who joined between the two snapshots
      if (alpha >= 0.5) tanks.push(...newer.tanks.filter((tank) => !older.tanks.some((o) => o.id === tank.id)));
    }

    const missiles: DrawnMissile[] = [];
    for (const m of this.missiles.values()) {
      const end = this.missileEnds.get(m.id) ?? Infinity;
      if (m.t0 > t || t >= end) continue;
      missiles.push({ ...missilePosition(m, t), rot: missileRotation(m), age: t - m.t0 });
    }

    const explosions: DrawnExplosion[] = [];
    for (const e of this.explosions.values()) {
      const age = t - e.t0;
      if (age >= 0 && age < EXPLOSION_MS) explosions.push({ x: e.x, y: e.y, rot: e.rot, age });
    }

    return { tanks, missiles, explosions };
  }

  private forgetBefore(t: number): void {
    for (const [id, m] of this.missiles) {
      // a missile crosses the field in a few seconds; drop any we never saw end
      if (m.t0 < t - 10_000) this.missiles.delete(id);
    }
    for (const [id, e] of this.explosions) {
      if (e.t0 < t) {
        this.explosions.delete(id);
        this.missiles.delete(e.missile);
        this.missileEnds.delete(e.missile);
      }
    }
  }
}
