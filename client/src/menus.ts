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

export class NameScreen {
  name = "";
  done = false;

  key(ev: KeyboardEvent): void {
    if (ev.code === "Backspace") {
      this.name = this.name.slice(0, -1);
    } else if (ev.code === "Enter") {
      if (this.name.trim().length > 0) this.done = true;
    } else if (ev.code === "Space") {
      if (this.name.length > 0 && this.name.length < MAX_NAME_LENGTH && !this.name.endsWith(" ")) this.name += " ";
    } else if (/^[a-z]$/i.test(ev.key) && !ev.ctrlKey && !ev.metaKey && this.name.length < MAX_NAME_LENGTH) {
      this.name += ev.key.toUpperCase();
    }
  }

  draw(ctx: CanvasRenderingContext2D, assets: Assets, width: number, height: number, now: number): void {
    ctx.drawImage(assets.menuBackground, 0, 0);
    outlinedText(ctx, "TANKS GAME", 55, 135, 68, "#fff");

    const x = width / 2 - 340;
    const y = height / 2 - 55;
    outlinedText(ctx, "What's Your Name?", x, y, 38, "#fff");
    outlinedText(ctx, "( Use keyboard to input name )", x, y + 30, 11, "#ff0", "#232323", 2);

    const charWidth = 60;
    const nameY = y + 200;
    [...this.name].forEach((c, i) => outlinedText(ctx, c, x + 30 + charWidth * i, nameY, 48, "#ff0"));
    if (now % 1000 > 500) {
      const full = this.name.length >= MAX_NAME_LENGTH;
      outlinedText(ctx, "_", x + 30 + charWidth * this.name.length, nameY, 48, full ? "#f00" : "#ff0");
    }

    if (this.name.length > 0) outlinedText(ctx, "PRESS ENTER -->", x + 350, y + 340, 25, "#ff0");
  }
}

const TANK_NAMES: Record<TankColor, string> = { red: "Soviets", blue: "'Murica", green: "Green", yellow: "Yellow" };

export class ChooseTankScreen {
  selected = 0;
  done = false;
  private readonly shownAt = performance.now();

  get color(): TankColor {
    return TANK_COLORS[this.selected]!;
  }

  key(ev: KeyboardEvent): void {
    if (ev.code === "ArrowLeft" || ev.code === "KeyA") this.selected = Math.max(0, this.selected - 1);
    if (ev.code === "ArrowRight" || ev.code === "KeyD") this.selected = Math.min(TANK_COLORS.length - 1, this.selected + 1);
    // ignore the Enter that closed the name screen
    if (ev.code === "Enter" && !ev.repeat && performance.now() - this.shownAt > 300) this.done = true;
  }

  draw(ctx: CanvasRenderingContext2D, assets: Assets, name: string): void {
    ctx.drawImage(assets.menuBackground, 0, 0);
    outlinedText(ctx, "TANKS GAME", 55, 135, 68, "#fff");
    outlinedText(ctx, `Welcome, ${name}!`, 55, 265, 28, "#ff0", "#000", 5);
    outlinedText(ctx, "CHOOSE A TANK:", 55, 365, 38, "#ff0", "#000", 5);
    outlinedText(ctx, "( Use Arrow keys, then press Enter )", 60, 589, 18, "#ff0", "#000", 5);

    TANK_COLORS.forEach((color, i) => {
      const img = assets.tanks[color];
      const x = 120 + i * 150;
      const y = 420;
      ctx.drawImage(img, 9, 7, 84, 112, x, y, 84, 112); // body
      ctx.drawImage(img, 439, 310, 40, 64, x + 22, y + 39, 40, 64); // gun
    });
    outlinedText(ctx, TANK_NAMES[this.color], 585, 359, 28, this.color, "#000", 5);

    ctx.fillStyle = "rgba(255,255,0,0.2)";
    ctx.fillRect(110 + 150 * this.selected, 410, 104, 132);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(155,155,155,0.7)";
    ctx.strokeRect(110 + 150 * this.selected, 410, 104, 132);
  }
}
