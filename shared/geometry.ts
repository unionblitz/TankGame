export interface Vec {
  x: number;
  y: number;
}

/**
 * Corners of a w x h rectangle centred on (cx, cy) and rotated by `rot`
 * radians, using the same rotation as CanvasRenderingContext2D.rotate.
 */
export function rotatedRect(cx: number, cy: number, w: number, h: number, rot: number): Vec[] {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const hw = w / 2;
  const hh = h / 2;
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([lx, ly]) => ({
    x: cx + lx! * cos - ly! * sin,
    y: cy + lx! * sin + ly! * cos,
  }));
}

/** Turn a world point into a rectangle's own (unrotated) frame around its centre. */
export function toLocal(p: Vec, cx: number, cy: number, rot: number): Vec {
  const dx = p.x - cx;
  const dy = p.y - cy;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

export function bounds(points: Vec[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

/** Separating axis test for two convex polygons. Touching edges don't count. */
export function polygonsIntersect(a: Vec[], b: Vec[]): boolean {
  for (const polygon of [a, b]) {
    for (let i = 0; i < polygon.length; i++) {
      const p1 = polygon[i]!;
      const p2 = polygon[(i + 1) % polygon.length]!;
      const nx = p2.y - p1.y;
      const ny = p1.x - p2.x;

      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of a) {
        const d = nx * p.x + ny * p.y;
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of b) {
        const d = nx * p.x + ny * p.y;
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (maxA <= minB || maxB <= minA) return false;
    }
  }
  return true;
}
