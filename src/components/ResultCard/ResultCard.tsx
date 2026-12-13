import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RecognitionResult } from '../../domain/Recognition';
import type { Teacher } from '../../domain/Teacher';
import { colors, radius, shadow, tones } from '../../theme';
import { AppText, Avatar, Chip } from '../Common';

type Props = {
  result: RecognitionResult | null;
  teacher?: Teacher;
  threshold: number;
  showSimilarity: boolean;
  // Тап по карточке найденного преподавателя открывает его профиль.
  onPress?: () => void;
  // Тексты, когда лиц нет (например, «распознавание не подключено»).
  idleTitle?: string;
  idleSubtitle?: string;
};

export function ResultCard({
  result,
  teacher,
  threshold,
  showSimilarity,
  onPress,
  idleTitle,
  idleSubtitle,
}: Props) {
  const mode = result ? result.status : 'hint';

  // Лёгкий «выплыв» при каждой смене режима: поиск -> найден / неизвестен.
  const lift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    lift.setValue(14);
    Animated.spring(lift, {
      toValue: 0,
      useNativeDriver: true,
      damping: 14,
      stiffness: 170,
      mass: 0.8,
    }).start();
  }, [mode, lift]);

  const tone = mode === 'match' ? tones.mint : mode === 'unknown' ? tones.peach : tones.lilac;
  const percent = result ? Math.round(result.similarity * 100) : 0;
  const pressable = mode === 'match' && Boolean(teacher) && Boolean(onPress);

  const title =
    mode === 'match'
      ? (teacher?.fullName ?? 'Преподаватель')
      : mode === 'unknown'
        ? 'Неизвестное лицо'
        : (idleTitle ?? 'Ищу лица');
  const subtitle =
    mode === 'match'
      ? teacher?.department || 'Кафедра не указана'
      : mode === 'unknown'
        ? 'Нет уверенного совпадения'
        : (idleSubtitle ?? 'Наведите камеру на преподавателя');

  const content = (
    <>
      <View style={styles.row}>
        {mode === 'match' && teacher ? (
          <Avatar id={teacher.id} name={teacher.fullName} uri={teacher.avatar} size={56} />
        ) : (
          <View style={[styles.bubble, { backgroundColor: tone.bg }]}>
            <Ionicons
              name={mode === 'unknown' ? 'help' : mode === 'match' ? 'person' : 'sparkles'}
              size={26}
              color={tone.fg}
            />
          </View>
        )}

        <View style={styles.texts}>
          <AppText variant="h3" numberOfLines={1}>
            {title}
          </AppText>
          <AppText variant="caption" numberOfLines={1}>
            {subtitle}
          </AppText>
        </View>

        {result && showSimilarity ? (
          <Chip label={`${percent}%`} tone={mode === 'match' ? 'mint' : 'peach'} />
        ) : null}
        {pressable ? <Ionicons name="chevron-forward" size={20} color={colors.muted} /> : null}
      </View>

      {result ? (
        <View style={{ marginTop: 14 }}>
          <SimilarityBar value={result.similarity} threshold={threshold} color={tone.solid} />
        </View>
      ) : null}
    </>
  );

  return (
    <Animated.View style={[styles.card, { transform: [{ translateY: lift }] }]}>
      {pressable ? (
        <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
          {content}
        </Pressable>
      ) : (
        content
      )}
    </Animated.View>
  );
}

// Полоска сходства с отметкой порога — наглядно видно, почему «найден» или «нет».
function SimilarityBar({ value, threshold, color }: { value: number; threshold: number; color: string }) {
  return (
    <View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.min(1, value) * 100}%`, backgroundColor: color }]} />
        <View style={[styles.tick, { left: `${threshold * 100}%` }]} />
      </View>
      <AppText variant="caption" style={{ textAlign: 'right', marginTop: 4 }}>
        Порог {Math.round(threshold * 100)}%
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 14,
    ...shadow.float,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bubble: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  texts: { flex: 1 },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.line,
    justifyContent: 'center',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 4 },
  tick: {
    position: 'absolute',
    width: 3,
    height: 16,
    marginLeft: -1,
    borderRadius: 2,
    backgroundColor: colors.ink,
    opacity: 0.55,
  },
});
