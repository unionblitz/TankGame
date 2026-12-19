// Messages between the client and the server, typed for Socket.IO.

import type { TankColor } from "./constants.ts";
import type { ExplosionState, Input, MissileState, TankState } from "./sim.ts";

export interface TankSnapshot extends TankState {
  /** Last input seq of this tank's player that the server has applied. */
  ack: number;
}

export interface Snapshot {
  /** Server sim time (ms) of this snapshot. */
  t: number;
  tanks: TankSnapshot[];
  missiles: MissileState[];
  explosions: ExplosionState[];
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
  /** Round-trip measurement for the on-screen ping. */
  ping: (reply: () => void) => void;
}
