// On-screen controls for phones and tablets: a thumbstick to drive, and
// FIRE and BOOST buttons. They produce the same Keys bits as the keyboard.

import { Keys } from "../../shared/sim.ts";

/** How far (px) the stick must move from centre before the tank drives. */
const DEAD_ZONE = 18;

/**
 * The keys for a stick pushed by (dx, dy), screen coordinates with y down.
 * Snaps to the 8 directions the tank can drive in.
 */
export function stickKeys(dx: number, dy: number): number {
  if (Math.hypot(dx, dy) < DEAD_ZONE) return 0;
  const sector = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
  return [
    Keys.Right,
    Keys.Right | Keys.Down,
    Keys.Down,
    Keys.Down | Keys.Left,
    Keys.Left,
    Keys.Left | Keys.Up,
    Keys.Up,
    Keys.Up | Keys.Right,
  ][sector]!;
}

/** True on a phone or tablet, or once the screen has been touched. */
export function isTouchDevice(): boolean {
  return touched || matchMedia("(any-pointer: coarse)").matches;
}
let touched = false;
if (typeof window !== "undefined") {
  window.addEventListener("touchstart", () => (touched = true), { passive: true, capture: true });
  // the page is a fixed-size game, so it should never zoom: no pinch (iOS
  // gesture events) and no double-tap zoom outside the controls either
  document.addEventListener("gesturestart", (ev) => ev.preventDefault());
  document.addEventListener("dblclick", (ev) => ev.preventDefault());
  let lastTouchEnd = 0;
  document.addEventListener(
    "touchend",
    (ev) => {
      const now = ev.timeStamp;
      const typing = ev.target instanceof HTMLInputElement;
      if (!typing && now - lastTouchEnd < 350) ev.preventDefault();
      lastTouchEnd = now;
    },
    { passive: false },
  );
}

export class TouchControls {
  private stick = 0;
  private buttons = 0;
  /** Buttons pressed since the last bits(), so a tap shorter than a step still counts. */
  private tapped = 0;
  /** The SCORES button toggles the scoreboard. */
  scoresOpen = false;
  private readonly root: HTMLElement;
  private readonly scoresButton: HTMLElement;

  constructor(parent: HTMLElement = document.body) {
    this.root = document.createElement("div");
    this.root.className = "touch-controls";
    this.root.hidden = true;
    this.root.addEventListener("contextmenu", (ev) => ev.preventDefault());
    // Quick repeated taps on FIRE would otherwise count as a double-tap and zoom
    // the page (iOS Safari ignores touch-action for this). Cancelling the touch
    // events stops that; the pointer events the controls use still arrive.
    for (const type of ["touchstart", "touchmove", "touchend"] as const) {
      this.root.addEventListener(type, (ev) => ev.preventDefault(), { passive: false });
    }
    this.scoresButton = this.makeScoresButton();
    this.root.append(
      this.makeStick(),
      this.makeButton("BOOST", Keys.Boost, "boost"),
      this.makeButton("FIRE", Keys.Fire, "fire"),
      this.scoresButton,
    );
    parent.append(this.root);
  }

  /** The held keys, as a Keys bitmask. */
  bits(): number {
    const bits = this.stick | this.buttons | this.tapped;
    this.tapped = 0;
    return bits;
  }

  show(visible: boolean): void {
    if (this.root.hidden === !visible) return;
    this.root.hidden = !visible;
    if (!visible) this.release();
  }

  private release(): void {
    this.stick = 0;
    this.buttons = 0;
    this.tapped = 0;
    this.scoresOpen = false;
    for (const el of this.root.querySelectorAll<HTMLElement>(".pressed")) el.classList.remove("pressed");
    const knob = this.root.querySelector<HTMLElement>(".stick-knob");
    if (knob) knob.style.transform = "";
  }

  private makeStick(): HTMLElement {
    const base = document.createElement("div");
    base.className = "stick";
    const knob = document.createElement("div");
    knob.className = "stick-knob";
    base.append(knob);

    let pointer: number | null = null;
    const move = (ev: PointerEvent): void => {
      const rect = base.getBoundingClientRect();
      const dx = ev.clientX - (rect.left + rect.width / 2);
      const dy = ev.clientY - (rect.top + rect.height / 2);
      const reach = rect.width / 2;
      const scale = Math.min(1, reach / Math.max(Math.hypot(dx, dy), 1));
      knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
      this.stick = stickKeys(dx, dy);
    };
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointer) return;
      pointer = null;
      this.stick = 0;
      knob.style.transform = "";
      base.classList.remove("pressed");
    };
    base.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      pointer = ev.pointerId;
      base.setPointerCapture(ev.pointerId);
      base.classList.add("pressed");
      move(ev);
    });
    base.addEventListener("pointermove", (ev) => {
      if (ev.pointerId === pointer) move(ev);
    });
    base.addEventListener("pointerup", end);
    base.addEventListener("pointercancel", end);
    base.addEventListener("lostpointercapture", end);
    return base;
  }

  private makeScoresButton(): HTMLElement {
    const button = document.createElement("div");
    button.className = "touch-button scores";
    button.textContent = "SCORES";
    button.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      this.scoresOpen = !this.scoresOpen;
      button.classList.toggle("pressed", this.scoresOpen);
    });
    return button;
  }

  private makeButton(label: string, bit: number, className: string): HTMLElement {
    const button = document.createElement("div");
    button.className = `touch-button ${className}`;
    button.textContent = label;
    const pointers = new Set<number>();
    const update = (): void => {
      if (pointers.size > 0) this.buttons |= bit;
      else this.buttons &= ~bit;
      button.classList.toggle("pressed", pointers.size > 0);
    };
    button.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      button.setPointerCapture(ev.pointerId);
      pointers.add(ev.pointerId);
      this.tapped |= bit;
      update();
    });
    const end = (ev: PointerEvent): void => {
      pointers.delete(ev.pointerId);
      update();
    };
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
    button.addEventListener("lostpointercapture", end);
    return button;
  }
}
