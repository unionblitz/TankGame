// Works out which sounds to play by comparing each snapshot from the server
// with the one before it: new missiles were fired, tanks that took damage
// were hit, and so on. Kept free of audio so it can be tested.

import type { Snapshot } from "../../shared/protocol.ts";
import { isDestroyed } from "../../shared/sim.ts";
import type { Place, Sfx } from "./audio.ts";

export type SoundEvent =
  | { kind: "fire"; at: Place }
  | { kind: "impact"; at: Place }
  | { kind: "hit"; at: Place; mine: boolean }
  | { kind: "destroyed"; at: Place; mine: boolean }
  | { kind: "kill" }
  | { kind: "respawn"; at: Place; mine: boolean }
  | { kind: "roundOver" }
  | { kind: "roundStart" };

/** An explosion this close (px) to a tank that just took damage is that hit, not a stray missile. */
const HIT_RADIUS = 110;

/**
 * Sounds for what changed between two snapshots. Our own shots are left
 * out: they play the moment we press fire instead of a round trip later.
 */
export function soundEvents(prev: Snapshot | null | undefined, next: Snapshot, myId: string | null): SoundEvent[] {
  if (!prev) return [];
  const events: SoundEvent[] = [];

  const oldMissiles = new Set(prev.missiles.map((m) => m.id));
  for (const m of next.missiles) {
    if (!oldMissiles.has(m.id) && m.owner !== myId) events.push({ kind: "fire", at: { x: m.x0, y: m.y0 } });
  }

  const before = new Map(prev.tanks.map((tank) => [tank.id, tank]));
  const hitPlaces: Place[] = [];
  for (const tank of next.tanks) {
    const old = before.get(tank.id);
    if (!old) continue;
    const mine = tank.id === myId;
    const at = { x: tank.x, y: tank.y };
    if (tank.damage > old.damage) {
      hitPlaces.push(at);
      events.push({ kind: isDestroyed(tank) && !isDestroyed(old) ? "destroyed" : "hit", at, mine });
    } else if (isDestroyed(old) && !isDestroyed(tank)) {
      events.push({ kind: "respawn", at, mine });
    }
    if (mine && tank.kills > old.kills) events.push({ kind: "kill" });
  }

  // explosions that weren't a tank being hit: missiles reaching the edge
  const oldExplosions = new Set(prev.explosions.map((e) => e.id));
  for (const e of next.explosions) {
    if (oldExplosions.has(e.id)) continue;
    if (hitPlaces.some((p) => Math.hypot(p.x - e.x, p.y - e.y) < HIT_RADIUS)) continue;
    events.push({ kind: "impact", at: { x: e.x, y: e.y } });
  }

  if (!prev.round.over && next.round.over) events.push({ kind: "roundOver" });
  if (prev.round.over && !next.round.over) events.push({ kind: "roundStart" });
  return events;
}

export function playSoundEvents(sfx: Sfx, events: readonly SoundEvent[]): void {
  for (const e of events) {
    switch (e.kind) {
      case "fire":
        sfx.fire(e.at);
        break;
      case "impact":
        sfx.impact(e.at);
        break;
      case "hit":
        sfx.hit(e.at, e.mine);
        break;
      case "destroyed":
        sfx.destroyed(e.at, e.mine);
        break;
      case "kill":
        sfx.kill();
        break;
      case "respawn":
        sfx.respawn(e.at, e.mine);
        break;
      case "roundOver":
        sfx.roundOver();
        break;
      case "roundStart":
        sfx.roundStart();
        break;
    }
  }
}

/**
 * Plays our own shot as soon as fire is pressed, on the same cooldown as the
 * server, so the bang isn't late by a round trip.
 */
export class LocalGun {
  private lastShot = -Infinity;

  /** Call every fixed step with whether fire is held and the tank can shoot. Returns true when it fires. */
  step(now: number, firing: boolean, cooldownMs: number): boolean {
    if (!firing || now - this.lastShot < cooldownMs) return false;
    this.lastShot = now;
    return true;
  }

  reset(): void {
    this.lastShot = -Infinity;
  }
}
