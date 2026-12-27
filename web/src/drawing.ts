/** What the pictures share: the colours and the face, from styles/tokens.css. */
export interface Look {
  ink: string;
  paper: string;
  accent: string;
  accentDeep: string;
  slate: string;
  pale: string;
  font: string;
  skins: string[];
  hairs: string[];
}

export type Pen = CanvasRenderingContext2D;
export const TAU = Math.PI * 2;
export const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** How far t is from a to b, 0 to 1. */
export const part = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const slowDown = (k: number) => 1 - (1 - k) ** 3;
export const speedUp = (k: number) => k ** 3;
export const overshoot = (k: number) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2;
/** A colour that has only this much light on it. */
export const lit = (colour: string, light: number, look: Look) => `color-mix(in oklab, ${colour} ${Math.round(clamp(light) * 100)}%, ${look.ink})`;
/** Looks random, but is the same every time. */
export const chance = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** The same colour, but one can look through it. */
export const thin = (colour: string, much: number) => `color-mix(in srgb, ${colour} ${Math.round(clamp(much) * 100)}%, transparent)`;
