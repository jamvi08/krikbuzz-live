import { StyleSheet, Text as Plain, type TextProps } from 'react-native';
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
  return <Plain accessibilityRole={kind[0] === 'h' ? 'header' : undefined} style={[kinds[kind], style]} {...rest} />;
}
