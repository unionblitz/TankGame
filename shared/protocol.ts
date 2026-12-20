// Messages between the client and the server, typed for Socket.IO.

import type { TankColor } from "./constants.ts";
import type { ExplosionState, Input, MissileState, TankState } from "./sim.ts";

export interface TankSnapshot extends TankState {
  /** Last input seq of this tank's player that the server has applied. */
  ack: number;
  kills: number;
  deaths: number;
  /** Server sim time this tank may respawn from, while it's destroyed. */
  respawnAt: number | null;
}

export interface RoundState {
  /** Server sim time the round ends, or null when rounds are off. */
  endsAt: number | null;
  /** Between rounds: final scores are up and tanks can't move. */
  over: boolean;
  /** While over, the server sim time the next round starts. */
  nextAt: number | null;
}

export interface Snapshot {
  /** Server sim time (ms) of this snapshot. */
  t: number;
  tanks: TankSnapshot[];
  missiles: MissileState[];
  explosions: ExplosionState[];
  round: RoundState;
}

export interface JoinRequest {
  name: string;
  color: TankColor;
}

export type JoinResult = { ok: true; id: string } | { ok: false; error: string };

export interface ServerToClientEvents {
  snapshot: (snapshot: Snapshot) => void;
}

export interface ClientToServerEvents {
  join: (request: JoinRequest, reply: (result: JoinResult) => void) => void;
  /** Inputs since the last batch, oldest first. */
  input: (inputs: Input[]) => void;
  /** Bring our destroyed tank back, once its respawn delay is up. */
  respawn: () => void;
  /** Round-trip measurement for the on-screen ping. */
  ping: (reply: () => void) => void;
}
