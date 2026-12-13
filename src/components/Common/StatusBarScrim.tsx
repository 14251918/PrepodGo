import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';

// Закрывает область под статус-баром, чтобы прокручиваемый контент
// не наезжал на часы и значки сети.
export function StatusBarScrim() {
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: insets.top,
        backgroundColor: colors.bg,
        zIndex: 50,
        elevation: 50,
      }}
    />
  );
}
