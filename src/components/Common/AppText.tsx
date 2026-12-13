import React from 'react';
import { StyleSheet, Text } from 'react-native';
import type { TextProps } from 'react-native';
import { colors, fonts } from '../../theme';

type Variant = 'display' | 'title' | 'h2' | 'h3' | 'body' | 'caption' | 'label';

type Props = TextProps & {
  variant?: Variant;
  color?: string;
  center?: boolean;
};

export function AppText({ variant = 'body', color, center, style, ...rest }: Props) {
  return (
    <Text
      {...rest}
      style={[styles[variant], color ? { color } : null, center ? { textAlign: 'center' } : null, style]}
    />
  );
}

const styles = StyleSheet.create({
  display: { fontFamily: fonts.heavy, fontSize: 34, lineHeight: 40, letterSpacing: -0.5, color: colors.ink },
  title: { fontFamily: fonts.heavy, fontSize: 28, lineHeight: 34, letterSpacing: -0.3, color: colors.ink },
  h2: { fontFamily: fonts.heavy, fontSize: 20, lineHeight: 26, color: colors.ink },
  h3: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22, color: colors.ink },
  body: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 22, color: colors.inkSoft },
  caption: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: colors.muted },
  label: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 18, color: colors.inkSoft },
});
