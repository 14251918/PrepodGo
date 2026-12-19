import React, { useEffect, useRef, useState } from 'react';
import { AppState, Image, Modal, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, Button, IconButton } from '../Common';
import { colors, tones } from '../../theme';
import { faceDetector, faceEmbedder } from '../../vision';
import { squareAround } from '../../vision/FaceDetector';
import { FAIL_TEXT } from '../../vision/FaceEmbedder';
import { STORE_SIZE, toEmbedderInput } from '../../vision/imageSizes';
import { checkGuidedPose, GUIDED_STEPS, type Pose } from '../../vision/guidedEnrollment';
import type { FaceEmbedding } from '../../domain/Recognition';

export type GuidedCapture = { thumb: string; embedding: FaceEmbedding };
type Props = {
  onClose: () => void;
  targetCount: number;
  autoSaved?: boolean;
  onPersist: (capture: GuidedCapture) => Promise<void>;
};
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Каждый зеленый шаг подтверждает запись (в SQLite при autoSaved=true или в форму при autoSaved=false).
export function GuidedEnrollmentModal({ onClose, onPersist, targetCount, autoSaved = true }: Props) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const session = useRef(0);
  const taking = useRef(false);
  const writing = useRef(false);
  const [persisting, setPersisting] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [captures, setCaptures] = useState<GuidedCapture[]>([]);
  const [message, setMessage] = useState('Один человек в кадре, хороший свет, без резких движений.');
  const [error, setError] = useState<string | null>(null);
  const captured = useRef<GuidedCapture[]>([]);
  const poses = useRef<Pose[]>([]);
  const done = captures.length >= targetCount;
  const granted = permission?.granted === true;

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        session.current += 1;
        setReady(false);
      }
      setActive(state === 'active');
    });
    return () => { session.current += 1; sub.remove(); };
  }, []);

  useEffect(() => {
    if (!active || !ready || !granted || !started || done || error || !faceDetector.isReal) return;
    const token = ++session.current;
    const valid = () => session.current === token;
    let stable = 0;
    let lastPose: (Pose & { x: number; y: number; w: number }) | null = null;
    let failures = 0;
    const run = async () => {
      while (valid() && captured.current.length < targetCount) {
        await pause(900);
        if (!valid()) break;
        if (!camera.current || taking.current) continue;
        const temp = new Set<string>();
        taking.current = true;
        try {
          const step = captured.current.length;
          const photo = await camera.current.takePictureAsync({ quality: 0.9, shutterSound: false });
          if (photo?.uri) temp.add(photo.uri);
          if (!valid()) break;
          if (!photo) throw new Error('empty-photo');
          const norm = await ImageManipulator.manipulateAsync(photo.uri, [{ resize: { width: Math.min(photo.width || 1280, 1280) } }], { compress: 0.94, format: ImageManipulator.SaveFormat.JPEG });
          temp.add(norm.uri);
          if (!valid()) break;
          const probe = await ImageManipulator.manipulateAsync(norm.uri, [{ resize: { width: Math.min(norm.width, 640) } }], { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG, base64: true });
          temp.add(probe.uri);
          if (!valid()) break;
          if (!probe.base64) throw new Error('empty-probe');
          const face = await faceDetector.detect(probe.base64);
          if (!valid()) break;
          const check = checkGuidedPose(face, probe.width, probe.height, step, poses.current);
          if (!check.ok || !face) {
            failures = 0; stable = 0; lastPose = null;
            setMessage(!check.ok ? check.message : 'Лицо не найдено.');
            continue;
          }
          const pose = { yaw: face.yaw, pitch: face.pitch, x: (face.x + face.w / 2) / probe.width, y: (face.y + face.h / 2) / probe.height, w: face.w / probe.width };
          const same = lastPose && Math.abs(lastPose.yaw - pose.yaw) <= 6 && Math.abs(lastPose.pitch - pose.pitch) <= 6
            && Math.abs(lastPose.x - pose.x) <= 0.04 && Math.abs(lastPose.y - pose.y) <= 0.04 && Math.abs(lastPose.w - pose.w) <= 0.05;
          stable = same ? stable + 1 : 1;
          lastPose = pose;
          if (stable < 2) { setMessage('Отлично. Удерживайте телефон неподвижно…'); continue; }
          const sx = norm.width / probe.width;
          const sy = norm.height / probe.height;
          const scaled = { x: face.x * sx, y: face.y * sy, w: face.w * sx, h: face.h * sy };
          if (scaled.w < 160) { failures = 0; stable = 0; setMessage('Мало деталей лица. Поднесите телефон ближе.'); continue; }
          const rect = squareAround(scaled, norm.width, norm.height);
          const crop = await ImageManipulator.manipulateAsync(norm.uri, [
            { crop: { originX: rect.x, originY: rect.y, width: rect.size, height: rect.size } },
            { resize: { width: STORE_SIZE, height: STORE_SIZE } },
          ], { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG, base64: true });
          temp.add(crop.uri);
          if (!valid()) break;
          if (!crop.base64) throw new Error('empty-crop');
          const result = await faceEmbedder.embed(await toEmbedderInput(crop.base64));
          if (!valid()) break;
          failures = 0;
          if (!result.ok) {
            stable = 0; lastPose = null;
            if (result.reason === 'no_model') { setError(FAIL_TEXT[result.reason]); break; }
            setMessage(FAIL_TEXT[result.reason]); continue;
          }
          const capture = { thumb: crop.base64, embedding: result.embedding };
          writing.current = true;
          setPersisting(true);
          setMessage(autoSaved ? 'Записываю фото в базу…' : 'Добавляю фото в форму…');
          try {
            await onPersist(capture);
            // Даже если приложение ушло в фон во время транзакции, кадр уже сохранен.
            captured.current = [...captured.current, capture];
            poses.current = [...poses.current, pose];
            setCaptures(captured.current);
            setMessage(
              autoSaved
                ? 'Кадр сохранен в базе. Переместите телефон к следующему ракурсу.'
                : 'Кадр добавлен в форму. Переместите телефон к следующему ракурсу.'
            );
          } catch (e) {
            console.warn('guided enrollment save', e);
            setError('Не удалось записать кадр. Предыдущие фото сохранены. Повторите попытку.');
            break;
          } finally {
            writing.current = false;
            setPersisting(false);
          }
          stable = 0; lastPose = null;
        } catch (e) {
          if (!valid()) break;
          console.warn('guided enrollment capture', e);
          stable = 0; lastPose = null;
          if (++failures >= 3) { setError('Камера или детектор не отвечают. Повторите попытку.'); break; }
          setMessage('Не удалось проверить кадр. Держите телефон неподвижно.');
        } finally {
          for (const uri of temp) {
            try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* cache cleanup best effort */ }
          }
          taking.current = false;
        }
      }
    };
    void run();
    return () => { if (valid()) session.current += 1; };
  }, [active, ready, granted, started, done, error, attempt, targetCount]);

  const close = () => {
    if (writing.current) return;
    session.current += 1;
    onClose();
  };
  return (
    <Modal visible animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={[styles.root, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.header}>
          <IconButton icon="close" onPress={close} />
          <AppText variant="h2">Добавление лица</AppText>
          <View style={{ width: 46 }} />
        </View>
        {!faceDetector.isReal ? (
          <View style={styles.center}><AppText center>Детектор лица недоступен. Нужна нативная сборка приложения.</AppText></View>
        ) : !granted ? (
          <View style={styles.center}>
            <AppText center>Для регистрации нужен доступ к основной (задней) камере.</AppText>
            <Button title="Разрешить камеру" onPress={() => void requestPermission()} />
          </View>
        ) : done ? (
          <View style={styles.center}>
            <AppText variant="title" center>Сохранено: {captures.length} из {targetCount}</AppText>
            <View style={styles.photos}>{captures.map((c, i) => <Image key={i} style={styles.thumb} source={{ uri: `data:image/jpeg;base64,${c.thumb}` }} />)}</View>
            <AppText center>
              {autoSaved
                ? 'Все эти фото уже в базе. При необходимости их можно удалить или заменить в форме преподавателя.'
                : 'Укажите ФИО и нажмите «Добавить преподавателя», чтобы сохранить эти фото в базу.'}
            </AppText>
            <Button title="Готово" onPress={close} />
          </View>
        ) : (
          <>
            <View style={styles.preview}>
              {active && <CameraView key={attempt} ref={camera} style={StyleSheet.absoluteFill} facing="back" flash="off" mute animateShutter={false} onCameraReady={() => setReady(true)} onMountError={(e) => { setReady(false); setError(e.message || 'Не удалось включить камеру.'); }} />}
              <View pointerEvents="none" style={styles.ovalWrap}><View style={styles.oval} /></View>
            </View>
            <View style={styles.progress}>{Array.from({ length: targetCount }, (_, i) => <View key={i} style={[styles.segment, { backgroundColor: i < captures.length ? tones.mint.solid : i === captures.length ? colors.primary : colors.line }]} />)}</View>
            <AppText variant="label" center>Кадр {captures.length + 1} из {targetCount} · сохранено {captures.length}</AppText>
            <AppText variant="h2" center>{GUIDED_STEPS[captures.length]}</AppText>
            <AppText center>{error || message}</AppText>
            <AppText variant="caption" color={tones.mint.solid} center>
              {autoSaved ? `В базе: ${captures.length} новых фото` : `В форме: ${captures.length} новых фото`}
            </AppText>
            {!started ? <>
              <AppText variant="caption" center>
                {autoSaved
                  ? 'Начинайте только с согласия человека. Пусть он стоит неподвижно и смотрит прямо. Перемещайте телефон сами. При каждом принятом кадре фото и текущая форма сохраняются в базу.'
                  : 'Начинайте только с согласия человека. Пусть он стоит неподвижно и смотрит прямо. Перемещайте телефон сами. После сканирования укажите ФИО и сохраните карточку.'}
              </AppText>
              <Button title="Начать с согласия" disabled={!ready || !!error} onPress={() => setStarted(true)} />
            </> : (
              <AppText variant="caption" center>
                {autoSaved
                  ? 'Не просите человека поворачивать голову. Двигайте телефон вокруг него; зеленые шаги уже сохранены.'
                  : 'Не просите человека поворачивать голову. Двигайте телефон вокруг него; зеленые шаги добавлены в форму.'}
              </AppText>
            )}
            {started && <Button title="Закончить сканирование" variant="soft" disabled={persisting} onPress={close} />}
            {error && <Button title="Повторить" variant="soft" onPress={() => { setReady(false); setError(null); setAttempt((n) => n + 1); }} />}
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 16, gap: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  center: { flex: 1, justifyContent: 'center', gap: 16 },
  preview: { flex: 1, minHeight: 180, borderRadius: 24, overflow: 'hidden', backgroundColor: colors.surface },
  ovalWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  oval: { width: '69%', height: '80%', maxWidth: 300, borderRadius: 999, borderWidth: 3, borderColor: colors.white },
  progress: { flexDirection: 'row', gap: 6 },
  segment: { flex: 1, height: 6, borderRadius: 3 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  thumb: { width: 92, height: 92, borderRadius: 14 },
});
