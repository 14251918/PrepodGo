import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Teacher } from '../../domain/Teacher';
import type { JournalEntry } from '../../vision/RecognitionJournal';
import { colors, radius, tones } from '../../theme';
import { shortName } from '../../utils/format';
import { AppText, Avatar, Button } from '../Common';

type Props = {
  visible: boolean;
  entries: JournalEntry[];
  teachersById: Map<string, Teacher>;
  onClose: () => void;
  onClear: () => void;
  onOpenTeacher: (teacherId: string) => void;
};

const pad = (n: number) => String(n).padStart(2, '0');

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const pct = (s: number) => `${Math.max(0, Math.round(s * 100))}%`;

// Нижнее окно: кого камера опознала последними (только найденные преподаватели).
// Фон-затемнение лежит отдельным слоем позади окна, чтобы жест прокрутки внутри ScrollView
// не перехватывался внешним Pressable на Android.
export function JournalSheet({
  visible,
  entries,
  teachersById,
  onClose,
  onClear,
  onOpenTeacher,
}: Props) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const listMaxHeight = Math.max(220, Math.floor(height * 0.52));

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          <AppText variant="h2" center>
            Журнал распознавания
          </AppText>
          <AppText variant="caption" center style={{ marginTop: 2 }}>
            Опознанные преподаватели за текущий сеанс работы приложения.
          </AppText>

          {entries.length === 0 ? (
            <AppText variant="body" center style={{ marginVertical: 36 }}>
              Пока никого не опознали
            </AppText>
          ) : (
            <ScrollView
              style={{ maxHeight: listMaxHeight, marginTop: 12 }}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {entries.map((item) => (
                <Row
                  key={item.id}
                  entry={item}
                  teachersById={teachersById}
                  onPress={() => onOpenTeacher(item.teacherId)}
                />
              ))}
            </ScrollView>
          )}

          <View style={styles.actions}>
            <Button
              title="Очистить"
              variant="danger"
              onPress={onClear}
              disabled={entries.length === 0}
              style={{ flex: 1 }}
            />
            <Button title="Закрыть" variant="soft" onPress={onClose} style={{ flex: 1 }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Row({
  entry,
  teachersById,
  onPress,
}: {
  entry: JournalEntry;
  teachersById: Map<string, Teacher>;
  onPress: () => void;
}) {
  const teacher = teachersById.get(entry.teacherId);
  const title = teacher?.fullName ?? 'Преподаватель (удалён)';
  const department = teacher?.department?.trim() || '';

  // Кто это ещё мог быть (без самого найденного преподавателя).
  const others = entry.candidates
    .filter((c) => c.teacherId !== entry.teacherId)
    .map((c) => {
      const t = teachersById.get(c.teacherId);
      return `${t ? shortName(t.fullName) : 'удалён'} ${pct(c.similarity)}`;
    });

  const tone = tones.mint;

  return (
    <Pressable
      onPress={onPress}
      disabled={!teacher}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.85 : 1 }]}
    >
      <Avatar id={entry.teacherId} name={title} uri={teacher?.avatar} size={48} />

      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="h3" numberOfLines={1}>
          {title}
        </AppText>
        {department ? (
          <AppText variant="caption" numberOfLines={1}>
            {department}
          </AppText>
        ) : null}
        <AppText variant="caption" numberOfLines={1}>
          {formatTime(entry.lastSeen)}
          {entry.count > 1 ? ` · опознан ${entry.count} раз` : ''}
        </AppText>
        {others.length > 0 ? (
          <AppText variant="caption" numberOfLines={2}>
            Похожи: {others.join(' · ')}
          </AppText>
        ) : null}
      </View>

      <View style={styles.rightCol}>
        <View style={[styles.score, { backgroundColor: tone.bg }]}>
          <AppText variant="label" color={tone.fg}>
            {pct(entry.similarity)}
          </AppText>
        </View>
        {teacher ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.scrim, justifyContent: 'flex-end' },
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
  listContent: { gap: 10, paddingBottom: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
  },
  rightCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 6,
  },
  score: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  actions: { flexDirection: 'row', gap: 12, marginTop: 14 },
});
