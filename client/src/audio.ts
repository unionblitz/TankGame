// Sound effects, made on the fly with the Web Audio API: no sound files to
// download or license. Both the 2D and 3D pages use this.
//
// Browsers (iPhone Safari above all) keep audio silent until the player
// touches, clicks or presses a key, so the AudioContext is created and
// resumed from the first such gesture. Until then every sound is skipped.

const MUTE_KEY = "tank.muted";
const MASTER_VOLUME = 0.7;
/** World pixels at which a sound has faded to about half volume. */
const HALF_VOLUME_DISTANCE = 450;

/** Where a sound comes from, in world coordinates (the 2D field's pixels). */
export interface Place {
  x: number;
  y: number;
}

/**
 * Who is listening: our tank. With `facing` (a world rotation like
 * TankState.rot, the 3D camera's direction) sounds pan by where they are
 * relative to the view; without it (2D, looking down) they pan by x.
 */
export interface Listener extends Place {
  facing?: number;
}

/** Volume (0..1) and stereo pan (-1 left .. 1 right) for a sound at `at`. */
export function spatial(at: Place | undefined, listener: Listener | null): { gain: number; pan: number } {
  if (!at || !listener) return { gain: 1, pan: 0 };
  const dx = at.x - listener.x;
  const dy = at.y - listener.y;
  const dist = Math.hypot(dx, dy);
  const gain = 1 / (1 + (dist / HALF_VOLUME_DISTANCE) ** 2);
  let pan: number;
  if (listener.facing === undefined) {
    pan = dx / 600;
  } else {
    // the camera's right-hand side, for a camera looking along (-sin f, cos f)
    const rx = -Math.cos(listener.facing);
    const ry = -Math.sin(listener.facing);
    pan = dist < 1 ? 0 : ((dx * rx + dy * ry) / dist) * 0.8;
  }
  return { gain, pan: Math.max(-1, Math.min(1, pan)) };
}

type AudioContextClass = typeof AudioContext;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private engine: { osc: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private engineLevel = 0;
  private muted: boolean;
  private listener: Listener | null = null;
  private readonly buttons: HTMLButtonElement[] = [];

  constructor() {
    this.muted = localStorage.getItem(MUTE_KEY) === "1";
    const unlock = (): void => this.unlock();
    // any of these counts as a gesture that may start audio; keep listening,
    // since iOS can suspend audio again (a phone call, the app in the background)
    for (const type of ["pointerdown", "touchend", "keydown", "click"] as const) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else void this.ctx.resume();
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.code === "KeyM" && !ev.repeat && !(ev.target instanceof HTMLInputElement)) this.toggleMute();
    });
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Whether sounds can actually be heard yet. */
  get running(): boolean {
    return this.ctx?.state === "running";
  }

  setListener(listener: Listener | null): void {
    this.listener = listener;
  }

  toggleMute(): void {
    this.setMuted(!this.muted);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : MASTER_VOLUME, this.ctx.currentTime, 0.02);
    for (const button of this.buttons) this.updateButton(button);
  }

  /** A speaker button that mutes and unmutes, added to `parent`. */
  addMuteButton(parent: HTMLElement): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mute-button";
    button.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.toggleMute();
      button.blur(); // so Space fires instead of pressing the button again
    });
    // don't let a tap here also count as a tap on the game underneath
    button.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    this.buttons.push(button);
    this.updateButton(button);
    parent.append(button);
    return button;
  }

  private updateButton(button: HTMLButtonElement): void {
    button.textContent = this.muted ? "🔇" : "🔊";
    button.ariaLabel = this.muted ? "Sound off (M)" : "Sound on (M)";
    button.title = button.ariaLabel;
    button.ariaPressed = String(this.muted);
  }

  /** Called on every gesture: make the AudioContext, or wake it up again. */
  private unlock(): void {
    if (!this.ctx) {
      const Ctor: AudioContextClass | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : MASTER_VOLUME;
      // a gentle limiter so a pile of explosions doesn't clip
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.ratio.value = 8;
      this.master.connect(limiter).connect(ctx.destination);
      this.noise = makeNoise(ctx);
      // older iOS only unlocks once something has played inside the gesture
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      blip.connect(ctx.destination);
      blip.start();
    }
    if (this.ctx.state !== "running" && !document.hidden) void this.ctx.resume();
  }

  //#region building blocks

  /** A gain node, panned for `at`, that a sound plays into. Null if audio isn't ready or it's too quiet. */
  private output(at: Place | undefined, volume: number): { ctx: AudioContext; out: GainNode; t: number } | null {
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== "running" || this.muted) return null;
    const { gain, pan } = spatial(at, this.listener);
    if (gain * volume < 0.01) return null;
    const out = ctx.createGain();
    out.gain.value = gain * volume;
    if (pan !== 0 && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      out.connect(panner).connect(this.master);
    } else {
      out.connect(this.master);
    }
    return { ctx, out, t: ctx.currentTime };
  }

  /** A burst of filtered noise with a fast attack and exponential decay. */
  private noiseBurst(
    ctx: AudioContext,
    out: AudioNode,
    t: number,
    o: { type: BiquadFilterType; from: number; to: number; q?: number; level: number; decay: number; attack?: number },
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type;
    filter.Q.value = o.q ?? 0.8;
    filter.frequency.setValueAtTime(o.from, t);
    filter.frequency.exponentialRampToValueAtTime(o.to, t + o.decay);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(o.level, t + (o.attack ?? 0.005));
    env.gain.exponentialRampToValueAtTime(0.0001, t + o.decay);
    src.connect(filter).connect(env).connect(out);
    src.start(t, Math.random() * 1.5);
    src.stop(t + o.decay + 0.05);
  }

  /** A pitched tone sliding from one frequency to another. */
  private tone(
    ctx: AudioContext,
    out: AudioNode,
    t: number,
    o: { type: OscillatorType; from: number; to: number; level: number; decay: number; attack?: number },
  ): void {
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.from, t);
    osc.frequency.exponentialRampToValueAtTime(o.to, t + o.decay);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(o.level, t + (o.attack ?? 0.005));
    env.gain.exponentialRampToValueAtTime(0.0001, t + o.decay);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + o.decay + 0.05);
  }

  //#endregion

  //#region sounds

  /** The tank gun: a sharp crack and a low thump. Ours is louder than other players'. */
  fire(at?: Place, mine = false): void {
    const o = this.output(at, mine ? 0.75 : 0.55);
    if (!o) return;
    const { ctx, out, t } = o;
    this.noiseBurst(ctx, out, t, { type: "bandpass", from: 2400, to: 500, q: 1.2, level: 0.9, decay: 0.18 });
    this.tone(ctx, out, t, { type: "triangle", from: 160, to: 45, level: 0.9, decay: 0.22 });
    this.noiseBurst(ctx, out, t + 0.01, { type: "lowpass", from: 900, to: 120, level: 0.5, decay: 0.35 });
  }

  /** A missile hitting the edge of the field. */
  impact(at?: Place): void {
    const o = this.output(at, 0.4);
    if (!o) return;
    const { ctx, out, t } = o;
    this.noiseBurst(ctx, out, t, { type: "lowpass", from: 1800, to: 150, level: 0.9, decay: 0.3 });
    this.tone(ctx, out, t, { type: "sine", from: 110, to: 40, level: 0.6, decay: 0.25 });
  }

  /** A missile striking a tank: a metallic clang on top of the blast. */
  hit(at?: Place, mine = false): void {
    const o = this.output(at, mine ? 0.85 : 0.55);
    if (!o) return;
    const { ctx, out, t } = o;
    this.noiseBurst(ctx, out, t, { type: "lowpass", from: 2600, to: 180, level: 0.9, decay: 0.4 });
    for (const [f, level] of [
      [520, 0.25],
      [1370, 0.15],
      [2210, 0.08],
    ] as const) {
      this.tone(ctx, out, t, { type: "square", from: f, to: f * 0.92, level, decay: 0.35 });
    }
    if (mine) this.tone(ctx, out, t, { type: "sine", from: 90, to: 35, level: 0.9, decay: 0.4 });
  }

  /** A tank blowing up: a long, rumbling boom. */
  destroyed(at?: Place, mine = false): void {
    const o = this.output(at, mine ? 1 : 0.8);
    if (!o) return;
    const { ctx, out, t } = o;
    this.noiseBurst(ctx, out, t, { type: "lowpass", from: 3000, to: 60, level: 1, decay: 1.6, attack: 0.01 });
    this.noiseBurst(ctx, out, t + 0.08, { type: "bandpass", from: 700, to: 90, q: 0.6, level: 0.7, decay: 1.1 });
    this.tone(ctx, out, t, { type: "sine", from: 70, to: 25, level: 1, decay: 1.2, attack: 0.01 });
    // a couple of secondary pops as the ammo goes up
    this.noiseBurst(ctx, out, t + 0.35, { type: "lowpass", from: 1500, to: 100, level: 0.5, decay: 0.4 });
    this.noiseBurst(ctx, out, t + 0.6, { type: "lowpass", from: 1200, to: 100, level: 0.35, decay: 0.35 });
  }

  /** We destroyed someone. */
  kill(): void {
    const o = this.output(undefined, 0.35);
    if (!o) return;
    const { ctx, out, t } = o;
    this.tone(ctx, out, t, { type: "square", from: 660, to: 660, level: 0.3, decay: 0.12 });
    this.tone(ctx, out, t + 0.1, { type: "square", from: 990, to: 990, level: 0.3, decay: 0.25 });
  }

  /** A tank coming back onto the field: a rising whoosh, with a chime when it's ours. */
  respawn(at?: Place, mine = false): void {
    const o = this.output(at, mine ? 0.5 : 0.3);
    if (!o) return;
    const { ctx, out, t } = o;
    this.noiseBurst(ctx, out, t, { type: "bandpass", from: 300, to: 3000, q: 2, level: 0.5, decay: 0.5, attack: 0.25 });
    if (!mine) return;
    [523, 659, 784, 1047].forEach((f, i) => {
      this.tone(ctx, out, t + i * 0.07, { type: "triangle", from: f, to: f, level: 0.4, decay: 0.3 });
    });
  }

  /** The round is over: a short falling fanfare. */
  roundOver(): void {
    const o = this.output(undefined, 0.4);
    if (!o) return;
    const { ctx, out, t } = o;
    [784, 659, 523, 392].forEach((f, i) => {
      this.tone(ctx, out, t + i * 0.16, { type: "square", from: f, to: f, level: 0.3, decay: i === 3 ? 0.8 : 0.18 });
    });
  }

  /** A new round: two horn blasts. */
  roundStart(): void {
    const o = this.output(undefined, 0.4);
    if (!o) return;
    const { ctx, out, t } = o;
    this.tone(ctx, out, t, { type: "sawtooth", from: 392, to: 392, level: 0.25, decay: 0.25, attack: 0.02 });
    this.tone(ctx, out, t + 0.3, { type: "sawtooth", from: 523, to: 523, level: 0.3, decay: 0.6, attack: 0.02 });
  }

  /**
   * Our engine, called every frame. `throttle` is 0 (idling or no tank) to 1
   * (driving), more with boost; `alive` false silences it.
   */
  engineUpdate(throttle: number, alive: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== "running") return;
    if (!this.engine) this.engine = this.makeEngine(ctx, this.master);
    const target = alive ? Math.min(throttle, 1.6) : -1;
    // ease towards the target so the note glides rather than jumps
    this.engineLevel += (target - this.engineLevel) * 0.08;
    const level = Math.max(this.engineLevel, 0);
    const { osc, sub, filter, gain } = this.engine;
    const t = ctx.currentTime;
    osc.frequency.setTargetAtTime(38 + level * 30, t, 0.05);
    sub.frequency.setTargetAtTime(19 + level * 15, t, 0.05);
    filter.frequency.setTargetAtTime(220 + level * 500, t, 0.05);
    gain.gain.setTargetAtTime(alive ? 0.09 + level * 0.08 : 0, t, 0.08);
  }

  private makeEngine(ctx: AudioContext, master: AudioNode): NonNullable<Sfx["engine"]> {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = 38;
    const sub = ctx.createOscillator();
    sub.type = "square";
    sub.frequency.value = 19;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 220;
    filter.Q.value = 3;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    // a quick wobble in volume, like pistons
    const tremolo = ctx.createGain();
    tremolo.gain.value = 1;
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 9;
    const wobbleDepth = ctx.createGain();
    wobbleDepth.gain.value = 0.3;
    wobble.connect(wobbleDepth).connect(tremolo.gain);
    const subLevel = ctx.createGain();
    subLevel.gain.value = 0.6;
    osc.connect(filter);
    sub.connect(subLevel).connect(filter);
    filter.connect(tremolo).connect(gain).connect(master);
    osc.start();
    sub.start();
    wobble.start();
    return { osc, sub, filter, gain };
  }

  //#endregion
}

function makeNoise(ctx: AudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}
