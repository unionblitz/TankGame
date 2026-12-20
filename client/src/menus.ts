// The name and tank-choice screens, drawn on the canvas like the original.

import { MAX_NAME_LENGTH, TANK_COLORS, type TankColor } from "../../shared/constants.ts";
import type { Assets } from "./assets.ts";

const FONT = "'Press Start 2P', Georgia";

function outlinedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, stroke = "#000", lineWidth = 10): void {
  ctx.font = `${size}px ${FONT}`;
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

export function drawLoading(ctx: CanvasRenderingContext2D, width: number, height: number, fraction: number): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  outlinedText(ctx, `LOADING: ${Math.round(fraction * 100)}%`, width / 2 - 455, height / 2, 60, "#fff");
}

/** A box on the 1000x800 canvas, for taps and clicks. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function inside(box: Box, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
}

/** Keeps the letters and single spaces the server accepts, in capitals. */
export function cleanName(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z ]/g, "")
    .replace(/^ +/, "")
    .replace(/ {2,}/g, " ")
    .slice(0, MAX_NAME_LENGTH);
}

/** Where the typed name is drawn; the hidden text field sits over it on phones. */
export const NAME_BOX: Box = { x: 160, y: 470, w: 680, h: 100 };
const CONTINUE_BOX: Box = { x: 490, y: 600, w: 420, h: 60 };

export class NameScreen {
  name = "";
  done = false;

  private readonly touch: () => boolean;

  constructor(touch: () => boolean = () => false) {
    this.touch = touch;
  }

  key(ev: KeyboardEvent): void {
    if (ev.code === "Backspace") {
      this.name = this.name.slice(0, -1);
    } else if (ev.code === "Enter" || ev.key === "Enter") {
      this.submit();
    } else if (ev.code === "Space") {
      this.name = cleanName(this.name + " ");
    } else if (/^[a-z]$/i.test(ev.key) && !ev.ctrlKey && !ev.metaKey) {
      this.name = cleanName(this.name + ev.key);
    }
  }

  submit(): void {
    if (this.name.trim().length > 0) this.done = true;
  }

  /** A tap or click at canvas (x, y): true if it pressed the continue button. */
  tap(x: number, y: number): boolean {
    if (this.name.length === 0 || !inside(CONTINUE_BOX, x, y)) return false;
    this.submit();
    return true;
  }

  draw(ctx: CanvasRenderingContext2D, assets: Assets, width: number, height: number, now: number): void {
    ctx.drawImage(assets.menuBackground, 0, 0);
    outlinedText(ctx, "TANKS GAME", 55, 135, 68, "#fff");

    const x = width / 2 - 340;
    const y = height / 2 - 55;
    outlinedText(ctx, "What's Your Name?", x, y, 38, "#fff");
    const hint = this.touch() ? "( Tap below to type your name )" : "( Use keyboard to input name )";
    outlinedText(ctx, hint, x, y + 30, 11, "#ff0", "#232323", 2);

    const charWidth = 60;
    const nameY = y + 200;
    [...this.name].forEach((c, i) => outlinedText(ctx, c, x + 30 + charWidth * i, nameY, 48, "#ff0"));
    if (now % 1000 > 500) {
      const full = this.name.length >= MAX_NAME_LENGTH;
      outlinedText(ctx, "_", x + 30 + charWidth * this.name.length, nameY, 48, full ? "#f00" : "#ff0");
    }

    if (this.name.length > 0) outlinedText(ctx, this.touch() ? "TAP TO GO -->" : "PRESS ENTER -->", x + 350, y + 340, 25, "#ff0");
  }
}

const TANK_NAMES: Record<TankColor, string> = { red: "Soviets", blue: "'Murica", green: "Green", yellow: "Yellow" };

function tankBox(i: number): Box {
  return { x: 110 + 150 * i, y: 410, w: 104, h: 132 };
}
const PLAY_BOX: Box = { x: 700, y: 440, w: 240, h: 72 };

export class ChooseTankScreen {
  selected = 0;
  done = false;
  private readonly shownAt = performance.now();

  private readonly touch: () => boolean;

  constructor(touch: () => boolean = () => false) {
    this.touch = touch;
  }

  /** Ignore input that arrives with the press that closed the name screen. */
  private settled(): boolean {
    return performance.now() - this.shownAt > 300;
  }

  /** A tap or click at canvas (x, y): picks a tank, or starts on PLAY or a second tap of the picked tank. */
  tap(x: number, y: number): void {
    if (!this.settled()) return;
    if (inside(PLAY_BOX, x, y)) {
      this.done = true;
      return;
    }
    const i = TANK_COLORS.findIndex((_, i) => inside(tankBox(i), x, y));
    if (i < 0) return;
    if (i === this.selected) this.done = true;
    this.selected = i;
  }

  get color(): TankColor {
    return TANK_COLORS[this.selected]!;
  }

  key(ev: KeyboardEvent): void {
    if (ev.code === "ArrowLeft" || ev.code === "KeyA") this.selected = Math.max(0, this.selected - 1);
    if (ev.code === "ArrowRight" || ev.code === "KeyD") this.selected = Math.min(TANK_COLORS.length - 1, this.selected + 1);
    // ignore the Enter that closed the name screen
    if ((ev.code === "Enter" || ev.key === "Enter") && !ev.repeat && this.settled()) this.done = true;
  }

  draw(ctx: CanvasRenderingContext2D, assets: Assets, name: string): void {
    ctx.drawImage(assets.menuBackground, 0, 0);
    outlinedText(ctx, "TANKS GAME", 55, 135, 68, "#fff");
    outlinedText(ctx, `Welcome, ${name}!`, 55, 265, 28, "#ff0", "#000", 5);
    outlinedText(ctx, "CHOOSE A TANK:", 55, 365, 38, "#ff0", "#000", 5);
    const hint = this.touch() ? "( Tap a tank, then tap PLAY )" : "( Use Arrow keys, then press Enter )";
    outlinedText(ctx, hint, 60, 589, 18, "#ff0", "#000", 5);

    TANK_COLORS.forEach((color, i) => {
      const img = assets.tanks[color];
      const x = 120 + i * 150;
      const y = 420;
      ctx.drawImage(img, 9, 7, 84, 112, x, y, 84, 112); // body
      ctx.drawImage(img, 439, 310, 40, 64, x + 22, y + 39, 40, 64); // gun
    });
    outlinedText(ctx, TANK_NAMES[this.color], 585, 359, 28, this.color, "#000", 5);

    const box = tankBox(this.selected);
    ctx.fillStyle = "rgba(255,255,0,0.2)";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(155,155,155,0.7)";
    ctx.strokeRect(box.x, box.y, box.w, box.h);

    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(PLAY_BOX.x, PLAY_BOX.y, PLAY_BOX.w, PLAY_BOX.h);
    ctx.strokeStyle = "#ff0";
    ctx.strokeRect(PLAY_BOX.x, PLAY_BOX.y, PLAY_BOX.w, PLAY_BOX.h);
    outlinedText(ctx, "PLAY", PLAY_BOX.x + 52, PLAY_BOX.y + 52, 34, "#ff0", "#000", 5);
  }
}
