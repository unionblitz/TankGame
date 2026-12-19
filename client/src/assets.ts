import type { TankColor } from "../../shared/constants.ts";

export interface Assets {
  tanks: Record<TankColor, HTMLImageElement>;
  menuBackground: HTMLImageElement;
  field: HTMLCanvasElement;
  missile: HTMLImageElement;
  explosion: HTMLImageElement;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Couldn't load ${src}`));
    img.src = src;
  });
}

/** Load every image, reporting progress from 0 to 1. */
export async function loadAssets(width: number, height: number, onProgress: (fraction: number) => void): Promise<Assets> {
  const files = {
    red: "/img/tank-red.png",
    blue: "/img/tank-blue.png",
    green: "/img/tank-green.png",
    yellow: "/img/tank-yellow.png",
    menuBackground: "/img/orangeBg.jpg",
    field: "/img/mud_bg.jpg",
    missile: "/img/missile.png",
    explosion: "/img/explosion.png",
  };
  let done = 0;
  const entries = await Promise.all(
    Object.entries(files).map(async ([key, src]) => {
      const img = await loadImage(src);
      onProgress(++done / Object.keys(files).length);
      return [key, img] as const;
    }),
  );
  const img = Object.fromEntries(entries) as Record<keyof typeof files, HTMLImageElement>;

  // the mud texture is a large photo; crop it to the field once instead of every frame
  const field = document.createElement("canvas");
  field.width = width;
  field.height = height;
  field.getContext("2d")!.drawImage(img.field, 0, 0);

  return {
    tanks: { red: img.red, blue: img.blue, green: img.green, yellow: img.yellow },
    menuBackground: img.menuBackground,
    field,
    missile: img.missile,
    explosion: img.explosion,
  };
}
