// Canvas drawing for the playing field. Sprite coordinates are from the
// original game's sprite sheets.

import { EXPLOSION_MS, TANK_HEIGHT, TANK_WIDTH } from "../../shared/constants.ts";
import { HitZone, isDestroyed, missilePolygon, tankPolygon, type TankState } from "../../shared/sim.ts";
import type { Vec } from "../../shared/geometry.ts";
import type { Assets } from "./assets.ts";
import type { DrawnExplosion, DrawnMissile } from "./interpolation.ts";

interface Sprite {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BODY: Sprite = { x: 9, y: 7, w: 84, h: 112 };
const WRECK: Sprite = { x: 405, y: 10, w: 119, h: 126 };
const GUN: Sprite = { x: 439, y: 310, w: 40, h: 64 };

/** Damage decals, and where each sits on the tank body. */
const DECALS: { zone: number; sprite: Sprite; at: (s: Sprite) => Vec }[] = [
  { zone: HitZone.UpperLeft, sprite: { x: 224, y: 10, w: 39, h: 32 }, at: () => ({ x: 0, y: 6 }) },
  { zone: HitZone.LowerLeft, sprite: { x: 308, y: 10, w: 31, h: 32 }, at: (s) => ({ x: 1, y: TANK_HEIGHT - s.h - 5 }) },
  { zone: HitZone.UpperRight, sprite: { x: 266, y: 10, w: 39, h: 32 }, at: (s) => ({ x: TANK_WIDTH - s.w, y: 6 }) },
  { zone: HitZone.LowerRight, sprite: { x: 343, y: 10, w: 31, h: 32 }, at: (s) => ({ x: TANK_WIDTH - s.w, y: TANK_HEIGHT - s.h - 5 }) },
];

const MISSILE_FRAMES: Sprite[] = [
  [12, 6], [90, 6], [164, 6], [242, 6], [318, 6], [395, 6], [473, 6],
  [12, 54], [88, 54], [164, 54], [239, 55], [316, 55], [316, 55], [395, 55],
].map(([x, y]) => ({ x: x!, y: y!, w: 62, h: 46 }));

const FLAME_FRAMES: Sprite[] = [
  { x: 171, y: 382, w: 23, h: 21 },
  { x: 205, y: 382, w: 26, h: 21 },
  { x: 243, y: 382, w: 28, h: 21 },
  { x: 284, y: 382, w: 32, h: 21 },
  { x: 243, y: 382, w: 28, h: 21 },
  { x: 205, y: 382, w: 26, h: 21 },
];

const EXPLOSION_FRAMES: Sprite[] = [0, 127, 253, 384, 511].flatMap((y) =>
  [3, 130, 257, 386, 513, 641, 770, 897].map((x) => ({ x, y, w: 127, h: 126 })),
);

/** The original animations advanced once per 66Hz server tick. */
const ANIMATION_FRAME_MS = 1000 / 66;

function blit(ctx: CanvasRenderingContext2D, img: CanvasImageSource, s: Sprite, dx: number, dy: number, dw = s.w, dh = s.h): void {
  ctx.drawImage(img, s.x, s.y, s.w, s.h, dx, dy, dw, dh);
}

function outline(ctx: CanvasRenderingContext2D, points: Vec[], color: string): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function drawField(ctx: CanvasRenderingContext2D, assets: Assets): void {
  ctx.drawImage(assets.field, 0, 0);
}

export function drawTank(ctx: CanvasRenderingContext2D, assets: Assets, tank: TankState, debug: boolean): void {
  const img = assets.tanks[tank.color];
  const left = -TANK_WIDTH / 2;
  const top = -TANK_HEIGHT / 2;

  ctx.save();
  ctx.translate(tank.x, tank.y);
  ctx.rotate(tank.rot);
  if (isDestroyed(tank)) {
    blit(ctx, img, WRECK, -WRECK.w / 2, -WRECK.h / 2);
  } else {
    blit(ctx, img, BODY, left, top);
    for (const decal of DECALS) {
      if ((tank.hits & decal.zone) === 0) continue;
      const at = decal.at(decal.sprite);
      blit(ctx, img, decal.sprite, left + at.x, top + at.y);
    }
    // tanks from the 3D client aim their turret separately from the hull
    if (tank.turret !== undefined) ctx.rotate(tank.turret - tank.rot);
    blit(ctx, img, GUN, left + GUN.w - 20, top + 39);
  }
  ctx.restore();

  if (!isDestroyed(tank)) {
    const x = tank.x + left - 10;
    const y = tank.y + top;

    ctx.font = "bold 20px Arial";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "black";
    ctx.fillStyle = "rgba(255,125,20,0.85)";
    ctx.strokeText(tank.name, x, y - 25);
    ctx.fillText(tank.name, x, y - 25);

    ctx.fillStyle = "rgba(0,255,0,0.75)";
    ctx.fillRect(x, y - 20, (1 - tank.damage) * 100, 7);
    ctx.fillStyle = "rgba(255,0,0,0.75)";
    ctx.fillRect(x + (1 - tank.damage) * 100, y - 20, tank.damage * 100, 7);
  }

  if (debug) outline(ctx, tankPolygon(tank), "red");
}

export function drawMissile(ctx: CanvasRenderingContext2D, assets: Assets, m: DrawnMissile, debug: boolean): void {
  const frame = Math.floor(m.age / ANIMATION_FRAME_MS);
  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.rotate(m.rot);
  blit(ctx, assets.missile, MISSILE_FRAMES[frame % MISSILE_FRAMES.length]!, 0, -13.5, 36, 27);
  // the exhaust flame lights once the missile is clear of the turret
  if (m.age > 100) {
    const flame = FLAME_FRAMES[frame % FLAME_FRAMES.length]!;
    blit(ctx, assets.missile, flame, 2 - flame.w, -10.5);
  }
  ctx.restore();

  if (debug) {
    const vx = Math.cos(m.rot);
    const vy = Math.sin(m.rot);
    outline(ctx, missilePolygon({ id: 0, owner: "", x0: m.x, y0: m.y, vx, vy, t0: 0 }, 0), "yellow");
  }
}

export function drawExplosion(ctx: CanvasRenderingContext2D, assets: Assets, e: DrawnExplosion): void {
  const index = Math.min(EXPLOSION_FRAMES.length - 1, Math.floor((e.age / EXPLOSION_MS) * EXPLOSION_FRAMES.length));
  const sprite = EXPLOSION_FRAMES[index]!;
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.rot);
  blit(ctx, assets.explosion, sprite, -sprite.w / 2, -sprite.h / 2);
  ctx.restore();
}

export function drawStats(ctx: CanvasRenderingContext2D, width: number, lines: string[]): void {
  ctx.font = "10px Georgia";
  ctx.textAlign = "right";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(0,0,0,0.6)";
  ctx.fillStyle = "#ff0";
  lines.forEach((line, i) => {
    ctx.strokeText(line, width - 6, 14 + i * 14);
    ctx.fillText(line, width - 6, 14 + i * 14);
  });
  ctx.textAlign = "left";
}
