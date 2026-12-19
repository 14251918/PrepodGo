import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Teacher } from '../../domain/Teacher';
import { AppText, Avatar, Chip, IconButton } from '../Common';
import { colors, fonts, radius, tones } from '../../theme';
import { MAX_PHOTOS } from '../../utils/slots';

type Props = {
  visible: boolean;
  title: string;
  subtitle?: string;
  teachers: Teacher[];
  similarityByTeacherId?: Map<string, number>;
  usedSlotsByTeacherId?: Map<string, number>;
  excludeTeacherId?: string;
  onSelect: (teacherId: string) => void;
  onClose: () => void;
};

export function TeacherPickerModal({
  visible,
  title,
  subtitle,
  teachers,
  similarityByTeacherId,
  usedSlotsByTeacherId,
  excludeTeacherId,
  onSelect,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (visible) setQuery('');
  }, [visible]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = teachers.filter((t) => t.id !== excludeTeacherId);
    const filtered = q
      ? base.filter(
          (t) =>
            t.fullName.toLowerCase().includes(q) || t.department.toLowerCase().includes(q)
        )
      : base;

    return [...filtered].sort((a, b) => {
      const sa = similarityByTeacherId?.get(a.id) ?? -1;
      const sb = similarityByTeacherId?.get(b.id) ?? -1;
      const topA = sa >= 0.25 ? sa : -1;
      const topB = sb >= 0.25 ? sb : -1;
      if (topA !== topB) return topB - topA;
      return a.fullName.localeCompare(b.fullName, 'ru');
    });
  }, [teachers, excludeTeacherId, query, similarityByTeacherId]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
        <View style={styles.header}>
          <IconButton icon="close" onPress={onClose} size={42} />
          <View style={styles.headerTitle}>
            <AppText variant="h2" center numberOfLines={1}>
              {title}
            </AppText>
            {subtitle ? (
              <AppText variant="caption" center numberOfLines={1}>
                {subtitle}
              </AppText>
            ) : null}
          </View>
          <View style={{ width: 42 }} />
        </View>

        <View style={styles.search}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Поиск по ФИО или кафедре"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={10}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>

        <FlatList
          data={list}
          keyExtractor={(t) => t.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24, gap: 10, paddingTop: 12 }}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => {
            const extraUsed = usedSlotsByTeacherId?.get(item.id) ?? 0;
            const totalUsed = item.photosCount + extraUsed;
            const free = Math.max(0, MAX_PHOTOS - totalUsed);
            const sim = similarityByTeacherId?.get(item.id);
            const showSim = sim !== undefined && sim >= 0.25;
            const disabled = free === 0;

            return (
              <Pressable
                onPress={() => {
                  if (!disabled) onSelect(item.id);
                }}
                disabled={disabled}
                style={({ pressed }) => [
                  styles.row,
                  disabled ? styles.rowDisabled : null,
                  { opacity: disabled ? 0.55 : pressed ? 0.85 : 1 },
                ]}
              >
                <Avatar id={item.id} name={item.fullName} uri={item.avatar} size={48} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="h3" numberOfLines={1}>
                    {item.fullName}
                  </AppText>
                  <AppText variant="caption" numberOfLines={1}>
                    {item.department || 'Кафедра не указана'}
                  </AppText>
                  <View style={styles.badges}>
                    {showSim ? (
                      <Chip
                        label={`${Math.round(sim * 100)}%`}
                        tone={sim >= 0.4 ? 'mint' : 'peach'}
                        icon="sparkles-outline"
                      />
                    ) : null}
                    <Chip
                      label={disabled ? `лимит ${MAX_PHOTOS}/${MAX_PHOTOS}` : `свободно ${free}`}
                      tone={disabled ? 'neutral' : 'lilac'}
                    />
                  </View>
                </View>
                {!disabled ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <AppText variant="body" center style={{ marginTop: 40 }}>
              Никого не нашлось
            </AppText>
          }
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  headerTitle: { flex: 1 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.ink,
    paddingVertical: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  rowDisabled: {
    backgroundColor: tones.neutral.bg,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
});
