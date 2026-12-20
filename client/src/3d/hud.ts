// Flat things drawn over the 3D view: minimap, health, stats, round clock and
// scoreboard. The scoreboard and clock are the 2D game's own drawing code.

import { WORLD_HEIGHT, WORLD_WIDTH } from "../../../shared/constants.ts";
import type { RoundState, TankSnapshot } from "../../../shared/protocol.ts";
import { isDestroyed, type TankState } from "../../../shared/sim.ts";
import type { DrawnMissile } from "../interpolation.ts";
import { COLORS, drawRoundClock, drawScoreboard } from "../scoreboard.ts";

/** The HUD is laid out on a canvas at least this big, scaled to the window. */
const MIN_WIDTH = 1000;
const MIN_HEIGHT = 700;
const MAP_SCALE = 0.2;

export interface HudState {
  me: TankState | null;
  aim: number;
  tanks: readonly TankState[];
  missiles: readonly DrawnMissile[];
  scores: readonly TankSnapshot[];
  myId: string | null;
  round: RoundState;
  serverNow: number;
  showScores: boolean;
  stats: string[];
}

export class Hud {
  private readonly ctx: CanvasRenderingContext2D;
  width = MIN_WIDTH;
  height = MIN_HEIGHT;
  private scale = 1;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
  }

  resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(devicePixelRatio, 2);
    this.scale = Math.min(cssWidth / MIN_WIDTH, cssHeight / MIN_HEIGHT);
    this.width = cssWidth / this.scale;
    this.height = cssHeight / this.scale;
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(cssHeight * dpr);
  }

  draw(state: HudState): void {
    const { ctx } = this;
    const dpr = this.canvas.width / (this.width * this.scale);
    ctx.setTransform(this.scale * dpr, 0, 0, this.scale * dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    this.drawMinimap(state);
    if (state.me && !isDestroyed(state.me)) this.drawHealth(state.me);
    this.drawStats(state.stats);
    drawRoundClock(ctx, this.width, state.round, state.serverNow);
    if (state.showScores) drawScoreboard(ctx, this.width, this.height, state.scores, state.myId, state.round, state.serverNow);
  }

  clear(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private drawMinimap(state: HudState): void {
    const { ctx } = this;
    const x0 = 14;
    const y0 = 14;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.fillStyle = "rgba(40,30,20,0.6)";
    ctx.fillRect(0, 0, WORLD_WIDTH * MAP_SCALE, WORLD_HEIGHT * MAP_SCALE);
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, WORLD_WIDTH * MAP_SCALE, WORLD_HEIGHT * MAP_SCALE);
    ctx.beginPath();
    ctx.rect(0, 0, WORLD_WIDTH * MAP_SCALE, WORLD_HEIGHT * MAP_SCALE);
    ctx.clip();
    ctx.scale(MAP_SCALE, MAP_SCALE);

    ctx.fillStyle = "#ffb";
    for (const m of state.missiles) ctx.fillRect(m.x - 8, m.y - 8, 16, 16);

    for (const tank of state.tanks) {
      if (tank.id === state.myId) continue;
      ctx.fillStyle = isDestroyed(tank) ? "#333" : (COLORS[tank.color] ?? "#fff");
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, 30, 0, Math.PI * 2);
      ctx.fill();
    }

    const me = state.me;
    if (me) {
      // our view cone, then an arrow for our tank pointing where we aim
      ctx.translate(me.x, me.y);
      ctx.rotate(state.aim);
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 600, Math.PI / 2 - 0.6, Math.PI / 2 + 0.6);
      ctx.fill();
      ctx.fillStyle = isDestroyed(me) ? "#333" : "#fff";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(0, 50);
      ctx.lineTo(-34, -34);
      ctx.lineTo(34, -34);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawHealth(me: TankState): void {
    const { ctx } = this;
    const w = 260;
    const x = (this.width - w) / 2;
    const y = this.height - 40;
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(x - 4, y - 4, w + 8, 22);
    ctx.fillStyle = me.damage > 0.6 ? "#e33" : me.damage > 0.3 ? "#eb3" : "#3d3";
    ctx.fillRect(x, y, w * (1 - me.damage), 14);
  }

  private drawStats(lines: string[]): void {
    const { ctx } = this;
    ctx.font = "11px Georgia";
    ctx.textAlign = "right";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.fillStyle = "#ff0";
    lines.forEach((line, i) => {
      ctx.strokeText(line, this.width - 8, 16 + i * 15);
      ctx.fillText(line, this.width - 8, 16 + i * 15);
    });
    ctx.textAlign = "left";
  }
}
