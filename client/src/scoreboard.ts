// The scoreboard (hold Tab, or SCORES on a phone), the round clock, and the
// final scores between rounds. All drawn on the canvas.

import type { TankColor } from "../../shared/constants.ts";
import type { RoundState, TankSnapshot } from "../../shared/protocol.ts";

const FONT = "'Press Start 2P', Georgia";

/** Each tank colour, as drawn in the scoreboard. */
export const COLORS: Record<TankColor, string> = {
  red: "#e33",
  blue: "#39f",
  green: "#3c3",
  yellow: "#fd2",
};

type Score = Pick<TankSnapshot, "id" | "name" | "color" | "kills" | "deaths">;

/** Most kills first; fewer deaths breaks a tie, then name. */
export function rankScores<T extends Score>(tanks: readonly T[]): T[] {
  return [...tanks].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
}

/** The round's winner, or null for a tie at the top or nobody scoring. */
export function roundWinner<T extends Score>(tanks: readonly T[]): T | null {
  const [first, second] = rankScores(tanks);
  if (!first || first.kills === 0) return null;
  if (second && second.kills === first.kills && second.deaths === first.deaths) return null;
  return first;
}

/** 83000 -> "1:23". Rounds up, so the clock shows 0:00 only when time is up. */
export function formatClock(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, fill: string, align: CanvasTextAlign = "left"): void {
  ctx.font = `${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#000";
  ctx.fillStyle = fill;
  ctx.strokeText(s, x, y);
  ctx.fillText(s, x, y);
  ctx.textAlign = "left";
}

/** Time left in the round, top centre. */
export function drawRoundClock(ctx: CanvasRenderingContext2D, width: number, round: RoundState, serverNow: number): void {
  if (round.endsAt === null || round.over) return;
  const left = round.endsAt - serverNow;
  text(ctx, formatClock(left), width / 2, 30, 16, left < 30_000 ? "#f55" : "#fff", "center");
}

export function drawScoreboard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tanks: readonly TankSnapshot[],
  myId: string | null,
  round: RoundState,
  serverNow: number,
): void {
  const ranked = rankScores(tanks).slice(0, 12);
  const rowH = 36;
  const boxW = 620;
  const header = round.over ? 150 : 110;
  const boxH = header + Math.max(1, ranked.length) * rowH + 30;
  const x = (width - boxW) / 2;
  const y = Math.max(20, (height - boxH) / 2);

  ctx.fillStyle = "rgba(0,0,0,0.72)";
  ctx.fillRect(x, y, boxW, boxH);
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, boxW, boxH);

  let top = y + 44;
  if (round.over) {
    const winner = roundWinner(tanks);
    text(ctx, "ROUND OVER", width / 2, top, 24, "#fd2", "center");
    top += 36;
    text(ctx, winner ? `${winner.name} WINS` : "IT'S A DRAW", width / 2, top, 16, "#fff", "center");
    if (round.nextAt !== null) text(ctx, `next round in ${formatClock(round.nextAt - serverNow)}`, width / 2, top + 26, 10, "#ccc", "center");
    top += 40;
  } else {
    text(ctx, "SCOREBOARD", width / 2, top, 20, "#fd2", "center");
    if (round.endsAt !== null) text(ctx, `${formatClock(round.endsAt - serverNow)} left`, width / 2, top + 26, 10, "#ccc", "center");
  }

  const nameX = x + 70;
  const killsX = x + boxW - 150;
  const deathsX = x + boxW - 50;
  top = y + header;
  text(ctx, "KILLS", killsX, top - 10, 10, "#aaa", "center");
  text(ctx, "DEATHS", deathsX, top - 10, 10, "#aaa", "center");

  ranked.forEach((tank, i) => {
    const rowY = top + i * rowH;
    if (tank.id === myId) {
      ctx.fillStyle = "rgba(255,255,255,0.15)";
      ctx.fillRect(x + 10, rowY, boxW - 20, rowH - 4);
    }
    const baseline = rowY + rowH / 2 + 6;
    text(ctx, `${i + 1}`, x + 30, baseline, 14, "#fff", "center");
    ctx.fillStyle = COLORS[tank.color] ?? "#fff";
    ctx.fillRect(nameX - 22, rowY + rowH / 2 - 9, 14, 14);
    text(ctx, tank.name, nameX, baseline, 14, "#fff");
    text(ctx, String(tank.kills), killsX, baseline, 14, "#fff", "center");
    text(ctx, String(tank.deaths), deathsX, baseline, 14, "#fff", "center");
  });
}
