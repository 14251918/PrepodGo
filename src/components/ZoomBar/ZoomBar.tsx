import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, radius } from '../../theme';
import { ZOOM_PRESETS, activePreset, formatZoom } from '../../vision/zoomMath';
import { AppText } from '../Common';

type Props = {
  range: { min: number; max: number } | null; // что умеет камера (в отображаемых единицах)
  current: number | null; // текущее увеличение
  bottom: number; // отступ от нижнего края области камеры
  onSelect: (factor: number) => void;
};

// Компактные полупрозрачные кнопки ×1 ×2 ×5 у нижнего края, как в обычной камере телефона.
// Набор кнопок постоянный: недоступные скрываются стилем, а не удаляются из дерева.
export function ZoomBar({ range, current, bottom, onSelect }: Props) {
  const max = range?.max ?? 1;
  const available = ZOOM_PRESETS.map((p) => p <= max + 0.01);
  const shown = available.filter(Boolean).length > 1;
  const active = activePreset(current ?? 1, ZOOM_PRESETS, available);

  return (
    <View
      pointerEvents={shown ? 'box-none' : 'none'}
      style={[styles.wrap, { bottom, opacity: shown ? 1 : 0 }]}
    >
      <View style={styles.pill}>
        {ZOOM_PRESETS.map((p, i) => {
          const isActive = i === active;
          return (
            <Pressable
              key={p}
              disabled={!available[i] || !shown}
              onPress={() => onSelect(p)}
              hitSlop={6}
              style={[
                styles.item,
                isActive ? styles.itemActive : null,
                { display: available[i] ? 'flex' : 'none' },
              ]}
            >
              <AppText
                variant="caption"
                color={isActive ? colors.white : 'rgba(255,255,255,0.75)'}
                style={styles.text}
              >
                {isActive && current !== null ? formatZoom(current) : formatZoom(p)}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(20, 18, 28, 0.72)',
  },
  item: {
    minWidth: 32,
    height: 24,
    paddingHorizontal: 7,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemActive: { backgroundColor: 'rgba(255, 255, 255, 0.22)' },
  text: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
});
