import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, shadow } from '../../theme';

type Facing = 'front' | 'back';

type Props = {
  facing: Facing;
  onChange: (next: Facing) => void;
};

// Переключатель камер из двух кнопок с разными значками: фронтальная (человек) и основная (камера).
// Активная заливается цветом, поэтому сразу видно, какая камера включена.
export function CameraSwitch({ facing, onChange }: Props) {
  return (
    <View style={styles.pill}>
      <Seg
        icon="person"
        label="Фронтальная камера"
        active={facing === 'front'}
        onPress={() => onChange('front')}
      />
      <Seg
        icon="camera"
        label="Основная камера"
        active={facing === 'back'}
        onPress={() => onChange('back')}
      />
    </View>
  );
}

function Seg({
  icon,
  label,
  active,
  onPress,
}: {
  icon: 'person' | 'camera';
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      hitSlop={4}
      style={[styles.seg, active ? styles.segActive : null]}
    >
      <Ionicons name={icon} size={20} color={active ? colors.white : colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(32, 29, 42, 0.9)',
    ...shadow.card,
  },
  seg: {
    width: 40,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segActive: { backgroundColor: colors.primary },
});
