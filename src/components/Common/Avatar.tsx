import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { AppText } from './AppText';
import { fonts, tones } from '../../theme';
import type { Tone } from '../../theme';
import { initials } from '../../utils/format';

const PALETTE: Tone[] = ['lilac', 'mint', 'peach', 'sky', 'pink', 'lemon'];

function toneFor(id: string): Tone {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

type Props = {
  id: string;
  name: string;
  uri?: string | null; // base64 JPEG без префикса
  size?: number;
  ring?: boolean;
  style?: StyleProp<ViewStyle>;
};

export const Avatar = React.memo(function Avatar({ id, name, uri, size = 56, ring, style }: Props) {
  const t = tones[toneFor(id)];
  const shape = {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderWidth: ring ? 4 : 0,
    borderColor: 'rgba(255,255,255,0.22)',
  };

  if (uri) {
    return (
      <Image source={{ uri: `data:image/jpeg;base64,${uri}` }} style={[shape, style as object]} />
    );
  }

  return (
    <View style={[styles.fallback, shape, { backgroundColor: t.bg }, style]}>
      <AppText
        variant="h3"
        color={t.fg}
        style={{ fontFamily: fonts.heavy, fontSize: size * 0.34, lineHeight: size * 0.42 }}
      >
        {initials(name)}
      </AppText>
    </View>
  );
});

const styles = StyleSheet.create({
  fallback: { alignItems: 'center', justifyContent: 'center' },
});
