// Our own tank moves the moment a key is pressed, using the same stepTank as
// the server. Each step's input is numbered; when a snapshot says which
// input the server got to, we start from the server's position and replay
// the inputs it hasn't seen yet. Small disagreements are blended away over a
// few frames instead of snapping.

import type { TankSnapshot } from "../../shared/protocol.ts";
import { stepTank, type Input, type TankState } from "../../shared/sim.ts";

/** Corrections bigger than this (px) snap instead of blending. */
const SNAP_DISTANCE = 80;
/** Time for a correction to mostly fade out. */
const SMOOTHING_MS = 120;

export class Predictor {
  tank: TankState | null = null;
  /** Inputs the server hasn't applied yet, oldest first. */
  private pending: Input[] = [];
  private seq = 0;
  private lastKeys = 0;
  private lastAim: number | undefined = undefined;
  /** Drawn position = predicted position + this; decays to zero. */
  private error = { x: 0, y: 0 };

  reset(): void {
    this.tank = null;
    this.pending = [];
    this.lastKeys = 0;
    this.lastAim = undefined;
    this.error = { x: 0, y: 0 };
  }

  /**
   * Run one fixed step with the held keys, and the turret aim for tank-style
   * driving (see Input). Returns the input to send, if any.
   */
  step(keys: number, others: readonly TankState[], aim?: number): Input | null {
    if (!this.tank) return null;
    // nothing held now or last step, and the turret hasn't moved: nothing to tell the server
    if (keys === 0 && this.lastKeys === 0 && aim === this.lastAim) return null;
    this.lastKeys = keys;
    this.lastAim = aim;

    const input: Input = aim === undefined ? { seq: ++this.seq, keys } : { seq: ++this.seq, keys, aim };
    this.pending.push(input);
    stepTank(this.tank, keys, others, aim);
    return input;
  }

  /** Line up with the server's view of our tank. */
  reconcile(server: TankSnapshot, others: readonly TankState[]): void {
    const before = this.tank ? { x: this.tank.x, y: this.tank.y } : null;

    this.pending = this.pending.filter((input) => input.seq > server.ack);
    const tank: TankState = { ...server };
    for (const input of this.pending) stepTank(tank, input.keys, others, input.aim);
    this.tank = tank;

    if (before) {
      const dx = before.x - tank.x + this.error.x;
      const dy = before.y - tank.y + this.error.y;
      this.error = Math.hypot(dx, dy) > SNAP_DISTANCE ? { x: 0, y: 0 } : { x: dx, y: dy };
    }
  }

  /** Fade out any correction; call once per frame. */
  smooth(frameMs: number): void {
    const keep = Math.exp(-frameMs / (SMOOTHING_MS / 3));
    this.error.x *= keep;
    this.error.y *= keep;
    if (Math.abs(this.error.x) < 0.01) this.error.x = 0;
    if (Math.abs(this.error.y) < 0.01) this.error.y = 0;
  }

  /** Where to draw our tank this frame. */
  drawn(): TankState | null {
    return this.tank && { ...this.tank, x: this.tank.x + this.error.x, y: this.tank.y + this.error.y };
  }

  get unconfirmed(): number {
    return this.pending.length;
  }
}
