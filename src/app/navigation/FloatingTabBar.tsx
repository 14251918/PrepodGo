import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from '../../components/Common';
import type { IconName } from '../../components/Common';
import { colors, radius, shadow } from '../../theme';
import { TAB_BAR_BOTTOM, TAB_BAR_HEIGHT, useNav } from './Navigation';
import type { Tab } from './Navigation';

const TABS: { key: Tab; label: string; icon: IconName; iconActive: IconName }[] = [
  { key: 'Scanner', label: 'Сканер', icon: 'scan-outline', iconActive: 'scan' },
  { key: 'Teachers', label: 'Преподаватели', icon: 'people-outline', iconActive: 'people' },
  { key: 'Settings', label: 'Настройки', icon: 'settings-outline', iconActive: 'settings' },
];

export function FloatingTabBar() {
  const insets = useSafeAreaInsets();
  const { tab, setTab } = useNav();

  return (
    <View style={[styles.bar, { bottom: TAB_BAR_BOTTOM + insets.bottom }]}>
      {TABS.map((item) => {
        const active = item.key === tab;
        return (
          <Pressable
            key={item.key}
            onPress={() => setTab(item.key)}
            style={({ pressed }) => [
              styles.item,
              active && styles.itemActive,
              { transform: [{ scale: pressed ? 0.94 : 1 }] },
            ]}
          >
            <Ionicons
              name={active ? item.iconActive : item.icon}
              size={22}
              color={active ? colors.primary : colors.muted}
            />
            {active ? (
              <AppText variant="label" color={colors.primary} numberOfLines={1}>
                {item.label}
              </AppText>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: TAB_BAR_HEIGHT,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    ...shadow.float,
  },
  item: {
    height: 52,
    minWidth: 56,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  itemActive: {
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 18,
  },
});
