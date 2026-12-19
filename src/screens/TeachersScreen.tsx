import React, { useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppData } from '../app/providers/AppDataProvider';
import { useNav, useTabBarInset } from '../app/navigation/Navigation';
import type { Teacher } from '../domain/Teacher';
import { AppText, Avatar, Button, Chip, IconButton } from '../components/Common';
import { ActionSheet } from '../components/ActionSheet/ActionSheet';
import type { SheetAction } from '../components/ActionSheet/ActionSheet';
import { colors, fonts, gradients, radius, shadow, tones } from '../theme';

export default function TeachersScreen() {
  const insets = useSafeAreaInsets();
  const bottomInset = useTabBarInset();
  const { teachers, importSeed, removeTeachers, exportTeachers } = useAppData();
  const { push, setBackGuard } = useNav();
  const [query, setQuery] = useState('');
  const [loadingSeed, setLoadingSeed] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Режим выбора включается долгим нажатием; пока что-то выбрано, он активен.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const selecting = selected.size > 0;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter(
      (t) => t.fullName.toLowerCase().includes(q) || t.department.toLowerCase().includes(q)
    );
  }, [teachers, query]);

  // Выбранные, которых больше нет в списке (например, после удаления), в счет не идут.
  const selectedIds = useMemo(
    () => teachers.filter((t) => selected.has(t.id)).map((t) => t.id),
    [teachers, selected]
  );
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((t) => selected.has(t.id));

  // Кнопка «Назад» в режиме выбора снимает выбор, а не уходит с вкладки.
  useEffect(() => {
    if (!selecting) return;
    setBackGuard(() => {
      setSelected(new Set());
      return true;
    });
    return () => setBackGuard(null);
  }, [selecting, setBackGuard]);

  const openForm = () => push({ name: 'TeacherForm' });

  const pickAndSmartImport = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 30,
        quality: 1,
      });
      if (result.canceled || result.assets.length === 0) return;
      push({
        name: 'SmartImport',
        assets: result.assets.slice(0, 30).map((a) => ({ uri: a.uri })),
      });
    } catch (error) {
      Alert.alert(
        'Ошибка',
        error instanceof Error ? error.message : 'Не удалось открыть галерею.'
      );
    }
  };

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => setSelected(new Set());

  const runExportSelected = async (mode: 'save' | 'share') => {
    const ids = selectedIds;
    if (ids.length === 0 || exporting) return;
    setExporting(true);
    try {
      const res = await exportTeachers(ids, mode);
      if (!res) return;
      clearSelection();
      if (mode === 'save' && res.fileName) {
        Alert.alert(
          'Файл сохранен',
          `Сохранено преподавателей: ${res.count}\nФайл: ${res.fileName}`
        );
      }
    } catch (error) {
      Alert.alert(
        'Экспорт не удался',
        error instanceof Error ? error.message : 'Неизвестная ошибка'
      );
    } finally {
      setExporting(false);
    }
  };

  const confirmDelete = () => {
    const ids = selectedIds;
    if (ids.length === 0) return;
    Alert.alert(
      ids.length === 1 ? 'Удалить преподавателя?' : `Удалить преподавателей: ${ids.length}?`,
      'Фото и эталоны лиц будут удалены с этого телефона. Это нельзя отменить.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => {
            removeTeachers(ids)
              .then(clearSelection)
              .catch((error) => {
                console.warn('TeachersScreen: не удалось удалить', error);
                Alert.alert('Не удалось удалить', 'Ничего не изменено. Попробуйте еще раз.');
              });
          },
        },
      ]
    );
  };

  const menuActions = (): SheetAction[] => [
    allFilteredSelected
      ? { label: 'Снять выделение', icon: 'close-circle-outline', onPress: clearSelection }
      : {
          label: `Выделить все (${filtered.length})`,
          icon: 'checkmark-done-outline',
          onPress: () => setSelected(new Set(filtered.map((t) => t.id))),
        },
    {
      label: `Сохранить в файл (${selectedIds.length})`,
      icon: 'download-outline',
      onPress: () => void runExportSelected('save'),
    },
    {
      label: `Поделиться файлом (${selectedIds.length})`,
      icon: 'share-outline',
      onPress: () => void runExportSelected('share'),
    },
    {
      label: `Удалить выделенных (${selectedIds.length})`,
      icon: 'trash-outline',
      destructive: true,
      onPress: confirmDelete,
    },
  ];

  const handleRestore = async () => {
    setLoadingSeed(true);
    try {
      const result = await importSeed();
      Alert.alert(
        'Встроенная база загружена',
        `Добавлено: ${result.added}\nУже были в списке: ${result.skipped}\nБез подходящего фото: ${result.withoutPhoto}`
      );
    } catch (error) {
      Alert.alert('Загрузка не удалась', error instanceof Error ? error.message : 'Неизвестная ошибка');
    } finally {
      setLoadingSeed(false);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      {selecting ? (
        <View style={styles.header}>
          <IconButton icon="close" onPress={clearSelection} size={42} />
          <AppText variant="h2">
            {exporting ? 'Готовлю файл…' : `Выбрано: ${selectedIds.length}`}
          </AppText>
          <IconButton icon="ellipsis-vertical" onPress={() => setMenuOpen(true)} size={42} />
        </View>
      ) : (
        <View style={styles.header}>
          <AppText variant="title">Преподаватели</AppText>
          <Chip label={String(teachers.length)} tone="lilac" icon="people" />
        </View>
      )}

      {teachers.length > 0 ? (
        <View style={styles.search}>
          <Ionicons name="search" size={20} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Поиск по ФИО или кафедре"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={10}>
              <Ionicons name="close-circle" size={20} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {teachers.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.blobs}>
            <View style={[styles.blob, { backgroundColor: tones.pink.bg, left: 6, top: 18 }]} />
            <View style={[styles.blob, { backgroundColor: tones.sky.bg, right: 6, top: 30 }]} />
            <View style={[styles.blobMain, { backgroundColor: tones.lilac.bg }]}>
              <Ionicons name="school" size={52} color={tones.lilac.fg} />
            </View>
          </View>
          <AppText variant="h2" center style={{ marginTop: 20 }}>
            Список пуст
          </AppText>
          <AppText variant="body" center style={{ marginTop: 6, marginBottom: 24 }}>
            Можно загрузить встроенную базу преподавателей кафедры (она вшита в приложение) или
            добавить кого-то вручную.
          </AppText>
          <Button
            title={loadingSeed ? 'Загрузка…' : 'Загрузить встроенную базу'}
            icon="cloud-download-outline"
            loading={loadingSeed}
            onPress={() => void handleRestore()}
          />
          <Button
            title="Загрузить фото из галереи"
            variant="soft"
            icon="images-outline"
            style={{ marginTop: 12 }}
            onPress={() => void pickAndSmartImport()}
          />
          <Button
            title="Добавить вручную"
            variant="ghost"
            icon="add"
            style={{ marginTop: 6 }}
            onPress={openForm}
          />
        </View>
      ) : (
        <FlatList
          data={filtered}
          extraData={selected}
          keyExtractor={(t) => t.id}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: bottomInset + 72, gap: 12 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={10}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews
          ListHeaderComponent={
            !selecting && !query.trim() ? (
              <Pressable
                onPress={() => void pickAndSmartImport()}
                style={({ pressed }) => [
                  styles.importBannerWrap,
                  { transform: [{ scale: pressed ? 0.985 : 1 }] },
                ]}
              >
                <LinearGradient
                  colors={gradients.candy}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.importBanner}
                >
                  <View style={styles.importIcon}>
                    <Ionicons name="images" size={24} color={tones.lilac.fg} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="h3">Добавить фото из галереи</AppText>
                    <AppText variant="caption">
                      Выберите 1-30 снимков - лица сами разберутся по группам
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={colors.inkSoft} />
                </LinearGradient>
              </Pressable>
            ) : null
          }
          renderItem={({ item }) => (
            <TeacherRow
              teacher={item}
              selecting={selecting}
              checked={selected.has(item.id)}
              onPress={() =>
                selecting ? toggle(item.id) : push({ name: 'TeacherDetails', teacherId: item.id })
              }
              onLongPress={() => toggle(item.id)}
            />
          )}
          ListEmptyComponent={
            <AppText variant="body" center style={{ marginTop: 40 }}>
              Ничего не нашлось
            </AppText>
          }
        />
      )}

      {teachers.length > 0 && !selecting ? (
        <Button
          title="Добавить"
          icon="add"
          onPress={openForm}
          style={[styles.fab, { bottom: bottomInset - 4 }]}
        />
      ) : null}

      <ActionSheet
        visible={menuOpen}
        title={`Выбрано: ${selectedIds.length}`}
        actions={menuActions()}
        onClose={() => setMenuOpen(false)}
      />
    </View>
  );
}

const TeacherRow = React.memo(function TeacherRow({
  teacher,
  selecting,
  checked,
  onPress,
  onLongPress,
}: {
  teacher: Teacher;
  selecting: boolean;
  checked: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.row,
        checked ? styles.rowChecked : null,
        { transform: [{ scale: pressed ? 0.98 : 1 }] },
      ]}
    >
      <Avatar id={teacher.id} name={teacher.fullName} uri={teacher.avatar} size={56} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="h3" numberOfLines={1}>
          {teacher.fullName}
        </AppText>
        <AppText variant="caption" numberOfLines={1}>
          {teacher.department || 'Кафедра не указана'}
        </AppText>
        <Chip
          label={`${teacher.photosCount} фото`}
          tone="neutral"
          icon="camera-outline"
          style={{ marginTop: 6 }}
        />
      </View>
      <View style={styles.trailing}>
        <Ionicons
          name="chevron-forward"
          size={20}
          color={colors.muted}
          style={{ opacity: selecting ? 0 : 1 }}
        />
        <View style={[StyleSheet.absoluteFill, styles.trailingCheck, { opacity: selecting ? 1 : 0 }]}>
          <Ionicons
            name={checked ? 'checkmark-circle' : 'ellipse-outline'}
            size={26}
            color={checked ? colors.primary : colors.muted}
          />
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 16, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    minHeight: 46,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16,
    paddingHorizontal: 16,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    ...shadow.card,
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
    gap: 14,
    padding: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    ...shadow.card,
  },
  rowChecked: { backgroundColor: colors.primarySoft },
  trailing: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  trailingCheck: { alignItems: 'center', justifyContent: 'center' },
  fab: { position: 'absolute', right: 16, paddingHorizontal: 22 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 120 },
  blobs: { width: 200, height: 150, alignItems: 'center', justifyContent: 'center' },
  blob: { position: 'absolute', width: 80, height: 80, borderRadius: 40 },
  blobMain: {
    width: 120,
    height: 120,
    borderRadius: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBannerWrap: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(154, 126, 255, 0.35)',
    ...shadow.card,
  },
  importBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
  },
  importIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: tones.lilac.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
