import { Platform, StyleSheet, Text as Plain, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { color, font, type } from '../theme.ts';

/** Every kind of text in the app. */
const kinds = StyleSheet.create({
  body: { ...font.body, ...type.md, color: color.ink },
  strong: { ...font.strong, ...type.md, color: color.ink },
  note: { ...font.body, ...type.sm, color: color.muted },
  label: { ...font.strong, ...type.sm, color: color.ink },
  figure: { ...font.figure, ...type.md, color: color.ink, fontVariant: ['tabular-nums'] },
  h1: { ...font.display, ...type.xl, color: color.ink, letterSpacing: -0.3, textTransform: 'uppercase' },
  h2: { ...font.display, ...type.lg, color: color.ink, letterSpacing: -0.3, textTransform: 'uppercase' },
  h3: { ...font.display, ...type.md, lineHeight: 20, color: color.ink, letterSpacing: -0.2, textTransform: 'uppercase' },
});

export type Kind = keyof typeof kinds;

export function Text({ kind = 'body', style, ...rest }: TextProps & { kind?: Kind }) {
  return <Plain accessibilityRole={kind[0] === 'h' ? 'header' : undefined} style={fit([kinds[kind], style])} {...rest} />;
}

/** The height of a line that the display face asks for, in sizes of the font. */
const TALL = 1.574;

/**
 * Our lines are lower than the display face asks for. Android puts the letters in the middle of such
 * a line, but an iPhone at its foot, and cuts off what stands out at the top. So an iPhone gets the
 * line that the face asks for, and margins that take back what is too much.
 */
const fit =
  Platform.OS === 'ios'
    ? (style: StyleProp<TextStyle>) => {
        const all = StyleSheet.flatten(style);
        if (all.fontFamily !== font.display.fontFamily) return all;
        const lineHeight = Math.ceil(all.fontSize! * TALL);
        const more = (all.lineHeight! - lineHeight) / 2;
        const { margin = 0, marginVertical = margin, marginTop = marginVertical, marginBottom = marginVertical } = all as Record<string, number>;
        return { ...all, lineHeight, marginTop: marginTop + more, marginBottom: marginBottom + more };
      }
    : (style: StyleProp<TextStyle>) => style;
