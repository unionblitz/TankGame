import { io, type Socket } from "socket.io-client";
import { SNAPSHOT_HZ } from "../../shared/constants.ts";
import type { ClientToServerEvents, JoinRequest, JoinResult, ServerToClientEvents, Snapshot } from "../../shared/protocol.ts";
import type { Input } from "../../shared/sim.ts";

/**
 * Optional fake network delay for testing, from the page URL:
 * ?lag=150 adds 150ms round trip, ?jitter=40 adds up to 40ms of random
 * variation each way. Messages still arrive in order, like on a real socket.
 */
class LagSimulator {
  private readonly oneWay: number;
  private readonly jitter: number;
  private lastOut = 0;
  private lastIn = 0;

  constructor(params: URLSearchParams) {
    this.oneWay = Math.max(0, Number(params.get("lag")) || 0) / 2;
    this.jitter = Math.max(0, Number(params.get("jitter")) || 0);
  }

  get active(): boolean {
    return this.oneWay > 0 || this.jitter > 0;
  }

  private delay(direction: "out" | "in", fn: () => void): void {
    if (!this.active) return fn();
    const now = performance.now();
    const due = Math.max(now + this.oneWay + Math.random() * this.jitter, direction === "out" ? this.lastOut : this.lastIn);
    if (direction === "out") this.lastOut = due;
    else this.lastIn = due;
    setTimeout(fn, due - now);
  }

  out(fn: () => void): void {
    this.delay("out", fn);
  }

  in(fn: () => void): void {
    this.delay("in", fn);
  }
}

/**
 * Estimates the server's sim clock from snapshot timestamps, and how far in
 * the past to draw other players so there are always two snapshots to blend
 * between. On a steady connection that's about two snapshots (100ms); it
 * grows on a jittery one so motion stays smooth instead of stalling.
 */
export class ServerClock {
  /** local time minus server time, including the trip from server to us */
  private offset: number | null = null;
  private jitter = 0;
  delay = 2 * (1000 / SNAPSHOT_HZ);

  sample(serverTime: number, localTime: number): void {
    const sample = localTime - serverTime;
    if (this.offset === null) {
      this.offset = sample;
      return;
    }
    const diff = sample - this.offset;
    // follow faster packets quickly and slower ones gently, so one late
    // packet doesn't shift the timeline
    this.offset += diff * (diff < 0 ? 0.25 : 0.02);
    this.jitter += (Math.abs(diff) - this.jitter) * 0.1;
  }

  get ready(): boolean {
    return this.offset !== null;
  }

  /** Latest server time we can know about right now. */
  serverNow(localTime: number): number {
    return localTime - (this.offset ?? 0);
  }

  /** Server time to draw other players at. Call once per frame. */
  renderTime(localTime: number, frameMs: number): number {
    const target = Math.min(400, Math.max(60, 1.5 * (1000 / SNAPSHOT_HZ) + 2.5 * this.jitter));
    // ease towards the target so the change in speed isn't visible
    const maxChange = frameMs * 0.05;
    this.delay += Math.max(-maxChange, Math.min(maxChange, target - this.delay));
    return this.serverNow(localTime) - this.delay;
  }
}

export class Connection {
  private readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  private readonly lag: LagSimulator;
  readonly clock = new ServerClock();
  pingMs: number | null = null;
  onSnapshot: ((snapshot: Snapshot) => void) | null = null;
  onReconnect: (() => void) | null = null;

  constructor(params: URLSearchParams) {
    this.lag = new LagSimulator(params);
    this.socket = io();

    let connectedBefore = false;
    this.socket.on("connect", () => {
      if (connectedBefore) this.onReconnect?.();
      connectedBefore = true;
    });

    this.socket.on("snapshot", (snapshot) =>
      this.lag.in(() => {
        this.clock.sample(snapshot.t, performance.now());
        this.onSnapshot?.(snapshot);
      }),
    );

    setInterval(() => this.measurePing(), 2000);
  }

  get simulatedLag(): boolean {
    return this.lag.active;
  }

  join(request: JoinRequest): Promise<JoinResult> {
    return new Promise((resolve) => {
      this.lag.out(() => this.socket.emit("join", request, (result) => this.lag.in(() => resolve(result))));
    });
  }

  sendInputs(inputs: Input[]): void {
    this.lag.out(() => this.socket.emit("input", inputs));
  }

  respawn(): void {
    this.lag.out(() => this.socket.emit("respawn"));
  }

  private measurePing(): void {
    if (!this.socket.connected) return;
    const start = performance.now();
    this.lag.out(() => this.socket.emit("ping", () => this.lag.in(() => (this.pingMs = performance.now() - start))));
  }
}
