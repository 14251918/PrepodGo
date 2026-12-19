import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppData } from '../app/providers/AppDataProvider';
import { useNav } from '../app/navigation/Navigation';
import type { FaceEmbedding } from '../domain/Recognition';
import type { PhotoDraft } from '../domain/Teacher';
import { faceDetector, faceEmbedder } from '../vision';
import { FAIL_TEXT } from '../vision/FaceEmbedder';
import { STORE_SIZE, toEmbedderInput } from '../vision/imageSizes';
import { squareAround } from '../vision/FaceDetector';
import type { DetectedFaceInfo, FaceRect } from '../vision/FaceDetector';
import { verifyEnrollmentPhoto } from '../vision/enrollment';
import { photoRepository } from '../storage/PhotoRepository';
import { autoFacePhoto } from '../vision/autoFacePhoto';
import { galleryWarning } from '../vision/photoEnrollmentPolicy';
import { collectTopDepartments } from '../vision/photoClustering';
import {
  AppText,
  Button,
  Card,
  Chip,
  IconButton,
  StatusBarScrim,
  TextField,
} from '../components/Common';
import { ActionSheet } from '../components/ActionSheet/ActionSheet';
import type { SheetAction } from '../components/ActionSheet/ActionSheet';
import { GuidedEnrollmentModal, type GuidedCapture } from '../components/GuidedEnrollmentModal/GuidedEnrollmentModal';
import { GUIDED_COUNT } from '../vision/guidedEnrollment';
import { FaceCaptureModal } from '../components/FaceCaptureModal/FaceCaptureModal';
import { PhotoCropModal } from '../components/PhotoCropModal/PhotoCropModal';
import type { PreparedPhoto } from '../components/PhotoCropModal/PhotoCropModal';
import { colors, radius, tones } from '../theme';
import { MAX_PHOTOS, countFilled, firstFreeFrom, visibleCellCount } from '../utils/slots';

const PREPARE_WIDTH = 1280;
const DETECT_WIDTH = 800;
const labelFor = (index: number) => (index === 0 ? 'Главное' : `Фото ${index + 1}`);

const dataUri = (base64: string) => `data:image/jpeg;base64,${base64}`;

type Slot = {
  id?: string;
  image: string;
  embedding: FaceEmbedding | null;
  changed: boolean;
  source?: PreparedPhoto;
};

type Capture = {
  thumb: string;
  embedding: FaceEmbedding;
  source?: PreparedPhoto;
};

type QueueItem = { photo: PreparedPhoto; slot?: number; guess?: boolean };

type Prepared = { photo: PreparedPhoto; guess: boolean };

type Sheet = { kind: 'add' | 'manage'; slot: number } | null;

const emptySlots = (): (Slot | null)[] => Array.from({ length: MAX_PHOTOS }, () => null);

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

async function findFace(base64: string): Promise<DetectedFaceInfo | null> {
  if (!faceDetector.isReal) return null;
  await yieldToUi();
  try {
    return await faceDetector.detect(base64);
  } catch (error) {
    console.warn('Детектор лиц не сработал', error);
    return null;
  }
}

async function prepare(uri: string): Promise<Prepared> {
  const norm = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: PREPARE_WIDTH } }], {
    format: ImageManipulator.SaveFormat.JPEG,
    compress: 0.9,
  });

  let face: DetectedFaceInfo | null = null;
  if (faceDetector.isReal) {
    const small = await ImageManipulator.manipulateAsync(
      norm.uri,
      norm.width > DETECT_WIDTH ? [{ resize: { width: DETECT_WIDTH } }] : [],
      { format: ImageManipulator.SaveFormat.JPEG, compress: 0.85, base64: true }
    );
    if (small.base64) {
      const found = await findFace(small.base64);
      if (found) {
        const k = norm.width / small.width;
        face = { ...found, x: found.x * k, y: found.y * k, w: found.w * k, h: found.h * k };
      }
    }
  }

  const side = Math.round(Math.min(norm.width, norm.height) * 0.5);
  const rect: FaceRect = face
    ? squareAround(face, norm.width, norm.height)
    : {
        x: Math.round((norm.width - side) / 2),
        y: Math.round((norm.height - side) / 2),
        size: side,
      };
  return { photo: { uri: norm.uri, width: norm.width, height: norm.height, rect }, guess: !face };
}

async function prepareFromImage(base64: string): Promise<Prepared> {
  const uri = dataUri(base64);
  const probe = await ImageManipulator.manipulateAsync(uri, [], {
    format: ImageManipulator.SaveFormat.JPEG,
  });
  const face = await findFace(base64);
  const side = Math.round(Math.min(probe.width, probe.height) * 0.8);
  const rect: FaceRect = face
    ? squareAround(face, probe.width, probe.height)
    : {
        x: Math.round((probe.width - side) / 2),
        y: Math.round((probe.height - side) / 2),
        size: side,
      };
  return { photo: { uri, width: probe.width, height: probe.height, rect }, guess: !face };
}

async function cropAndEmbed(photo: PreparedPhoto, rect: FaceRect): Promise<Capture> {
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const side = Math.max(16, Math.min(Math.round(rect.size), photo.width - x, photo.height - y));

  const out = await ImageManipulator.manipulateAsync(
    photo.uri,
    [
      { crop: { originX: x, originY: y, width: side, height: side } },
      { resize: { width: STORE_SIZE, height: STORE_SIZE } },
    ],
    { format: ImageManipulator.SaveFormat.JPEG, compress: 0.9, base64: true }
  );
  if (!out.base64) throw new Error('Не удалось прочитать фото');

  const check = await verifyEnrollmentPhoto(out.base64, STORE_SIZE);
  if (!check.ok) throw new Error(check.message);

  const result = await faceEmbedder.embed(await toEmbedderInput(out.base64));
  if (!result.ok) throw new Error(FAIL_TEXT[result.reason]);

  return {
    thumb: out.base64,
    embedding: result.embedding,
    source: { ...photo, rect: { x, y, size: side } },
  };
}

export default function TeacherFormScreen({ teacherId }: { teacherId?: string }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { teachers, settings, addTeacher, updateTeacher, saveGuidedFrame } = useAppData();
  const { pop, setBackGuard } = useNav();

  const [savedTeacherId, setSavedTeacherId] = useState(teacherId);
  const savedTeacherIdRef = useRef(teacherId);
  const teacher = savedTeacherId ? teachers.find((item) => item.id === savedTeacherId) : undefined;
  const editing = Boolean(savedTeacherId);

  const [fullName, setFullName] = useState(teacher?.fullName ?? '');
  const [department, setDepartment] = useState(teacher?.department ?? '');
  const [description, setDescription] = useState(teacher?.description ?? '');

  const [slots, setSlots] = useState<(Slot | null)[]>(emptySlots);
  const slotsRef = useRef<(Slot | null)[]>(slots);
  const cursorRef = useRef(0);
  const loadedIdsRef = useRef<string[]>([]);

  const [loadingPhotos, setLoadingPhotos] = useState(Boolean(teacherId));
  const [sheet, setSheet] = useState<Sheet>(null);
  const [guidedCount, setGuidedCount] = useState(0);
  const [cameraSlot, setCameraSlot] = useState<number | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueDone, setQueueDone] = useState(0);
  const [queueTotal, setQueueTotal] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const autoBusy = useRef(false);
  const [autoProgress, setAutoProgress] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [saving, setSaving] = useState(false);

  const commit = (next: (Slot | null)[]) => {
    slotsRef.current = next;
    setSlots(next);
  };

  useEffect(() => {
    if (!teacherId) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await photoRepository.listByTeacher(teacherId);
        if (cancelled) return;
        const next = emptySlots();
        for (const r of rows) {
          if (r.slot >= 0 && r.slot < MAX_PHOTOS) {
            next[r.slot] = { id: r.id, image: r.image, embedding: null, changed: false };
          }
        }
        loadedIdsRef.current = rows.map((r) => r.id);
        commit(next);
      } catch (error) {
        console.warn('TeacherFormScreen: не удалось загрузить фото', error);
        if (!cancelled) Alert.alert('Не удалось загрузить фото', 'Закройте форму и откройте снова.');
      } finally {
        if (!cancelled) setLoadingPhotos(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [teacherId]);

  const filled = countFilled(slots);
  const canSave =
    fullName.trim().length > 0 && filled > 0 && !saving && !preparing && !applying && !loadingPhotos;

  const dirty =
    !saving &&
    (fullName !== (teacher?.fullName ?? '') ||
      department !== (teacher?.department ?? '') ||
      description !== (teacher?.description ?? '') ||
      slots.some((s) => s?.changed) ||
      loadedIdsRef.current.some((id) => !slots.some((s) => s?.id === id)));
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const confirmExit = useCallback(() => {
    Alert.alert('Выйти без сохранения?', 'Несохраненные изменения будут потеряны. Уже сохраненные кадры сканирования останутся в базе.', [
      { text: 'Остаться', style: 'cancel' },
      { text: 'Выйти', style: 'destructive', onPress: pop },
    ]);
  }, [pop]);

  useEffect(() => {
    setBackGuard(() => {
      if (autoBusy.current) return true;
      if (!dirtyRef.current) return false;
      confirmExit();
      return true;
    });
    return () => setBackGuard(null);
  }, [setBackGuard, confirmExit]);

  const requestExit = () => {
    if (autoBusy.current) return;
    if (dirtyRef.current) confirmExit();
    else pop();
  };

  const tileSize = Math.floor((width - 32 - 20) / 3);
  const cellCount = visibleCellCount(slots, 3);
  const departmentSuggestions = React.useMemo(() => {
    const all = collectTopDepartments(teachers, 8);
    const q = department.trim().toLowerCase();
    if (!q) return all.slice(0, 6);
    return all.filter((d) => d.toLowerCase().includes(q) && d.toLowerCase() !== q).slice(0, 6);
  }, [teachers, department]);

  const startQueue = (items: QueueItem[]) => {
    setQueue(items);
    setQueueDone(0);
    setQueueTotal(items.length);
  };

  const advanceQueue = () => {
    setQueue((q) => q.slice(1));
    setQueueDone((d) => d + 1);
  };

  const place = (slot: number, capture: Capture) => {
    const prev = slotsRef.current[slot];
    const next = [...slotsRef.current];
    next[slot] = {
      id: prev?.id,
      image: capture.thumb,
      embedding: capture.embedding,
      changed: true,
      source: capture.source,
    };
    commit(next);
  };

  const pickFromGallery = async (startSlot: number, replace: boolean) => {
    const free = slotsRef.current.filter((s) => s === null).length;
    if (!replace && free === 0) {
      Alert.alert('Достаточно фото', `Можно добавить не больше ${MAX_PHOTOS} фото.`);
      return;
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: !replace,
        ...(replace ? {} : { selectionLimit: free }),
        quality: 1,
      });
      if (result.canceled || result.assets.length === 0) return;

      setPreparing(true);
      const items: QueueItem[] = [];
      for (const asset of result.assets) {
        try {
          const prepared = await prepare(asset.uri);
          items.push({
            photo: prepared.photo,
            guess: prepared.guess,
            slot: replace ? startSlot : undefined,
          });
        } catch (error) {
          console.warn('Не удалось подготовить фото', error);
        }
      }
      if (items.length === 0) {
        Alert.alert('Не удалось открыть фото', 'Попробуйте выбрать другие снимки.');
        return;
      }
      cursorRef.current = startSlot;
      startQueue(items);
    } catch (error) {
      console.warn('TeacherFormScreen.pickFromGallery failed', error);
      Alert.alert('Ошибка', error instanceof Error ? error.message : 'Не удалось открыть галерею');
    } finally {
      setPreparing(false);
    }
  };

  const confirmPhotoIdentity = async (capture: Capture): Promise<boolean> => {
    const refs = await photoRepository.listReferences(capture.embedding.modelVersion);
    const id = savedTeacherIdRef.current;
    const draftId = id ?? '__new_teacher_draft__';
    // Учитываем уже выбранные фото текущей формы, еще не записанные в SQLite.
    const drafts = slotsRef.current.flatMap((s) =>
      s?.embedding && s.embedding.modelVersion === capture.embedding.modelVersion
        ? [{ teacherId: draftId, vector: s.embedding.vector }]
        : []
    );
    const warning = galleryWarning(
      capture.embedding.vector,
      [...refs, ...drafts],
      id ? draftId : drafts.length > 0 ? draftId : undefined,
      settings.threshold
    );
    if (!warning) return true;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    let message: string;
    if (warning.kind === 'other') {
      const other = teachers.find((t) => t.id === warning.best.teacherId);
      message = `Это лицо похоже на уже существующую карточку: ${other?.fullName ?? 'другой преподаватель'} (${pct(warning.best.similarity)}).`;
    } else {
      message = `Фото слабо похоже на уже добавленные снимки этой карточки (${warning.target ? pct(warning.target.similarity) : 'нет сходства'}).`;
    }
    return new Promise<boolean>((resolve) =>
      Alert.alert(
        'Проверьте личность на фото',
        `${message}\n\nВсе равно добавить в карточку «${fullName.trim() || 'новый преподаватель'}»?`,
        [
          { text: 'Пропустить', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Все равно добавить', style: 'destructive', onPress: () => resolve(true) },
        ],
        { cancelable: false }
      )
    );
  };

  const importAutoPhotos = async (startSlot = 0) => {
    if (autoBusy.current) return;
    const free = MAX_PHOTOS - countFilled(slotsRef.current);
    if (free <= 0) {
      Alert.alert('Достаточно фото', `Можно добавить не больше ${MAX_PHOTOS} фото.`);
      return;
    }
    autoBusy.current = true;
    setPreparing(true);
    let added = 0;
    let skipped = 0;
    const errors: string[] = [];
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: free,
        quality: 1,
      });
      if (result.canceled || result.assets.length === 0) return;
      const assets = result.assets.slice(0, free);
      let cursor = startSlot;
      for (let i = 0; i < assets.length; i += 1) {
        setAutoProgress(`Обработка ${i + 1} из ${assets.length} · добавлено ${added}`);
        try {
          const capture = await autoFacePhoto(assets[i].uri);
          if (slotsRef.current.some((s) => s?.image === capture.thumb)) {
            throw new Error('Этот снимок уже добавлен.');
          }
          if (!(await confirmPhotoIdentity(capture))) {
            skipped += 1;
            continue;
          }
          const slot = firstFreeFrom(slotsRef.current, cursor);
          if (slot < 0) break;
          place(slot, capture);
          cursor = slot + 1;
          added += 1;
        } catch (error) {
          skipped += 1;
          errors.push(
            `Фото ${i + 1}: ${error instanceof Error ? error.message : 'Не удалось обработать'}`
          );
        }
      }
      if (skipped > 0 || errors.length > 0) {
        Alert.alert(
          'Загрузка завершена',
          `Добавлено: ${added}. Пропущено: ${skipped}.` +
            (errors.length ? `\n\n${errors.slice(0, 5).join('\n')}` : '')
        );
      }
    } catch (error) {
      Alert.alert(
        'Ошибка загрузки',
        error instanceof Error ? error.message : 'Не удалось открыть галерею.'
      );
    } finally {
      autoBusy.current = false;
      setPreparing(false);
      setAutoProgress(null);
    }
  };

  const applyCrop = async (rect: FaceRect) => {
    const item = queue[0];
    if (!item || applying) return;
    setApplying(true);
    try {
      const capture = await cropAndEmbed(item.photo, rect);
      if (!(await confirmPhotoIdentity(capture))) { advanceQueue(); return; }

      let slot = item.slot;
      if (slot === undefined) {
        slot = firstFreeFrom(slotsRef.current, cursorRef.current);
        if (slot < 0) {
          Alert.alert('Нет свободных ячеек', `Можно добавить не больше ${MAX_PHOTOS} фото.`);
          setQueue([]);
          return;
        }
        cursorRef.current = slot + 1;
      }

      place(slot, capture);
      advanceQueue();
    } catch (error) {
      Alert.alert(
        'Фото не подошло',
        error instanceof Error ? error.message : 'Попробуйте еще раз.'
      );
    } finally {
      setApplying(false);
    }
  };

  const editFrame = async (slot: number) => {
    const current = slotsRef.current[slot];
    if (!current || preparing || applying) return;
    try {
      const prepared: Prepared = current.source
        ? { photo: current.source, guess: false }
        : await prepareFromImage(current.image);
      startQueue([{ photo: prepared.photo, guess: prepared.guess, slot }]);
    } catch (error) {
      console.warn('TeacherFormScreen.editFrame failed', error);
      Alert.alert('Не удалось открыть фото', 'Попробуйте еще раз.');
    }
  };

  const removePhoto = (slot: number) => {
    const next = [...slotsRef.current];
    next[slot] = null;
    commit(next);
  };

  const makePrimary = (slot: number) => {
    if (slot <= 0) return;
    const next = [...slotsRef.current];
    const current = next[slot];
    if (!current) return;
    const prevFirst = next[0];
    next[0] = { ...current, changed: true };
    next[slot] = prevFirst ? { ...prevFirst, changed: true } : null;
    commit(next);
  };

  const onTilePress = (index: number) => {
    setSheet({ kind: slots[index] ? 'manage' : 'add', slot: index });
  };

  const sheetActions = (): SheetAction[] => {
    if (!sheet) return [];
    const slot = sheet.slot;
    if (sheet.kind === 'add') {
      return [
        {
          label: 'Автозагрузка из галереи',
          icon: 'sparkles-outline',
          onPress: () => void importAutoPhotos(slot),
        },
        {
          label: 'Вырезать вручную из галереи',
          icon: 'crop-outline',
          onPress: () => void pickFromGallery(slot, false),
        },
        { label: 'Снять на камеру', icon: 'camera-outline', onPress: () => setCameraSlot(slot) },
      ];
    }
    const actions: SheetAction[] = [];
    if (slot > 0) {
      actions.push({
        label: 'Сделать главным',
        icon: 'star-outline',
        onPress: () => makePrimary(slot),
      });
    }
    actions.push(
      { label: 'Подправить рамку', icon: 'crop-outline', onPress: () => void editFrame(slot) },
      {
        label: 'Заменить из галереи',
        icon: 'images-outline',
        onPress: () => void pickFromGallery(slot, true),
      },
      { label: 'Заменить снимком', icon: 'camera-outline', onPress: () => setCameraSlot(slot) },
      {
        label: 'Удалить фото',
        icon: 'trash-outline',
        destructive: true,
        onPress: () => removePhoto(slot),
      }
    );
    return actions;
  };

  const save = async () => {
    const photos: PhotoDraft[] = slots.flatMap((s, slot) =>
      s
        ? [{ id: s.id, slot, image: s.image, embedding: s.embedding, changed: s.changed }]
        : []
    );
    const input = {
      fullName: fullName.trim(),
      department: department.trim(),
      description: description.trim(),
    };

    setSaving(true);
    try {
      if (savedTeacherIdRef.current) await updateTeacher(savedTeacherIdRef.current, input, photos);
      else await addTeacher(input, photos);
      pop();
    } catch (error) {
      console.warn('TeacherFormScreen.save failed', error);
      setSaving(false);
      Alert.alert('Не удалось сохранить', 'Ничего не изменено. Попробуйте еще раз.');
    }
  };

  const persistGuidedCapture = async (capture: GuidedCapture) => {
    const next = [...slotsRef.current];
    const slot = firstFreeFrom(next, 0);
    if (slot < 0) throw new Error('Нет свободных ячеек.');
    if (!fullName.trim()) throw new Error('Укажите ФИО.');
    next[slot] = { image: capture.thumb, embedding: capture.embedding, changed: true };
    const photos: PhotoDraft[] = next.flatMap((s, i) => s
      ? [{ id: s.id, slot: i, image: s.image, embedding: s.embedding, changed: s.changed }] : []);
    const result = await saveGuidedFrame(savedTeacherIdRef.current, {
      fullName: fullName.trim(), department: department.trim(), description: description.trim(),
    }, photos);
    savedTeacherIdRef.current = result.teacherId;
    setSavedTeacherId(result.teacherId);
    const bySlot = new Map(result.photos.map((p) => [p.slot, p.id]));
    const persisted = next.map((s, i) => s ? { ...s, id: bySlot.get(i), changed: false } : null);
    loadedIdsRef.current = result.photos.map((p) => p.id);
    commit(persisted);
  };

  const manageSlot = sheet?.kind === 'manage' ? slots[sheet.slot] : null;

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <ScrollView
        style={styles.root}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 12 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.top}>
          <IconButton icon="chevron-back" onPress={requestExit} />
          <AppText variant="h2">{editing ? 'Редактирование' : 'Новый преподаватель'}</AppText>
          <View style={{ width: 46 }} />
        </View>

        <Card style={{ gap: 14 }}>
          <TextField
            label="ФИО"
            editable={!preparing && !applying && !saving}
            value={fullName}
            onChangeText={setFullName}
            placeholder="Иванова Мария Сергеевна"
          />
          <View style={{ gap: 8 }}>
            <TextField
              label="Кафедра"
              editable={!preparing && !applying && !saving}
              value={department}
              onChangeText={setDepartment}
              placeholder="Кафедра высшей математики"
            />
            {departmentSuggestions.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                {departmentSuggestions.map((dep) => (
                  <Pressable key={dep} onPress={() => setDepartment(dep)}>
                    <Chip label={dep} tone="neutral" />
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </View>
          <TextField
            label="Заметка"
            editable={!preparing && !applying && !saving}
            value={description}
            onChangeText={setDescription}
            placeholder="Необязательно"
            multiline
          />
        </Card>

        <View style={{ gap: 10 }}>
          <View style={{ gap: 4 }}>
            <AppText variant="h3">
              Фото лица ({filled} из {MAX_PHOTOS})
            </AppText>
            <AppText variant="caption">
              Добавьте фото из галереи или отсканируйте камерой. Первое фото используется как главное.
            </AppText>
          </View>

          <View style={styles.photoBtnRow}>
            <Button
              title="Из галереи"
              variant="soft"
              icon="images-outline"
              loading={autoProgress !== null}
              disabled={loadingPhotos || preparing || applying || saving || filled >= MAX_PHOTOS}
              onPress={() => void importAutoPhotos(0)}
              style={{ flex: 1 }}
            />
            <Button
              title="Сканер лица"
              variant="soft"
              icon="scan-outline"
              disabled={loadingPhotos || preparing || applying || saving || filled >= MAX_PHOTOS}
              onPress={() =>
                setGuidedCount(Math.min(GUIDED_COUNT, MAX_PHOTOS - countFilled(slotsRef.current)))
              }
              style={{ flex: 1 }}
            />
          </View>

          {autoProgress ? (
            <AppText variant="caption" color={colors.primary} center>
              {autoProgress}
            </AppText>
          ) : null}
        </View>

        {loadingPhotos ? (
          <AppText variant="caption" center>
            Загружаю фото…
          </AppText>
        ) : (
          <View style={styles.grid}>
            {Array.from({ length: cellCount }, (_, index) => {
              const slot = slots[index];
              const tileStyle = { width: tileSize, height: tileSize };
              return (
                <Pressable
                  key={`cell-${index}`}
                  onPress={() => onTilePress(index)}
                  disabled={preparing || applying || saving}
                  style={({ pressed }) => [
                    styles.tile,
                    tileStyle,
                    slot ? styles.tileFilled : styles.tileEmpty,
                    { opacity: pressed ? 0.85 : 1 },
                  ]}
                >
                  <Image
                    source={{ uri: slot ? dataUri(slot.image) : undefined }}
                    style={[
                      styles.tileImage,
                      { width: tileSize, height: tileSize, opacity: slot ? 1 : 0 },
                    ]}
                    resizeMode="cover"
                    fadeDuration={0}
                  />
                  <View
                    pointerEvents="none"
                    style={[styles.check, { opacity: slot ? 1 : 0 }]}
                  >
                    <Ionicons name="checkmark" size={16} color={colors.white} />
                  </View>
                  <View
                    pointerEvents="none"
                    style={[styles.tileLabel, { opacity: slot ? 1 : 0 }]}
                  >
                    <AppText variant="label" color={colors.white} numberOfLines={1}>
                      {labelFor(index)}
                    </AppText>
                  </View>
                  <View
                    pointerEvents="none"
                    style={[styles.emptyContent, { opacity: slot ? 0 : 1 }]}
                  >
                    <Ionicons
                      name={index >= 3 ? 'add' : 'camera-outline'}
                      size={26}
                      color={colors.primary}
                    />
                    <AppText variant="label" color={colors.primary} center style={{ fontSize: 12 }}>
                      {index >= 3 ? 'Добавить' : labelFor(index)}
                    </AppText>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}

        {preparing ? (
          <AppText variant="caption" center>
            Готовлю фото…
          </AppText>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        <Button
          title={editing ? 'Сохранить' : 'Добавить преподавателя'}
          onPress={() => void save()}
          disabled={!canSave}
          loading={saving}
        />
      </View>

      <StatusBarScrim />

      <ActionSheet
        visible={sheet !== null}
        title={sheet?.kind === 'manage' ? `Фото ${sheet.slot + 1}` : 'Добавить фото'}
        subtitle={sheet ? `Ячейка ${sheet.slot + 1}: ${labelFor(sheet.slot)}` : undefined}
        imageUri={manageSlot ? dataUri(manageSlot.image) : null}
        actions={sheetActions()}
        onClose={() => setSheet(null)}
      />

      {guidedCount > 0 && (
        <GuidedEnrollmentModal
          targetCount={guidedCount}
          autoSaved={Boolean(fullName.trim())}
          onClose={() => setGuidedCount(0)}
          onPersist={async (capture) => {
            if (fullName.trim()) {
              await persistGuidedCapture(capture);
            } else {
              const slot = firstFreeFrom(slotsRef.current, 0);
              if (slot < 0) throw new Error('Нет свободных ячеек.');
              place(slot, capture);
            }
          }}
        />
      )}

      <FaceCaptureModal
        visible={cameraSlot !== null}
        title={cameraSlot !== null ? labelFor(cameraSlot) : ''}
        hint="Поместите лицо в овал и смотрите в камеру"
        onClose={() => setCameraSlot(null)}
        onCaptured={(thumb, embedding) => {
          if (cameraSlot !== null) place(cameraSlot, { thumb, embedding });
          setCameraSlot(null);
        }}
      />

      <PhotoCropModal
        visible={queue.length > 0}
        photo={queue[0]?.photo ?? null}
        position={`Фото ${Math.min(queueDone + 1, queueTotal)} из ${queueTotal}`}
        approximate={!faceDetector.isReal || Boolean(queue[0]?.guess)}
        busy={applying}
        onApply={(rect) => void applyCrop(rect)}
        onSkip={advanceQueue}
        onClose={() => setQueue([])}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 24, gap: 18 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoBtnRow: { flexDirection: 'row', gap: 10 },
  tile: {
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileImage: { position: 'absolute', top: 0, left: 0, borderRadius: radius.lg },
  tileEmpty: {
    backgroundColor: tones.lilac.bg,
    borderWidth: 2,
    borderColor: 'rgba(124, 92, 250, 0.35)',
    borderStyle: 'dashed',
  },
  tileFilled: { backgroundColor: tones.mint.bg },
  emptyContent: { alignItems: 'center', justifyContent: 'center', gap: 6 },
  check: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: tones.mint.solid,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  tileLabel: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.scrim,
    zIndex: 5,
  },
  footer: { paddingHorizontal: 16, paddingTop: 12, backgroundColor: colors.bg },
});
