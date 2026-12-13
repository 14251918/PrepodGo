import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { IconName } from './icon';
import { colors, shadow } from '../../theme';

type Props = {
  icon: IconName;
  onPress: () => void;
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
};

export function IconButton({ icon, onPress, size = 46, color = colors.ink, style }: Props) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [
        styles.base,
        { width: size, height: size, borderRadius: size / 2, transform: [{ scale: pressed ? 0.92 : 1 }] },
        style,
      ]}
    >
      <Ionicons name={icon} size={size * 0.5} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: 'rgba(42, 39, 54, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.card,
  },
});
