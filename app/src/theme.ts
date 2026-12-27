import type { TextStyle } from 'react-native';

/**
 * The Sport look: every colour, face and size the app may use. They are those of the website
 * (web/src/styles/tokens.css); the colours are turned from oklch into hex, which is all that
 * React Native can read.
 */

export const color = {
  paper: '#f6f9fc',
  paper2: '#ebeff2',
  paper3: '#dfe3e7',
  ink: '#00082e',
  onInk2: '#bbc5d1',
  muted: '#5b646f',
  rule: '#b4b8bc',
  rule2: '#273e5c',
  accent: '#c8e928',
  accentPressed: '#b5d500',
  accentDeep: '#678802',
  error: '#be2323',
} as const;

/** Only for the people in the drawings. */
export const people = {
  skins: ['#ddb593', '#c18b64', '#946043'],
  hairs: ['#3d2820', '#6f3f29', '#211d27'],
};

export const space = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 24, xl: 40 } as const;
export const RADIUS = 4;
export const HAIR = 1;
export const BAR = 2;
/** The smallest thing a thumb should have to hit. */
export const TOUCH = 48;
/** The tab bar, without the phone's own strip below it. */
export const TABS = 58;

const face = (fontFamily: string, fontWeight: TextStyle['fontWeight']) => ({ fontFamily, fontWeight, includeFontPadding: false }) as const;
export const font = {
  display: face('Saira Condensed', '800'),
  body: face('Albert Sans', '400'),
  strong: face('Albert Sans', '500'),
  figure: face('JetBrains Mono', '500'),
} as const;

/** Sizes with their line heights. Both grow with the text size that is set on the phone. */
export const type = {
  sm: { fontSize: 14, lineHeight: 21 },
  md: { fontSize: 16, lineHeight: 24 },
  lg: { fontSize: 19, lineHeight: 23 },
  xl: { fontSize: 23, lineHeight: 28 },
  xxl: { fontSize: 28, lineHeight: 33 },
  score: { fontSize: 69, lineHeight: 72 },
} as const;
