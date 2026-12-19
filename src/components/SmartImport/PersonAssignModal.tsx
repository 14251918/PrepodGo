import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Teacher } from '../../domain/Teacher';
import type { Reference } from '../../vision/FaceMatcher';
import type { CandidateHint, ClusteredFace } from '../../vision/photoClustering';
import {
  collectTopDepartments,
  rankOtherUnknownsForFaces,
  rankTeachersForFaces,
} from '../../vision/photoClustering';
import { photoDataUri } from '../../vision/autoFacePhoto';
import { AppText, Avatar, Button, Card, Chip, IconButton, TextField } from '../Common';
import { colors, fonts, radius, tones } from '../../theme';
import { MAX_PHOTOS } from '../../utils/slots';

export type AssignDecision =
  | { type: 'pending' }
  | { type: 'create'; fullName: string; department: string; description: string }
  | { type: 'existing'; teacherId: string }
  | { type: 'skip' };

export type OtherUnknownOption = {
  id: string;
  label: string;
  faces: ClusteredFace[];
};

type Mode = 'create' | 'existing' | 'merge';

type Props = {
  visible: boolean;
  cardId: string | null;
  faces: ClusteredFace[];
  selectedIds: ReadonlySet<string>;
  decision: AssignDecision;
  nearMatch?: CandidateHint;
  wizard?: { stepIndex: number; totalSteps: number };
  teachers: Teacher[];
  refs: Reference[];
  usedSlotsByTeacherId: Map<string, number>;
  otherUnknowns: OtherUnknownOption[];
  onToggleFace: (faceId: string) => void;
  onSplitFace: (faceId: string) => void;
  onCreate: (input: { fullName: string; department: string; description: string }) => void;
  onAssignExisting: (teacherId: string) => void;
  onMergeInto: (targetUnknownId: string) => void;
  onSkip: () => void;
  onClose: () => void;
};

export function PersonAssignModal({
  visible,
  cardId,
  faces,
  selectedIds,
  decision,
  nearMatch,
  wizard,
  teachers,
  refs,
  usedSlotsByTeacherId,
  otherUnknowns,
  onToggleFace,
  onSplitFace,
  onCreate,
  onAssignExisting,
  onMergeInto,
  onSkip,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('create');
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('');
  const [description, setDescription] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible || !cardId) return;
    setQuery('');
    if (decision.type === 'create') {
      setMode('create');
      setFullName(decision.fullName);
      setDepartment(decision.department);
      setDescription(decision.description);
    } else if (decision.type === 'existing') {
      setMode('existing');
      setFullName('');
      setDepartment('');
      setDescription('');
    } else {
      setMode('create');
      setFullName('');
      setDepartment('');
      setDescription('');
    }
  }, [visible, cardId]);

  const activeFaces = useMemo(
    () => faces.filter((f) => selectedIds.has(f.id)),
    [faces, selectedIds]
  );

  const departments = useMemo(() => collectTopDepartments(teachers, 6), [teachers]);

  const teacherSims = useMemo(
    () =>
      rankTeachersForFaces(
        activeFaces.length > 0 ? activeFaces : faces,
        refs,
        teachers.map((t) => t.id)
      ),
    [activeFaces, faces, refs, teachers]
  );

  const filteredTeachers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? teachers.filter(
          (t) =>
            t.fullName.toLowerCase().includes(q) || t.department.toLowerCase().includes(q)
        )
      : teachers;
    return [...base].sort((a, b) => {
      const sa = teacherSims.get(a.id) ?? -1;
      const sb = teacherSims.get(b.id) ?? -1;
      const topA = sa >= 0.25 ? sa : -1;
      const topB = sb >= 0.25 ? sb : -1;
      if (topA !== topB) return topB - topA;
      return a.fullName.localeCompare(b.fullName, 'ru');
    });
  }, [teachers, query, teacherSims]);

  const rankedOthers = useMemo(() => {
    const ranked = rankOtherUnknownsForFaces(
      activeFaces.length > 0 ? activeFaces : faces,
      otherUnknowns
    );
    const byId = new Map(otherUnknowns.map((o) => [o.id, o]));
    return ranked
      .map((r) => ({ option: byId.get(r.id), similarity: r.similarity }))
      .filter((x): x is { option: OtherUnknownOption; similarity: number } => Boolean(x.option));
  }, [activeFaces, faces, otherUnknowns]);

  const nearTeacher = useMemo(
    () => (nearMatch ? teachers.find((t) => t.id === nearMatch.teacherId) : undefined),
    [nearMatch, teachers]
  );
  const nearTeacherFree = nearTeacher
    ? Math.max(0, MAX_PHOTOS - nearTeacher.photosCount - (usedSlotsByTeacherId.get(nearTeacher.id) ?? 0))
    : 0;

  const canSaveNew = fullName.trim().length > 0 && activeFaces.length > 0;
  const effectiveMode: Mode = mode === 'merge' && otherUnknowns.length === 0 ? 'create' : mode;
  const primaryTitle = wizard ? 'Сохранить и дальше' : 'Готово';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.root} behavior="padding">
        <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
          <IconButton icon="close" onPress={onClose} size={42} />
          <View style={styles.headerCenter}>
            <AppText variant="h2" center>
              Кто на фото?
            </AppText>
            {wizard ? (
              <AppText variant="caption" center>
                Человек {wizard.stepIndex + 1} из {wizard.totalSteps}
              </AppText>
            ) : null}
          </View>
          <Pressable onPress={onSkip} hitSlop={10} style={styles.skipTop}>
            <AppText variant="label" color={colors.muted}>
              Пропустить
            </AppText>
          </Pressable>
        </View>

        {wizard && wizard.totalSteps > 1 ? (
          <View style={styles.dots}>
            {Array.from({ length: Math.min(wizard.totalSteps, 12) }, (_, idx) => {
              const current = idx === Math.min(wizard.stepIndex, 11);
              const passed = idx < wizard.stepIndex;
              return (
                <View
                  key={`dot-${idx}`}
                  style={[
                    styles.dot,
                    passed ? { backgroundColor: tones.mint.solid } : null,
                    current ? { backgroundColor: colors.primary, flex: 1.8 } : null,
                  ]}
                />
              );
            })}
          </View>
        ) : null}

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {faces.length === 1 ? (
            <View style={styles.singlePreviewWrap}>
              <Image
                source={{ uri: photoDataUri(faces[0].thumb) }}
                style={styles.singlePreview}
                resizeMode="cover"
              />
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <AppText variant="caption" center>
                Выбрано {activeFaces.length} из {faces.length} фото. Нажмите, чтобы снять галочку.
              </AppText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.strip}
              >
                {faces.map((face) => {
                  const checked = selectedIds.has(face.id);
                  return (
                    <View key={face.id} style={styles.stripItem}>
                      <Pressable
                        onPress={() => onToggleFace(face.id)}
                        onLongPress={() => onSplitFace(face.id)}
                        style={({ pressed }) => [
                          styles.faceTile,
                          checked ? styles.faceTileChecked : styles.faceTileUnchecked,
                          { opacity: pressed ? 0.85 : 1 },
                        ]}
                      >
                        <Image
                          source={{ uri: photoDataUri(face.thumb) }}
                          style={[styles.faceImg, { opacity: checked ? 1 : 0.4 }]}
                          resizeMode="cover"
                        />
                        <View
                          pointerEvents="none"
                          style={[
                            styles.faceCheck,
                            { backgroundColor: checked ? tones.mint.solid : colors.scrim },
                          ]}
                        >
                          <Ionicons
                            name={checked ? 'checkmark' : 'close'}
                            size={14}
                            color={colors.white}
                          />
                        </View>
                      </Pressable>
                      <Pressable
                        onPress={() => onSplitFace(face.id)}
                        hitSlop={6}
                        style={styles.splitBtn}
                      >
                        <Ionicons name="cut-outline" size={12} color={colors.inkSoft} />
                        <AppText variant="caption" style={{ fontSize: 11, lineHeight: 14 }}>
                          Отделить
                        </AppText>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {nearTeacher && nearMatch ? (
            <Card style={styles.hintCard}>
              <Avatar
                id={nearTeacher.id}
                name={nearTeacher.fullName}
                uri={nearTeacher.avatar}
                size={44}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="label" color={tones.peach.fg}>
                  Похоже на {nearTeacher.fullName} ({Math.round(nearMatch.similarity * 100)}%)?
                </AppText>
                <AppText variant="caption" numberOfLines={1}>
                  {nearTeacherFree > 0
                    ? `Свободно ячеек: ${nearTeacherFree}`
                    : 'В карточке уже лимит фото'}
                </AppText>
              </View>
              {nearTeacherFree > 0 ? (
                <Pressable
                  onPress={() => onAssignExisting(nearTeacher.id)}
                  style={styles.hintBtn}
                >
                  <AppText variant="label" color={tones.mint.fg}>
                    Привязать
                  </AppText>
                </Pressable>
              ) : null}
            </Card>
          ) : null}

          <View style={styles.tabs}>
            <TabPill
              label="Новый"
              icon="person-add-outline"
              active={effectiveMode === 'create'}
              onPress={() => setMode('create')}
            />
            <TabPill
              label="В базу"
              icon="people-outline"
              active={effectiveMode === 'existing'}
              onPress={() => setMode('existing')}
            />
            {otherUnknowns.length > 0 ? (
              <TabPill
                label="Объединить"
                icon="git-merge-outline"
                active={effectiveMode === 'merge'}
                onPress={() => setMode('merge')}
              />
            ) : null}
          </View>

          {effectiveMode === 'create' ? (
            <Card style={{ gap: 14 }}>
              <TextField
                label="ФИО"
                value={fullName}
                onChangeText={setFullName}
                placeholder="Иванова Мария Сергеевна"
              />
              <View style={{ gap: 8 }}>
                <TextField
                  label="Кафедра"
                  value={department}
                  onChangeText={setDepartment}
                  placeholder="Кафедра высшей математики"
                />
                {departments.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {departments.map((dep) => {
                      const active = department.trim().toLowerCase() === dep.toLowerCase();
                      return (
                        <Pressable key={dep} onPress={() => setDepartment(dep)}>
                          <Chip label={dep} tone={active ? 'mint' : 'neutral'} />
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}
              </View>
              <TextField
                label="Заметка"
                value={description}
                onChangeText={setDescription}
                placeholder="Необязательно"
                multiline
              />
            </Card>
          ) : effectiveMode === 'existing' ? (
            <View style={{ gap: 10 }}>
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

              {filteredTeachers.length === 0 ? (
                <AppText variant="body" center style={{ marginVertical: 20 }}>
                  Никого не нашлось
                </AppText>
              ) : (
                filteredTeachers.map((item) => {
                  const free = Math.max(
                    0,
                    MAX_PHOTOS - item.photosCount - (usedSlotsByTeacherId.get(item.id) ?? 0)
                  );
                  const sim = teacherSims.get(item.id);
                  const showSim = sim !== undefined && sim >= 0.25;
                  const disabled = free === 0;
                  return (
                    <Pressable
                      key={item.id}
                      disabled={disabled}
                      onPress={() => onAssignExisting(item.id)}
                      style={({ pressed }) => [
                        styles.pickRow,
                        { opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
                      ]}
                    >
                      <Avatar id={item.id} name={item.fullName} uri={item.avatar} size={46} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <AppText variant="h3" numberOfLines={1}>
                          {item.fullName}
                        </AppText>
                        <AppText variant="caption" numberOfLines={1}>
                          {item.department || 'Кафедра не указана'}
                        </AppText>
                        <View style={styles.badgeRow}>
                          {showSim ? (
                            <Chip
                              label={`${Math.round(sim * 100)}%`}
                              tone={sim >= 0.4 ? 'mint' : 'peach'}
                            />
                          ) : null}
                          <Chip
                            label={disabled ? `лимит ${MAX_PHOTOS}/${MAX_PHOTOS}` : `свободно ${free}`}
                            tone={disabled ? 'neutral' : 'lilac'}
                          />
                        </View>
                      </View>
                      {!disabled ? (
                        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              <AppText variant="caption">
                Если на этих фото тот же человек, что и в другой группе ниже, объедините их:
              </AppText>
              {rankedOthers.map(({ option, similarity }) => {
                const cover = option.faces[0];
                return (
                  <Pressable
                    key={option.id}
                    onPress={() => onMergeInto(option.id)}
                    style={({ pressed }) => [
                      styles.pickRow,
                      { opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    {cover ? (
                      <Image
                        source={{ uri: photoDataUri(cover.thumb) }}
                        style={styles.mergeThumb}
                        resizeMode="cover"
                      />
                    ) : null}
                    <View style={{ flex: 1, gap: 2 }}>
                      <AppText variant="h3" numberOfLines={1}>
                        {option.label}
                      </AppText>
                      <View style={styles.badgeRow}>
                        <Chip label={`${option.faces.length} фото`} tone="lilac" />
                        {similarity >= 0.2 ? (
                          <Chip
                            label={`${Math.round(similarity * 100)}%`}
                            tone={similarity >= 0.4 ? 'mint' : 'neutral'}
                          />
                        ) : null}
                      </View>
                    </View>
                    <Ionicons name="git-merge-outline" size={20} color={colors.primary} />
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
          {effectiveMode === 'create' ? (
            <Button
              title={primaryTitle}
              icon={wizard ? 'arrow-forward' : 'checkmark'}
              disabled={!canSaveNew}
              onPress={() =>
                onCreate({
                  fullName: fullName.trim(),
                  department: department.trim(),
                  description: description.trim(),
                })
              }
            />
          ) : null}
          <Button
            title="Пропустить этого человека"
            variant="ghost"
            onPress={onSkip}
            style={{ height: 44 }}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function TabPill({
  label,
  icon,
  active,
  onPress,
}: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.tabPill,
        active ? { backgroundColor: colors.primarySoft, borderColor: colors.primary } : null,
      ]}
    >
      <Ionicons name={icon} size={16} color={active ? colors.primary : colors.muted} />
      <AppText variant="label" color={active ? colors.primary : colors.inkSoft} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  headerCenter: { flex: 1 },
  skipTop: { width: 84, alignItems: 'flex-end', justifyContent: 'center' },
  dots: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  dot: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
  },
  scroll: { paddingHorizontal: 16, paddingTop: 8, gap: 16 },
  singlePreviewWrap: { alignItems: 'center', paddingVertical: 4 },
  singlePreview: {
    width: 160,
    height: 160,
    borderRadius: radius.xl,
    backgroundColor: tones.lilac.bg,
    borderWidth: 2,
    borderColor: colors.line,
  },
  strip: { gap: 10, paddingHorizontal: 4 },
  stripItem: { alignItems: 'center', gap: 6 },
  faceTile: {
    width: 100,
    height: 100,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: tones.lilac.bg,
    borderWidth: 2,
  },
  faceTileChecked: { borderColor: tones.mint.solid },
  faceTileUnchecked: { borderColor: colors.line },
  faceImg: { width: '100%', height: '100%' },
  faceCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  hintCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    backgroundColor: tones.peach.bg,
    borderColor: 'rgba(255, 138, 91, 0.35)',
  },
  hintBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: tones.mint.bg,
  },
  tabs: { flexDirection: 'row', gap: 8 },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 8,
  },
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
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  mergeThumb: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: tones.lilac.bg,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: 4,
  },
});
