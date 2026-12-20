import { Keys } from "../../shared/sim.ts";

/** Key codes and the Keys bits they hold down. */
export type Bindings = Record<string, number>;

export const DEFAULT_BINDINGS: Bindings = {
  KeyW: Keys.Up,
  ArrowUp: Keys.Up,
  KeyS: Keys.Down,
  ArrowDown: Keys.Down,
  KeyA: Keys.Left,
  ArrowLeft: Keys.Left,
  KeyD: Keys.Right,
  ArrowRight: Keys.Right,
  ShiftLeft: Keys.Boost,
  ShiftRight: Keys.Boost,
  Space: Keys.Fire,
};

/** Tracks held game keys and hands key presses to whichever screen is showing. */
export class Keyboard {
  private held = new Set<string>();
  onPress: ((ev: KeyboardEvent) => void) | null = null;

  private readonly bindings: Bindings;

  constructor(target: Window = window, bindings: Bindings = DEFAULT_BINDINGS) {
    this.bindings = bindings;
    target.addEventListener("keydown", (ev) => {
      // let text fields have their keys (Space, Backspace) as usual
      const typing = ev.target instanceof HTMLInputElement;
      // Tab shows the scoreboard rather than moving focus
      if (!typing && (ev.code in this.bindings || ev.code === "Backspace" || ev.code === "Tab")) ev.preventDefault();
      this.held.add(ev.code);
      this.onPress?.(ev);
    });
    target.addEventListener("keyup", (ev) => this.held.delete(ev.code));
    // don't leave a tank driving off on its own when the window loses focus
    target.addEventListener("blur", () => this.held.clear());
  }

  isHeld(code: string): boolean {
    return this.held.has(code);
  }

  /** The held game keys, as a Keys bitmask. */
  bits(): number {
    let bits = 0;
    for (const code of this.held) bits |= this.bindings[code] ?? 0;
    return bits;
  }
}
