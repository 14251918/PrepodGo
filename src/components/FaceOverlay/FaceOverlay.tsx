import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RecognitionResult } from '../../domain/Recognition';
import type { Teacher } from '../../domain/Teacher';
import { fonts, tones } from '../../theme';
import { shortName } from '../../utils/format';
import { MAX_PHOTOS } from '../../utils/slots';

type Size = { w: number; h: number };

// Лица уже этой ширины (в пикселях экрана) получают компактную подпись: иначе подписи
// соседних лиц в группе налезают друг на друга. Подобрано на глаз.
const COMPACT_WIDTH = 110;

type Props = {
  results: RecognitionResult[];
  size: Size;
  teachersById: Map<string, Teacher>;
  showSimilarity: boolean;
  onPressTeacher?: (teacherId: string) => void;
  onAddPhoto?: (result: Extract<RecognitionResult, { status: 'match' }>) => void;
  enrollmentThreshold?: number;
  enrollmentBusy?: boolean;
};

export function FaceOverlay({ results, size, teachersById, showSimilarity, onPressTeacher, onAddPhoto, enrollmentThreshold = 0.6, enrollmentBusy }: Props) {
  if (size.w === 0 || size.h === 0) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {results.map((r) => (
        <FaceFrame
          key={r.face.id}
          result={r}
          size={size}
          teacher={r.status === 'match' ? teachersById.get(r.teacherId) : undefined}
          showSimilarity={showSimilarity}
          onPressTeacher={onPressTeacher}
          onAddPhoto={onAddPhoto}
          enrollmentThreshold={enrollmentThreshold}
          enrollmentBusy={enrollmentBusy}
        />
      ))}
    </View>
  );
}

function FaceFrame({
  result,
  size,
  teacher,
  showSimilarity,
  onPressTeacher,
  onAddPhoto,
  enrollmentThreshold = 0.6,
  enrollmentBusy,
}: {
  result: RecognitionResult;
  size: Size;
  teacher?: Teacher;
  showSimilarity: boolean;
  onPressTeacher?: (teacherId: string) => void;
  onAddPhoto?: (result: Extract<RecognitionResult, { status: 'match' }>) => void;
  enrollmentThreshold?: number;
  enrollmentBusy?: boolean;
}) {
  const { box } = result.face;
  const tx = box.x * size.w;
  const ty = box.y * size.h;
  const tw = box.width * size.w;
  const th = box.height * size.h;

  // Уголки, скругление и толщина линий зависят от размера лица: фиксированные 22 пикселя
  // у маленького лица сливались в сплошную «толстую» рамку.
  const minSide = Math.max(1, Math.min(tw, th));
  const cornerLen = Math.max(8, Math.min(22, minSide * 0.28));
  const cornerW = minSide < 70 ? 3 : 4;
  const frameRadius = Math.max(8, Math.min(24, minSide * 0.3));
  const cornerRadius = Math.max(6, frameRadius - 4);
  const compact = tw < COMPACT_WIDTH;

  const ax = useRef(new Animated.Value(tx)).current;
  const ay = useRef(new Animated.Value(ty)).current;
  const pop = useRef(new Animated.Value(0.9)).current;

  useEffect(() => {
    Animated.spring(pop, {
      toValue: 1,
      damping: 13,
      stiffness: 170,
      useNativeDriver: true,
    }).start();
  }, [pop]);

  useEffect(() => {
    const cfg = { duration: 100, easing: Easing.out(Easing.cubic), useNativeDriver: true };
    Animated.parallel([
      Animated.timing(ax, { toValue: tx, ...cfg }),
      Animated.timing(ay, { toValue: ty, ...cfg }),
    ]).start();
  }, [tx, ty, ax, ay]);

  const canAdd = result.status === 'match' && !!teacher && !!onAddPhoto && result.similarity >= enrollmentThreshold && teacher.photosCount < MAX_PHOTOS;
  const above = canAdd ? 80 : 42;
  const labelHeight = canAdd ? 78 : 40;
  const preferredY = ty >= above + 8 ? ty - above : ty + th + 10 + labelHeight <= size.h ? ty + th + 10 : Math.max(54, ty + 8);
  const pillOffset = Math.max(4, Math.min(preferredY, size.h - labelHeight - 4)) - ty;
  const pillX = Math.max(4, Math.min(tx, size.w - (canAdd ? 172 : 100)));
  const labelX = useMemo(() => ax.interpolate({ inputRange: [0, 1], outputRange: [pillX - tx, pillX - tx + 1] }), [ax, pillX, tx]);
  const pillY = useMemo(
    () => ay.interpolate({ inputRange: [0, 1], outputRange: [pillOffset, pillOffset + 1] }),
    [ay, pillOffset]
  );

  const pulse = useRef(new Animated.Value(1)).current;
  const isMatch = result.status === 'match';
  const isPending = result.status === 'pending';
  useEffect(() => {
    if (!isPending) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.85, duration: 850, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 850, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [isPending, pulse]);

  const tone = isMatch ? tones.mint : isPending ? tones.lilac : tones.peach;
  const percent = Math.round(result.similarity * 100);
  const name = isMatch
    ? teacher
      ? shortName(teacher.fullName)
      : 'Преподаватель'
    : isPending
      ? 'Определяю…'
      : 'Неизвестно';
  // Компактная подпись: у найденного только фамилия, у остальных лишь значок статуса.
  const label = compact
    ? isMatch && teacher
      ? teacher.fullName.trim().split(/\s+/)[0]
      : ''
    : showSimilarity && !isPending
      ? `${name} · ${percent}%`
      : name;
  const onPress = isMatch && teacher && onPressTeacher ? () => onPressTeacher(teacher.id) : undefined;

  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: tw,
          height: th,
          transform: [{ translateX: ax }, { translateY: ay }, { scale: pop }],
        }}
      >
        <Animated.View
          style={[
            styles.frame,
            {
              borderColor: `${tone.solid}77`,
              backgroundColor: `${tone.solid}1A`,
              borderRadius: frameRadius,
              opacity: pulse,
            },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.tl,
            { borderColor: tone.solid, width: cornerLen, height: cornerLen },
            { borderTopWidth: cornerW, borderLeftWidth: cornerW, borderTopLeftRadius: cornerRadius },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.tr,
            { borderColor: tone.solid, width: cornerLen, height: cornerLen },
            { borderTopWidth: cornerW, borderRightWidth: cornerW, borderTopRightRadius: cornerRadius },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.bl,
            { borderColor: tone.solid, width: cornerLen, height: cornerLen },
            { borderBottomWidth: cornerW, borderLeftWidth: cornerW, borderBottomLeftRadius: cornerRadius },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.br,
            { borderColor: tone.solid, width: cornerLen, height: cornerLen },
            { borderBottomWidth: cornerW, borderRightWidth: cornerW, borderBottomRightRadius: cornerRadius },
          ]}
        />
      </Animated.View>

      <Animated.View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          maxWidth: size.w - 16,
          transform: [{ translateX: labelX }, { translateY: pillY }],
        }}
      >
        {canAdd && result.status === 'match' && onAddPhoto ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Добавить фото в базу"
            disabled={enrollmentBusy} onPress={() => onAddPhoto(result)}
            style={[styles.pill, { backgroundColor: tones.mint.bg, borderColor: tones.mint.solid, marginBottom: 4, opacity: enrollmentBusy ? 0.6 : 1 }]}>
            <Ionicons name="add-circle" size={17} color={tones.mint.fg} />
            <Text style={[styles.pillText, { color: tones.mint.fg }]}>Добавить фото</Text>
          </Pressable>
        ) : null}
        <Pressable
          disabled={!onPress}
          onPress={onPress}
          hitSlop={8}
          style={[
            styles.pill,
            { backgroundColor: tone.bg, borderColor: `${tone.solid}55` },
            compact && !label ? { paddingHorizontal: 6 } : null,
          ]}
        >
          <Ionicons
            name={isMatch ? 'checkmark-circle' : isPending ? 'scan-outline' : 'help-circle'}
            size={15}
            color={tone.fg}
          />
          {label ? (
            <Text style={[styles.pillText, { color: tone.fg }]} numberOfLines={1}>
              {label}
            </Text>
          ) : null}
          {onPress && !compact ? <Ionicons name="chevron-forward" size={14} color={tone.fg} /> : null}
        </Pressable>
      </Animated.View>
    </>
  );
}

const C = 22;
const B = 4;

const styles = StyleSheet.create({
  frame: {
    ...StyleSheet.absoluteFill,
    borderWidth: 1.5,
    borderRadius: 24,
  },
  corner: {
    position: 'absolute',
    width: C,
    height: C,
  },
  tl: { top: 0, left: 0, borderTopWidth: B, borderLeftWidth: B, borderTopLeftRadius: 20 },
  tr: { top: 0, right: 0, borderTopWidth: B, borderRightWidth: B, borderTopRightRadius: 20 },
  bl: { bottom: 0, left: 0, borderBottomWidth: B, borderLeftWidth: B, borderBottomLeftRadius: 20 },
  br: { bottom: 0, right: 0, borderBottomWidth: B, borderRightWidth: B, borderBottomRightRadius: 20 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: { fontFamily: fonts.bold, fontSize: 13, flexShrink: 1 },
});
