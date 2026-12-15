import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Modal, StyleSheet, View } from 'react-native';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { autoFacePhoto, prepareNativeFaceCrop, photoDataUri, type AutoFacePhoto } from '../vision/autoFacePhoto';
import { enrollmentThreshold, livePhotoMatch } from '../vision/photoEnrollmentPolicy';
import { MAX_PHOTOS } from '../utils/slots';
import { useCameraPermission } from 'react-native-vision-camera';
import type { Face } from 'vision-camera-face-detection';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppData } from '../app/providers/AppDataProvider';
import { useNav, useTabBarInset } from '../app/navigation/Navigation';
import type { RecognitionResult, ScannerState } from '../domain/Recognition';
import type { Teacher } from '../domain/Teacher';
import { photoRepository } from '../storage/PhotoRepository';
import { embedFaceCrop, ensureModel, faceEmbedder, parseFaceData } from '../vision';
import { useIndexing } from '../vision/indexState';
import { StreamMatcher, buildConfig } from '../vision/StreamMatcher';
import { coverMapping } from '../vision/coverMapping';
import { splitBySharedVectors } from '../vision/sharedVectors';
import { recognitionJournal } from '../vision/journalStore';
import { pinchZoom } from '../vision/zoomMath';
import { useHeld } from '../hooks/useHeld';
import { AppText, Button, Card, Chip } from '../components/Common';
import { FaceOverlay } from '../components/FaceOverlay/FaceOverlay';
import { ResultCard } from '../components/ResultCard/ResultCard';
import { ScannerCamera } from '../components/ScannerCamera/ScannerCamera';
import type { ScannerCameraHandle } from '../components/ScannerCamera/ScannerCamera';
import { CameraSwitch } from '../components/CameraSwitch/CameraSwitch';
import { ZoomBar } from '../components/ZoomBar/ZoomBar';
import { FocusRing } from '../components/FocusRing/FocusRing';
import { colors, radius, shadow, tones } from '../theme';
import type { Tone } from '../theme';

const STATE_CHIP: Partial<Record<ScannerState, { label: string; tone: Tone }>> = {
  INITIALIZING: { label: 'Запускаю камеру…', tone: 'lilac' },
  ERROR: { label: 'Ошибка камеры', tone: 'peach' },
};

// Допускаем наклон головы/телефона (roll) до 65 градусов: лицо при наклоне в плоскости экрана
// остается анфас, а вырезка выравнивает его по линии глаз.
const SCAN_LIMITS = { yaw: 45, pitch: 35, roll: 65 };
const FRAME_ASPECT = 3 / 4;
const PROCESS_INTERVAL_MS = 60;
const SHARED_HOLD_MS = 1200;
const TICK_MS = 66;
const STALE_MS = 1200;
const FACE_HOLD_MS = 450;
const BOX_SMOOTH_ALPHA = 0.5;
const BOX_DEADBAND_PX = 2;
const FOCUS_RING_DELAY_MS = 120;
const ZOOM_BAR_BOTTOM_IDLE = 10;
const ZOOM_BAR_BOTTOM_WITH_CARD = 132;
const MULTI_SNAPSHOT_INTERVAL_MS = 220;

type LiveFace = {
  key: string;
  nativeId: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
  roll: number;
  frontal: boolean;
  seenAt: number;
  lastVecSig: string;
};

function smoothCoord(prev: number, next: number): number {
  return Math.abs(next - prev) < BOX_DEADBAND_PX
    ? prev
    : prev + (next - prev) * BOX_SMOOTH_ALPHA;
}

function vectorSignature(v: number[] | null): string {
  if (!v || v.length < 3) return '';
  return `${v[0].toFixed(4)}:${v[1].toFixed(4)}:${v[2].toFixed(4)}`;
}

export default function ScannerScreen() {
  const insets = useSafeAreaInsets();
  const bottomInset = useTabBarInset();
  const { teachers, settings, updateSettings, appendPhoto } = useAppData();
  const { push, stack } = useNav();
  const paused = stack.length > 0;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const { hasPermission, requestPermission } = useCameraPermission();
  const indexing = useIndexing();

  const facing = settings.cameraFacing;

  const [denied, setDenied] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [results, setResults] = useState<RecognitionResult[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [focus, setFocus] = useState<{ x: number; y: number; key: number } | null>(null);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [zoomNow, setZoomNow] = useState<number | null>(null);
  const [multiHint, setMultiHint] = useState(false);
  const [enrollmentBusy, setEnrollmentBusy] = useState(false);
  const enrollmentBusyRef = useRef(false);
  const [review, setReview] = useState<{ capture: AutoFacePhoto; teacherId: string; fullName: string; similarity: number } | null>(null);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const savingPhotoRef = useRef(false);
  const nativeCrops = useRef(new Map<string, { base64: string; time: number }>());
  const actualFaces = useRef(0);
  const saveThreshold = enrollmentThreshold(settings.threshold, settings.enrollmentThreshold);

  const thresholdRef = useRef(settings.threshold);
  thresholdRef.current = settings.threshold;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const view = useMemo(() => coverMapping(size.w, size.h, FRAME_ASPECT), [size.w, size.h]);
  const viewRef = useRef(view);
  viewRef.current = view;

  const readyRef = useRef(false);
  const liveRef = useRef<LiveFace[]>([]);
  const trackSeqRef = useRef(0);
  const lastCbRef = useRef(0);
  const lastProcessedAllRef = useRef(0);
  const roundRobinRef = useRef(0);
  const sharedUntilRef = useRef(0);
  const sessionRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; sessionRef.current += 1; }; }, []);
  const snapshotBusyRef = useRef(false);
  const lastSnapshotRef = useRef(0);

  const cameraHandle = useRef<ScannerCameraHandle>(null);
  const pinchRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lastZoomUiRef = useRef(0);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const matcherRef = useRef<StreamMatcher | null>(null);
  if (matcherRef.current === null) {
    matcherRef.current = new StreamMatcher(() => buildConfig(thresholdRef.current));
  }
  const matcher: StreamMatcher = matcherRef.current;

  const model = useMemo(() => (indexing ? null : ensureModel()), [indexing]);
  const modelOk = model?.ok === true;

  const totalPhotos = useMemo(
    () => teachers.reduce((acc, t) => acc + t.photosCount, 0),
    [teachers]
  );

  useEffect(() => {
    if (indexing) return;
    let cancelled = false;
    photoRepository
      .listReferences(faceEmbedder.modelVersion)
      .then((rows) => {
        if (!cancelled) {
          matcher.setReferences(rows.map((r) => ({ teacherId: r.teacherId, vector: r.vector })));
        }
      })
      .catch((e) => console.warn('ScannerScreen: не удалось загрузить эталоны', e));
    return () => {
      cancelled = true;
    };
  }, [teachers, indexing, matcher]);

  useEffect(() => {
    if (!cameraReady) return;
    const handle = cameraHandle.current;
    if (!handle) return;
    setZoomRange(handle.getDisplayRange());
    setZoomNow(handle.getDisplayZoom());
  }, [cameraReady, facing]);

  // Запасной бесшумный снимок (если в кадре вдруг пришли общие векторы):
  const runSilentMultiSnapshot = useCallback(
    async (
      targets: LiveFace[],
      winW: number,
      winH: number,
      offX: number,
      offY: number,
      sessionAtStart: number
    ) => {
      if (snapshotBusyRef.current || winW <= 0 || winH <= 0) return;
      const handle = cameraHandle.current;
      if (!handle) return;

      snapshotBusyRef.current = true;
      lastSnapshotRef.current = Date.now();
      try {
        const snap = await handle.takeSilentSnapshot();
        if (!snap || sessionRef.current !== sessionAtStart) return;

        let imgW = snap.width;
        let imgH = snap.height;
        if (imgW <= 0 || imgH <= 0) {
          const probe = await ImageManipulator.manipulateAsync(snap.uri, [], {
            format: ImageManipulator.SaveFormat.JPEG,
          });
          imgW = probe.width;
          imgH = probe.height;
        }
        if (imgW <= 0 || imgH <= 0 || sessionRef.current !== sessionAtStart) return;

        const scaleX = imgW / winW;
        const scaleY = imgH / winH;

        const ordered = [...targets].sort((a, b) => {
          const da = matcher.decision(a.key).status === 'pending' ? 0 : 1;
          const db = matcher.decision(b.key).status === 'pending' ? 0 : 1;
          if (da !== db) return da - db;
          return b.w * b.h - a.w * a.h;
        });

        for (const face of ordered) {
          if (sessionRef.current !== sessionAtStart) break;

          const viewX = face.x - offX;
          const viewY = face.y - offY;
          const padW = face.w * 0.35;
          const padH = face.h * 0.35;

          const originX = Math.max(0, Math.min(imgW - 32, Math.floor((viewX - padW) * scaleX)));
          const originY = Math.max(0, Math.min(imgH - 32, Math.floor((viewY - padH) * scaleY)));
          const width = Math.max(
            32,
            Math.min(imgW - originX, Math.ceil((face.w + padW * 2) * scaleX))
          );
          const height = Math.max(
            32,
            Math.min(imgH - originY, Math.ceil((face.h + padH * 2) * scaleY))
          );

          try {
            const cropped = await ImageManipulator.manipulateAsync(
              snap.uri,
              [
                { crop: { originX, originY, width, height } },
                { resize: { width: 160, height: 160 } },
              ],
              { format: ImageManipulator.SaveFormat.JPEG, compress: 0.82, base64: true }
            );
            if (!cropped.base64 || sessionRef.current !== sessionAtStart) continue;

            await new Promise<void>((r) => setTimeout(r, 5));
            if (sessionRef.current !== sessionAtStart) break;

            const vec = embedFaceCrop(cropped.base64);
            if (vec) {
              const now = Date.now();
              matcher.observe(face.key, vec, now);
              matcher.observe(face.key, vec, now + 1);
              matcher.observe(face.key, vec, now + 2);
            }
          } catch {
            // Пропускаем неудачную вырезку отдельного лица
          }
        }
      } finally {
        snapshotBusyRef.current = false;
      }
    },
    [matcher]
  );

  const onFaceScanned = useCallback(
    (found: readonly Face[]) => {
      const now = Date.now();
      lastCbRef.current = now;
      if (!readyRef.current) {
        readyRef.current = true;
        setCameraReady(true);
      }

      actualFaces.current = found.length;
      const frameCrops = new Map<string, { base64: string; time: number }>();
      const cropCounts = new Map<string, number>();
      for (const face of found) {
        const crop = face.base64;
        if (crop && crop.length > 64) cropCounts.set(crop, (cropCounts.get(crop) ?? 0) + 1);
      }
      const prevTracks = liveRef.current;
      const usedPrev = new Set<number>();
      const nextTracks: LiveFace[] = [];
      const frontalFaces: { key: string; face: Face; liveFace: LiveFace }[] = [];

      for (let i = 0; i < found.length; i += 1) {
        const face = found[i];
        const b = face.bounds;
        const nativeId = face.trackingId !== undefined ? face.trackingId : null;
        const frontal =
          Math.abs(face.yawAngle) <= SCAN_LIMITS.yaw &&
          Math.abs(face.pitchAngle) <= SCAN_LIMITS.pitch &&
          Math.abs(face.rollAngle) <= SCAN_LIMITS.roll;

        // 1. Сначала ищем по trackingId ML Kit.
        let matchIdx = -1;
        if (nativeId !== null) {
          for (let j = 0; j < prevTracks.length; j += 1) {
            if (!usedPrev.has(j) && prevTracks[j].nativeId === nativeId) {
              matchIdx = j;
              break;
            }
          }
        }

        // 2. Если ML Kit моргнул и выдал новый trackingId на том же месте - подхватываем прежний трек,
        // чтобы рамка не исчезала и не сбрасывалась обратно в «Определяю…».
        if (matchIdx === -1) {
          const cx = b.x + b.width * 0.5;
          const cy = b.y + b.height * 0.5;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let j = 0; j < prevTracks.length; j += 1) {
            if (usedPrev.has(j)) continue;
            const pt = prevTracks[j];
            if (now - pt.seenAt > FACE_HOLD_MS) continue;
            const ratio = b.width > 0 && pt.w > 0 ? b.width / pt.w : 1;
            if (ratio < 0.55 || ratio > 1.85) continue;
            const pcx = pt.x + pt.w * 0.5;
            const pcy = pt.y + pt.h * 0.5;
            const dist = Math.hypot(cx - pcx, cy - pcy);
            const limit = Math.max(b.width, b.height, pt.w, pt.h) * 0.5;
            if (dist <= limit && dist < bestDist) {
              bestDist = dist;
              matchIdx = j;
            }
          }
        }

        let lf: LiveFace;
        if (matchIdx >= 0) {
          usedPrev.add(matchIdx);
          const prev = prevTracks[matchIdx];
          lf = {
            key: prev.key,
            nativeId,
            x: smoothCoord(prev.x, b.x),
            y: smoothCoord(prev.y, b.y),
            w: smoothCoord(prev.w, b.width),
            h: smoothCoord(prev.h, b.height),
            roll: face.rollAngle,
            frontal,
            seenAt: now,
            lastVecSig: prev.lastVecSig,
          };
        } else {
          trackSeqRef.current += 1;
          lf = {
            key: `f${trackSeqRef.current}`,
            nativeId,
            x: b.x,
            y: b.y,
            w: b.width,
            h: b.height,
            roll: face.rollAngle,
            frontal,
            seenAt: now,
            lastVecSig: '',
          };
        }

        nextTracks.push(lf);
        const crop = face.base64;
        if (crop && crop.length > 64 && cropCounts.get(crop) === 1) frameCrops.set(lf.key, { base64: crop, time: now });
        if (frontal) {
          frontalFaces.push({ key: lf.key, face, liveFace: lf });
        } else {
          matcher.touch(lf.key, now);
        }
      }

      // Удерживаем временно пропавшие на 1-5 кадров лица до FACE_HOLD_MS, чтобы рамки не мигали.
      for (let j = 0; j < prevTracks.length; j += 1) {
        if (!usedPrev.has(j) && now - prevTracks[j].seenAt <= FACE_HOLD_MS) {
          nextTracks.push(prevTracks[j]);
          matcher.touch(prevTracks[j].key, now);
        }
      }
      liveRef.current = nextTracks;
      nativeCrops.current = frameCrops;

      if (frontalFaces.length > 0 && now - lastProcessedAllRef.current >= PROCESS_INTERVAL_MS) {
        lastProcessedAllRef.current = now;
        const items = frontalFaces.map((f) => ({
          key: f.key,
          face: f.face,
          liveFace: f.liveFace,
          vector: parseFaceData(f.face.data),
          crop: f.face.base64,
        }));

        const { unique, shared } = splitBySharedVectors(items);

        // 1. Все лица с индивидуальными векторами обрабатываем сразу (пропуская дубликат кэша).
        for (const u of unique) {
          if (u.vector) {
            const sig = vectorSignature(u.vector);
            if (sig && sig !== u.liveFace.lastVecSig) {
              u.liveFace.lastVecSig = sig;
              matcher.observe(u.key, u.vector, now);
            } else {
              matcher.touch(u.key, now);
            }
          } else {
            matcher.touch(u.key, now);
          }
        }

        // 2. Лица с общим вектором (запасной путь):
        if (shared.length > 0) {
          sharedUntilRef.current = now + SHARED_HOLD_MS;
          for (const s of shared) matcher.touch(s.key, now);

          const crops = shared
            .map((s) => s.crop)
            .filter((c): c is string => Boolean(c && c.length > 64));
          const hasDistinctCrops = crops.length >= 2 && new Set(crops).size === crops.length;
          if (hasDistinctCrops) {
            const pick = shared[roundRobinRef.current % shared.length];
            roundRobinRef.current += 1;
            const singleVec = embedFaceCrop(pick.crop);
            if (singleVec) {
              matcher.observe(pick.key, singleVec, now);
              return;
            }
          }

          if (
            !snapshotBusyRef.current &&
            now - lastSnapshotRef.current >= MULTI_SNAPSHOT_INTERVAL_MS
          ) {
            const { w, h } = sizeRef.current;
            const { offX, offY } = viewRef.current;
            void runSilentMultiSnapshot(
              shared.map((s) => s.liveFace),
              w,
              h,
              offX,
              offY,
              sessionRef.current
            );
          }
        }
      }
    },
    [matcher, runSilentMultiSnapshot]
  );

  const onCameraError = useCallback((error: { message: string }) => {
    setCameraError(error.message);
  }, []);

  useEffect(() => {
    if (indexing || !modelOk || paused) return;
    const timer = setInterval(() => {
      const now = Date.now();
      matcher.prune(now);
      const shared = now < sharedUntilRef.current;
      setMultiHint((prev) => (prev === shared ? prev : shared));

      const { w, h } = sizeRef.current;
      if (w === 0 || h === 0) return;
      const stale = now - lastCbRef.current > STALE_MS;
      const live = stale
        ? []
        : liveRef.current.filter((f) => now - f.seenAt <= FACE_HOLD_MS);
      liveRef.current = live;

      const v = viewRef.current;
      const next = live.map((f): RecognitionResult => {
        const face = {
          id: f.key,
          box: { x: (f.x - v.offX) / w, y: (f.y - v.offY) / h, width: f.w / w, height: f.h / h },
        };
        const d = matcher.decision(f.key);
        if (d.status === 'match' || d.status === 'unknown') {
          recognitionJournal.record(`${sessionRef.current}:${f.key}`, {
            status: d.status,
            teacherId: d.status === 'match' ? d.teacherId : null,
            similarity: d.similarity,
            candidates: matcher.candidates(f.key, 3),
            time: now,
          });
        }
        if (d.status === 'match') {
          return { status: 'match', teacherId: d.teacherId, similarity: d.similarity, face };
        }
        if (d.status === 'unknown') return { status: 'unknown', similarity: d.similarity, face };
        return { status: 'pending', similarity: d.similarity, face };
      });
      setResults((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
    }, TICK_MS);

    return () => {
      clearInterval(timer);
      setResults([]);
    };
  }, [indexing, modelOk, paused, matcher]);

  const teachersById = useMemo(
    () => new Map<string, Teacher>(teachers.map((t) => [t.id, t])),
    [teachers]
  );

  const primary = useMemo(() => {
    const matches = results.filter((r) => r.status === 'match');
    if (matches.length > 0) return matches.reduce((a, b) => (b.similarity > a.similarity ? b : a));
    return results.find((r) => r.status === 'unknown') ?? null;
  }, [results]);
  const shown = useHeld(primary, 1200);

  const activeTeacher =
    shown && shown.status === 'match' ? teachersById.get(shown.teacherId) : undefined;

  const state: ScannerState = cameraError
    ? 'ERROR'
    : !cameraReady
      ? 'INITIALIZING'
      : results.some((r) => r.status === 'match')
        ? 'MATCH'
        : results.some((r) => r.status === 'pending')
          ? 'FACE_DETECTED'
          : results.length > 0
            ? 'UNKNOWN'
            : 'SEARCHING';
  const chip =
    multiHint && state !== 'ERROR' && state !== 'INITIALIZING'
      ? { label: 'Несколько лиц: распознаю по одному', tone: 'sky' as Tone }
      : STATE_CHIP[state];

  const openTeacher = (teacherId: string) => { if (!enrollmentBusyRef.current) push({ name: 'TeacherDetails', teacherId }); };

  const resetAfterReview = () => {
    liveRef.current = [];
    nativeCrops.current.clear();
    actualFaces.current = 0;
    matcher.clearTracks();
    setResults([]);
  };
  const closePhotoReview = () => {
    if (savingPhotoRef.current) return;
    resetAfterReview();
    setReview(null);
    enrollmentBusyRef.current = false;
    setEnrollmentBusy(false);
  };

  const addFromScanner = async (result: Extract<RecognitionResult, { status: 'match' }>) => {
    if (enrollmentBusyRef.current || paused) return;
    const teacher = teachersById.get(result.teacherId);
    const track = liveRef.current.find((f) => f.key === result.face.id);
    const decision = matcher.decision(result.face.id);
    if (!teacher || teacher.photosCount >= MAX_PHOTOS || !track || Date.now() - track.seenAt > FACE_HOLD_MS ||
      decision.status !== 'match' || decision.teacherId !== teacher.id || decision.similarity < saveThreshold) {
      Alert.alert('Кадр устарел', 'Снова наведите камеру на человека и дождитесь уверенного совпадения.');
      return;
    }
    enrollmentBusyRef.current = true;
    setEnrollmentBusy(true);
    const token = sessionRef.current;
    try {
      const cached = nativeCrops.current.get(track.key);
      let capture: AutoFacePhoto | null = null;
      if (cached && Date.now() - cached.time <= FACE_HOLD_MS) {
        try { capture = await prepareNativeFaceCrop(cached.base64); }
        catch (e) { console.warn('native face crop not usable', e); }
      }
      // Без индивидуальной вырезки используем снимок превью только для одного лица.
      // Не берем соседнее лицо по устаревшему bbox в групповом кадре.
      if (!capture) {
        if (actualFaces.current !== 1 || snapshotBusyRef.current || sessionRef.current !== token) throw new Error('Не удалось получить отдельное фото. Оставьте в кадре только нужного человека и попробуйте снова.');
        snapshotBusyRef.current = true;
        try {
          const snap = await cameraHandle.current?.takeSilentSnapshot();
          if (!snap) throw new Error('Камера не вернула снимок. Попробуйте автозагрузку из галереи.');
          try { capture = await autoFacePhoto(snap.uri); }
          finally { try { await FileSystem.deleteAsync(snap.uri, { idempotent: true }); } catch { /* cache cleanup */ } }
        } finally { snapshotBusyRef.current = false; }
      }
      if (!capture || sessionRef.current !== token) throw new Error('Камера переключилась. Повторите попытку.');
      const refs = await photoRepository.listReferences(capture.embedding.modelVersion);
      const match = livePhotoMatch(capture.embedding.vector, refs, teacher.id, saveThreshold);
      if (!match) throw new Error('Сам сохраняемый кадр не прошел порог сходства или похож на другую карточку. Наведитесь еще раз.');
      if (!mountedRef.current || pausedRef.current || sessionRef.current !== token) throw new Error('Камера переключилась.');
      setReview({ capture, teacherId: teacher.id, fullName: teacher.fullName, similarity: match.similarity });
    } catch (error) {
      enrollmentBusyRef.current = false;
      setEnrollmentBusy(false);
      if (mountedRef.current && !pausedRef.current) Alert.alert('Фото не добавлено', error instanceof Error ? error.message : 'Не удалось получить фото.');
    }
  };

  const saveReviewedPhoto = async () => {
    if (!review || savingPhotoRef.current) return;
    savingPhotoRef.current = true;
    setSavingPhoto(true);
    try {
      const refs = await photoRepository.listReferences(review.capture.embedding.modelVersion);
      if (!livePhotoMatch(review.capture.embedding.vector, refs, review.teacherId, saveThreshold)) throw new Error('Сходство больше не проходит порог.');
      await appendPhoto(review.teacherId, review.capture.thumb, review.capture.embedding);
      resetAfterReview();
      setReview(null);
      enrollmentBusyRef.current = false;
      setEnrollmentBusy(false);
      Alert.alert('Фото сохранено', `Добавлено в карточку «${review.fullName}».`);
    } catch (error) {
      Alert.alert('Не удалось сохранить фото', error instanceof Error ? error.message : 'Повторите попытку.');
    } finally { savingPhotoRef.current = false; setSavingPhoto(false); }
  };

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ w: width, h: height });
  };

  const switchCamera = (next: 'front' | 'back') => {
    if (next === facing || enrollmentBusyRef.current) return;
    sessionRef.current += 1;
    readyRef.current = false;
    liveRef.current = [];
    nativeCrops.current.clear();
    actualFaces.current = 0;
    lastProcessedAllRef.current = 0;
    sharedUntilRef.current = 0;
    setMultiHint(false);
    matcher.clearTracks();
    pinchRef.current = null;
    setCameraReady(false);
    setResults([]);
    setZoomRange(null);
    setZoomNow(null);
    void updateSettings({ cameraFacing: next });
  };

  const askPermission = async () => {
    const ok = await requestPermission();
    if (!ok) setDenied(true);
  };

  const touchDist = (e: GestureResponderEvent): number => {
    const t = e.nativeEvent.touches;
    if (t.length < 2) return 0;
    return Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
  };

  const refreshZoomUi = (force: boolean) => {
    const now = Date.now();
    if (!force && now - lastZoomUiRef.current < 120) return;
    lastZoomUiRef.current = now;
    setZoomNow(cameraHandle.current?.getDisplayZoom() ?? null);
  };

  const onCameraTouchStart = (e: GestureResponderEvent) => {
    const n = e.nativeEvent;
    if (n.touches.length === 1) {
      const x = n.locationX;
      const y = n.locationY;
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      focusTimerRef.current = setTimeout(() => {
        focusTimerRef.current = null;
        setFocus({ x, y, key: Date.now() });
      }, FOCUS_RING_DELAY_MS);
      return;
    }
    if (n.touches.length === 2) {
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      const zoom = cameraHandle.current?.getDisplayZoom() ?? null;
      const dist = touchDist(e);
      if (zoom !== null && dist > 0) pinchRef.current = { dist, zoom };
    }
  };

  const onCameraTouchMove = (e: GestureResponderEvent) => {
    const p = pinchRef.current;
    if (!p || e.nativeEvent.touches.length !== 2) return;
    const dist = touchDist(e);
    if (dist <= 0) return;
    cameraHandle.current?.setDisplayZoom(pinchZoom(p.zoom, p.dist, dist));
    refreshZoomUi(false);
  };

  const onCameraTouchEnd = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length < 2 && pinchRef.current) {
      pinchRef.current = null;
      refreshZoomUi(true);
    }
  };

  const selectZoom = (factor: number) => {
    cameraHandle.current?.animateDisplayZoom(factor);
    if (zoomTimerRef.current) clearTimeout(zoomTimerRef.current);
    zoomTimerRef.current = setTimeout(() => {
      zoomTimerRef.current = null;
      refreshZoomUi(true);
    }, 220);
  };

  useEffect(
    () => () => {
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      if (zoomTimerRef.current) clearTimeout(zoomTimerRef.current);
    },
    []
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: bottomInset }]}>
      <View style={styles.header}>
        <AppText variant="title">ПреподGo</AppText>
        <AppText variant="caption">
          В базе: {teachers.length} преп. · {totalPhotos} фото
        </AppText>
      </View>

      {!hasPermission ? (
        <Card style={styles.permission}>
          <View style={[styles.bigBubble, { backgroundColor: tones.lilac.bg }]}>
            <Ionicons name="camera-outline" size={40} color={tones.lilac.fg} />
          </View>
          <AppText variant="h2" center style={{ marginTop: 16 }}>
            Нужен доступ к камере
          </AppText>
          <AppText variant="body" center style={{ marginTop: 6, marginBottom: 20 }}>
            Распознавание работает на вашем устройстве. Видеопоток никуда не передается.
          </AppText>
          {denied ? (
            <Button title="Открыть настройки" variant="soft" onPress={() => Linking.openSettings()} />
          ) : (
            <Button title="Разрешить доступ" onPress={() => void askPermission()} />
          )}
        </Card>
      ) : (
        <View style={styles.cameraCard} onLayout={onLayout}>
          {indexing ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.white} />
              <AppText variant="body" color={colors.white} center style={{ marginTop: 12 }}>
                Подготавливаю базу лиц…
              </AppText>
            </View>
          ) : model && !model.ok ? (
            <View style={styles.center}>
              <AppText variant="h3" color={colors.white} center>
                Модель распознавания не загружена
              </AppText>
              <AppText variant="caption" color={colors.white} center style={{ marginTop: 8 }}>
                {model.error ?? 'Неизвестная причина'}
              </AppText>
            </View>
          ) : size.w > 0 ? (
            <View
              style={StyleSheet.absoluteFill}
              onTouchStart={onCameraTouchStart}
              onTouchMove={onCameraTouchMove}
              onTouchEnd={onCameraTouchEnd}
              onTouchCancel={onCameraTouchEnd}
            >
              <ScannerCamera
                key={facing}
                ref={cameraHandle}
                facing={facing}
                paused={paused || review !== null}
                w={view.dispW}
                h={view.dispH}
                onFaceScanned={onFaceScanned}
                onError={onCameraError}
              />
              {focus ? <FocusRing key={focus.key} x={focus.x} y={focus.y} /> : null}
            </View>
          ) : null}

          <FaceOverlay
            results={results}
            size={size}
            teachersById={teachersById}
            showSimilarity={settings.showSimilarity}
            onPressTeacher={openTeacher}
            onAddPhoto={(result) => void addFromScanner(result)}
            enrollmentThreshold={saveThreshold}
            enrollmentBusy={enrollmentBusy}
          />

          <View style={styles.topRow} pointerEvents="box-none">
            <View style={{ flex: 1, marginRight: 8 }}>
              {chip ? <Chip label={chip.label} tone={chip.tone} /> : null}
            </View>
            <CameraSwitch facing={facing} onChange={switchCamera} />
          </View>

          <ZoomBar
            range={zoomRange}
            current={zoomNow}
            bottom={shown ? ZOOM_BAR_BOTTOM_WITH_CARD : ZOOM_BAR_BOTTOM_IDLE}
            onSelect={selectZoom}
          />

          {shown ? (
            <ResultCard
              result={shown}
              teacher={activeTeacher}
              threshold={settings.threshold}
              showSimilarity={settings.showSimilarity}
              onPress={
                shown.status === 'match' ? () => openTeacher(shown.teacherId) : undefined
              }
            />
          ) : null}
        </View>
      )}
      <Modal visible={review !== null} transparent animationType="fade" onRequestClose={closePhotoReview}>
        <View style={styles.reviewBackdrop}>
          <Card style={{ gap: 12, padding: 20 }}>
            <AppText variant="h2" center>Добавить фото в базу?</AppText>
            {review && <>
              <Image source={{ uri: photoDataUri(review.capture.thumb) }} style={styles.reviewImage} resizeMode="contain" />
              <AppText variant="h3" center>{review.fullName}</AppText>
              <AppText variant="caption" center>Сходство этого снимка: {Math.round(review.similarity * 100)}%. Проверьте, что это нужный человек и он согласен на добавление.</AppText>
            </>}
            <Button title="Сохранить фото" loading={savingPhoto} onPress={() => void saveReviewedPhoto()} />
            <Button title="Отмена" variant="soft" disabled={savingPhoto} onPress={closePhotoReview} />
          </Card>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 16, backgroundColor: colors.bg },
  reviewBackdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.65)' },
  reviewImage: { width: '100%', height: 230, borderRadius: radius.lg },
  header: { paddingHorizontal: 4 },
  cameraCard: {
    flex: 1,
    marginTop: 10,
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: '#1B1730',
    ...shadow.float,
  },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  topRow: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  permission: {
    marginTop: 16,
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 24,
    borderRadius: radius.xl,
  },
  bigBubble: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
