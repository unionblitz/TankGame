// The authoritative game. Clients only send which keys they hold; the server
// moves every tank, fires every missile and decides every hit.

import { MAX_NAME_LENGTH, TANK_COLORS, TICK_MS, TICKS_PER_SNAPSHOT } from "../shared/constants.ts";
import type { JoinRequest, JoinResult, Snapshot } from "../shared/protocol.ts";
import { applyInput, createWorld, spawnPoint, stepWorld, type Input, type World } from "../shared/sim.ts";

/** A client may bank this many unused steps (e.g. after a network hiccup). */
const MAX_INPUT_BURST = 20;
/** Inputs waiting beyond this are dropped (a client running fast). */
const MAX_QUEUED_INPUTS = 60;

interface Player {
  queue: Input[];
  /** How many inputs the player may still apply; grows by one per tick. */
  budget: number;
  lastSeq: number;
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

  join(id: string, request: JoinRequest): JoinResult {
    const name = cleanName(request?.name);
    if (!name) return { ok: false, error: "Names use letters and spaces only." };
    if (!TANK_COLORS.includes(request.color)) return { ok: false, error: "Unknown tank colour." };

    const spot = spawnPoint(this.world);
    this.world.tanks.set(id, { id, name, color: request.color, ...spot, damage: 0, hits: 0 });
    this.players.set(id, { queue: [], budget: 0, lastSeq: 0 });
    return { ok: true, id };
  }

  leave(id: string): void {
    this.world.tanks.delete(id);
    this.world.lastFired.delete(id);
    this.players.delete(id);
  }

  receiveInputs(id: string, inputs: unknown): void {
    const player = this.players.get(id);
    if (!player || !Array.isArray(inputs)) return;
    for (const input of inputs as Input[]) {
      if (!Number.isInteger(input?.seq) || !Number.isInteger(input?.keys)) continue;
      // ignore replays and anything out of order
      const newest = player.queue.at(-1)?.seq ?? player.lastSeq;
      if (input.seq <= newest) continue;
      player.queue.push({ seq: input.seq, keys: input.keys });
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
        applyInput(this.world, id, input.keys);
        player.lastSeq = input.seq;
        player.budget -= 1;
      }
    }

    stepWorld(this.world);
    this.ticks++;
    return this.ticks % TICKS_PER_SNAPSHOT === 0 ? this.snapshot() : null;
  }

  snapshot(): Snapshot {
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      t: this.world.time,
      tanks: [...this.world.tanks.values()].map((tank) => ({
        ...tank,
        x: round(tank.x),
        y: round(tank.y),
        ack: this.players.get(tank.id)?.lastSeq ?? 0,
      })),
      missiles: this.world.missiles,
      explosions: this.world.explosions,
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
