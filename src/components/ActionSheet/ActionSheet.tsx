import React from 'react';
import { Image, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from '../Common';
import type { IconName } from '../Common';
import { colors, radius, tones } from '../../theme';

export type SheetAction = {
  label: string;
  icon?: IconName;
  destructive?: boolean;
  onPress: () => void;
};

type Props = {
  visible: boolean;
  title: string;
  subtitle?: string;
  imageUri?: string | null; // превью фото сверху (для просмотра)
  actions: SheetAction[];
  onClose: () => void;
};

// Нижнее меню действий. Нужно вместо Alert: Alert на Android показывает не больше трёх кнопок.
export function ActionSheet({ visible, title, subtitle, imageUri, actions, onClose }: Props) {
  const insets = useSafeAreaInsets();

  // Сначала закрываем меню, потом выполняем действие (иначе два Modal подряд могут конфликтовать).
  const run = (action: SheetAction) => {
    onClose();
    setTimeout(action.onPress, 220);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}
          onPress={() => undefined}
        >
          <View style={styles.handle} />

          {imageUri ? <Image source={{ uri: imageUri }} style={styles.preview} /> : null}

          <AppText variant="h2" center>
            {title}
          </AppText>
          {subtitle ? (
            <AppText variant="caption" center style={{ marginTop: 2 }}>
              {subtitle}
            </AppText>
          ) : null}

          <View style={styles.list}>
            {actions.map((action) => {
              const color = action.destructive ? colors.danger : colors.ink;
              return (
                <Pressable
                  key={action.label}
                  onPress={() => run(action)}
                  style={({ pressed }) => [
                    styles.row,
                    action.destructive ? styles.rowDanger : null,
                    { opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  {action.icon ? <Ionicons name={action.icon} size={22} color={color} /> : null}
                  <AppText variant="h3" color={color}>
                    {action.label}
                  </AppText>
                </Pressable>
              );
            })}
            <Pressable onPress={onClose} style={styles.cancel}>
              <AppText variant="h3" color={colors.muted}>
                Отмена
              </AppText>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.scrim, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.line,
    marginBottom: 14,
  },
  preview: {
    alignSelf: 'center',
    width: 180,
    height: 180,
    borderRadius: radius.lg,
    backgroundColor: tones.lilac.bg,
    marginBottom: 12,
  },
  list: { marginTop: 14, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    height: 54,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
  },
  rowDanger: { backgroundColor: colors.dangerSoft },
  cancel: { alignItems: 'center', justifyContent: 'center', height: 48 },
});
