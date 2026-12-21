// The authoritative game. Clients only send which keys they hold; the server
// moves every tank, fires every missile and decides every hit.

import {
  INTERMISSION_MS,
  MAX_NAME_LENGTH,
  RESPAWN_DELAY_MS,
  ROUND_MINUTES,
  TANK_COLORS,
  TICK_MS,
  TICKS_PER_SNAPSHOT,
} from "../shared/constants.ts";
import type { JoinRequest, JoinResult, Snapshot } from "../shared/protocol.ts";
import { applyInput, createWorld, isDestroyed, respawnTank, spawnPoint, stepWorld, type Input, type World } from "../shared/sim.ts";

/** A client may bank this many unused steps (e.g. after a network hiccup). */
const MAX_INPUT_BURST = 20;
/** Inputs waiting beyond this are dropped (a client running fast). */
const MAX_QUEUED_INPUTS = 60;

interface Player {
  queue: Input[];
  /** How many inputs the player may still apply; grows by one per tick. */
  budget: number;
  lastSeq: number;
  kills: number;
  deaths: number;
  /** Sim time the tank was destroyed, while it's a wreck. */
  destroyedAt: number | null;
}

export interface GameOptions {
  /** Round length; 0 plays one endless round. */
  roundMinutes?: number;
}

export function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const cleaned = name.replace(/[^A-Za-z ]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned.toUpperCase() : null;
}

export class Game {
  readonly world: World = createWorld();
  private readonly players = new Map<string, Player>();
  private ticks = 0;
  private readonly roundMs: number;
  /** Sim time the current round ends, or null when rounds are off. */
  private roundEndsAt: number | null;
  /** Sim time the next round starts, while between rounds. */
  private nextRoundAt: number | null = null;

  constructor(options: GameOptions = {}) {
    const minutes = options.roundMinutes ?? ROUND_MINUTES;
    this.roundMs = Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
    this.roundEndsAt = this.roundMs ? this.world.time + this.roundMs : null;
  }

  get roundOver(): boolean {
    return this.nextRoundAt !== null;
  }

  join(id: string, request: JoinRequest): JoinResult {
    const name = cleanName(request?.name);
    if (!name) return { ok: false, error: "Names use letters and spaces only." };
    if (!TANK_COLORS.includes(request.color)) return { ok: false, error: "Unknown tank colour." };

    const spot = spawnPoint(this.world);
    this.world.tanks.set(id, { id, name, color: request.color, ...spot, damage: 0, hits: 0 });
    this.players.set(id, { queue: [], budget: 0, lastSeq: 0, kills: 0, deaths: 0, destroyedAt: null });
    return { ok: true, id };
  }

  leave(id: string): void {
    this.world.tanks.delete(id);
    this.world.lastFired.delete(id);
    this.players.delete(id);
  }

  /** Bring a destroyed tank back, if it has waited long enough and a round is on. */
  respawn(id: string): boolean {
    const player = this.players.get(id);
    const tank = this.world.tanks.get(id);
    if (!player || !tank || !isDestroyed(tank) || this.roundOver) return false;
    if (player.destroyedAt === null || this.world.time < player.destroyedAt + RESPAWN_DELAY_MS) return false;
    respawnTank(this.world, tank);
    player.destroyedAt = null;
    return true;
  }

  receiveInputs(id: string, inputs: unknown): void {
    const player = this.players.get(id);
    if (!player || !Array.isArray(inputs)) return;
    for (const input of inputs as Input[]) {
      if (!Number.isInteger(input?.seq) || !Number.isInteger(input?.keys)) continue;
      // ignore replays and anything out of order
      const newest = player.queue.at(-1)?.seq ?? player.lastSeq;
      if (input.seq <= newest) continue;
      const aim = typeof input.aim === "number" && Number.isFinite(input.aim) ? input.aim : undefined;
      player.queue.push(aim === undefined ? { seq: input.seq, keys: input.keys } : { seq: input.seq, keys: input.keys, aim });
    }
    if (player.queue.length > MAX_QUEUED_INPUTS) player.queue.splice(0, player.queue.length - MAX_QUEUED_INPUTS);
  }

  /** One fixed step. Returns a snapshot every TICKS_PER_SNAPSHOT steps. */
  tick(): Snapshot | null {
    for (const [id, player] of this.players) {
      // each player gets one step of movement per tick on average, so a
      // modified client can't move faster by sending more inputs
      player.budget = Math.min(player.budget + 1, MAX_INPUT_BURST);
      while (player.budget >= 1 && player.queue.length > 0) {
        const input = player.queue.shift()!;
        // between rounds, inputs are still acknowledged but nothing moves
        if (!this.roundOver) applyInput(this.world, id, input.keys, input.aim);
        player.lastSeq = input.seq;
        player.budget -= 1;
      }
    }

    for (const kill of stepWorld(this.world)) {
      const killer = this.players.get(kill.killer);
      const victim = this.players.get(kill.victim);
      if (killer) killer.kills++;
      if (victim) {
        victim.deaths++;
        victim.destroyedAt = this.world.time;
      }
    }
    this.updateRound();
    this.ticks++;
    return this.ticks % TICKS_PER_SNAPSHOT === 0 ? this.snapshot() : null;
  }

  private updateRound(): void {
    const t = this.world.time;
    if (this.roundEndsAt !== null && !this.roundOver && t >= this.roundEndsAt) {
      this.nextRoundAt = t + INTERMISSION_MS;
      this.world.missiles = [];
    } else if (this.nextRoundAt !== null && t >= this.nextRoundAt) {
      this.startRound();
    }
  }

  /** Clear the scores and put every tank back on the field, repaired. */
  startRound(): void {
    this.nextRoundAt = null;
    this.roundEndsAt = this.roundMs ? this.world.time + this.roundMs : null;
    this.world.missiles = [];
    // spread out from scratch: lift everyone off the field, then place them one by one
    const tanks = [...this.world.tanks.values()];
    for (const tank of tanks) tank.damage = 1;
    for (const tank of tanks) respawnTank(this.world, tank);
    for (const player of this.players.values()) {
      player.kills = 0;
      player.deaths = 0;
      player.destroyedAt = null;
    }
  }

  snapshot(): Snapshot {
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      t: this.world.time,
      tanks: [...this.world.tanks.values()].map((tank) => ({
        ...tank,
        x: round(tank.x),
        y: round(tank.y),
        ...this.scoreOf(tank.id),
      })),
      missiles: this.world.missiles,
      explosions: this.world.explosions,
      round: { endsAt: this.roundEndsAt, over: this.roundOver, nextAt: this.nextRoundAt },
    };
  }

  private scoreOf(id: string): { ack: number; kills: number; deaths: number; respawnAt: number | null } {
    const player = this.players.get(id);
    if (!player) return { ack: 0, kills: 0, deaths: 0, respawnAt: null };
    return {
      ack: player.lastSeq,
      kills: player.kills,
      deaths: player.deaths,
      respawnAt: player.destroyedAt === null ? null : player.destroyedAt + RESPAWN_DELAY_MS,
    };
  }
}

/**
 * Run `step` every TICK_MS of real time. setInterval drifts and bunches up;
 * this keeps an accumulator so the average rate is exact, and skips ahead
 * rather than spiralling if the process was paused.
 */
export function runFixedLoop(step: () => void, now: () => number = () => performance.now()): () => void {
  let last = now();
  let pending = 0;
  let timer: NodeJS.Timeout | undefined;

  const loop = () => {
    const current = now();
    pending += current - last;
    last = current;
    if (pending > TICK_MS * 10) pending = TICK_MS; // e.g. the laptop slept
    while (pending >= TICK_MS) {
      step();
      pending -= TICK_MS;
    }
    timer = setTimeout(loop, Math.max(0, TICK_MS - pending));
  };
  timer = setTimeout(loop, TICK_MS);
  return () => clearTimeout(timer);
}
