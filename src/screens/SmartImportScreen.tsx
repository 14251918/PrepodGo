import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppData } from '../app/providers/AppDataProvider';
import { useNav } from '../app/navigation/Navigation';
import type { Reference } from '../vision/FaceMatcher';
import { faceEmbedder } from '../vision';
import { autoFacePhotos, photoDataUri } from '../vision/autoFacePhoto';
import { photoRepository } from '../storage/PhotoRepository';
import type { SmartImportSavePlan } from '../storage/TeacherStore';
import {
  clusterBatchFaces,
  rankTeachersForFaces,
  type CandidateHint,
  type ClusteredFace,
  type ExtractedFaceItem,
} from '../vision/photoClustering';
import { AppText, Avatar, Button, Card, Chip, IconButton } from '../components/Common';
import { ActionSheet, type SheetAction } from '../components/ActionSheet/ActionSheet';
import {
  PersonAssignModal,
  type AssignDecision,
  type OtherUnknownOption,
} from '../components/SmartImport/PersonAssignModal';
import { TeacherPickerModal } from '../components/SmartImport/TeacherPickerModal';
import { colors, gradients, radius, tones } from '../theme';
import { MAX_PHOTOS } from '../utils/slots';

type MatchedCard = {
  teacherId: string;
  faces: ClusteredFace[];
  availableSlots: number;
  assignedByTarget?: boolean;
};

type UnknownCard = {
  id: string;
  kind: 'unknown-group' | 'unknown-single';
  faces: ClusteredFace[];
  nearMatch?: CandidateHint;
  decision: AssignDecision;
};

type PhotoSheetState = {
  cardKind: 'matched' | 'unknown';
  cardId: string;
  face: ClusteredFace;
} | null;

type GroupSheetState = {
  teacherId: string;
} | null;

type PickerState =
  | { kind: 'matched-group'; teacherId: string }
  | { kind: 'single-face'; cardKind: 'matched' | 'unknown'; cardId: string; faceId: string }
  | null;

type Stage = 'analyzing' | 'review' | 'empty';

export default function SmartImportScreen({
  assets,
  targetTeacherId,
}: {
  assets: { uri: string }[];
  targetTeacherId?: string;
}) {
  const insets = useSafeAreaInsets();
  const { teachers, settings, applySmartImport } = useAppData();
  const { pop, setBackGuard } = useNav();

  const [currentAssets, setCurrentAssets] = useState(assets);
  const [stage, setStage] = useState<Stage>('analyzing');
  const [progress, setProgress] = useState({ done: 0, total: assets.length, found: 0 });
  const [currentUri, setCurrentUri] = useState<string | null>(assets[0]?.uri ?? null);
  const [skipReasons, setSkipReasons] = useState<string[]>([]);
  const [showSkipped, setShowSkipped] = useState(false);
  const [batchDups, setBatchDups] = useState(0);

  const [refs, setRefs] = useState<Reference[]>([]);
  const [matchedCards, setMatchedCards] = useState<MatchedCard[]>([]);
  const [unknownCards, setUnknownCards] = useState<UnknownCard[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [saving, setSaving] = useState(false);
  const [wizardQueue, setWizardQueue] = useState<string[]>([]);
  const [wizardIndex, setWizardIndex] = useState(0);
  const [singleAssignId, setSingleAssignId] = useState<string | null>(null);
  const [photoSheet, setPhotoSheet] = useState<PhotoSheetState>(null);
  const [groupSheet, setGroupSheet] = useState<GroupSheetState>(null);
  const [picker, setPicker] = useState<PickerState>(null);

  const cancelledRef = useRef(false);
  const customIdRef = useRef(1);
  const teachersRef = useRef(teachers);
  teachersRef.current = teachers;
  const thresholdRef = useRef(settings.threshold);
  thresholdRef.current = settings.threshold;

  const teacherById = useMemo(
    () => new Map(teachers.map((t) => [t.id, t])),
    [teachers]
  );

  const runAnalysis = useCallback(
    async (inputAssets: { uri: string }[]) => {
      cancelledRef.current = false;
      setStage('analyzing');
      setProgress({ done: 0, total: inputAssets.length, found: 0 });
      setCurrentUri(inputAssets[0]?.uri ?? null);
      setSkipReasons([]);
      setShowSkipped(false);
      setBatchDups(0);
      setMatchedCards([]);
      setUnknownCards([]);
      setSelectedIds(new Set());
      setWizardQueue([]);
      setSingleAssignId(null);

      const extracted: ExtractedFaceItem[] = [];
      const skips: string[] = [];

      for (let i = 0; i < inputAssets.length; i += 1) {
        if (cancelledRef.current) return;
        const uri = inputAssets[i].uri;
        setCurrentUri(uri);
        await new Promise<void>((r) => setTimeout(r, 0));

        try {
          const faces = await autoFacePhotos(uri);
          for (let fi = 0; fi < faces.length; fi += 1) {
            extracted.push({
              id: `face-${i}-${fi}-${customIdRef.current++}`,
              sourceIndex: i,
              faceIndex: fi,
              thumb: faces[fi].thumb,
              embedding: faces[fi].embedding,
            });
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : 'Не удалось обработать фото.';
          skips.push(`Фото ${i + 1}: ${msg}`);
        }

        if (cancelledRef.current) return;
        setProgress({ done: i + 1, total: inputAssets.length, found: extracted.length });
      }

      if (cancelledRef.current) return;
      if (extracted.length === 0) {
        setSkipReasons(skips);
        setStage('empty');
        return;
      }

      let dbRefs: Reference[] = [];
      try {
        const modelVersion = faceEmbedder.modelVersion;
        const stored = await photoRepository.listReferences(modelVersion);
        dbRefs = stored.map((r) => ({ teacherId: r.teacherId, vector: r.vector }));
      } catch (e) {
        console.warn('SmartImport: не удалось загрузить эталоны', e);
      }

      if (cancelledRef.current) return;

      // Предварительный проход для подгрузки существующих картинок только у потенциально совпавших учителей.
      const baseMeta = teachersRef.current.map((t) => ({
        id: t.id,
        photosCount: t.photosCount,
        department: t.department,
      }));
      const prelim = clusterBatchFaces(
        extracted,
        dbRefs,
        baseMeta,
        thresholdRef.current,
        { targetTeacherId }
      );

      const imageMeta = new Map<string, string[]>();
      for (const m of prelim.matched) {
        try {
          const rows = await photoRepository.listByTeacher(m.teacherId);
          imageMeta.set(m.teacherId, rows.map((r) => r.image));
        } catch {
          // ignore
        }
      }

      const fullMeta = teachersRef.current.map((t) => ({
        id: t.id,
        photosCount: t.photosCount,
        department: t.department,
        existingImages: imageMeta.get(t.id),
      }));

      const clustered = clusterBatchFaces(
        extracted,
        dbRefs,
        fullMeta,
        thresholdRef.current,
        { targetTeacherId }
      );

      if (cancelledRef.current) return;

      const initialSelected = new Set<string>();
      const nextMatched: MatchedCard[] = clustered.matched.map((m) => {
        let taken = 0;
        for (const face of m.faces) {
          if (!face.isDuplicateInDb && taken < m.availableSlots) {
            initialSelected.add(face.id);
            taken += 1;
          }
        }
        return {
          teacherId: m.teacherId,
          faces: m.faces,
          availableSlots: m.availableSlots,
          assignedByTarget: m.assignedByTarget,
        };
      });

      const nextUnknown: UnknownCard[] = [
        ...clustered.unknownGroups.map((g) => {
          for (const f of g.faces) initialSelected.add(f.id);
          return {
            id: g.id,
            kind: 'unknown-group' as const,
            faces: g.faces,
            nearMatch: g.nearMatch,
            decision: { type: 'pending' } as AssignDecision,
          };
        }),
        ...clustered.unknownSingles.map((s) => {
          for (const f of s.faces) initialSelected.add(f.id);
          return {
            id: s.id,
            kind: 'unknown-single' as const,
            faces: s.faces,
            nearMatch: s.nearMatch,
            decision: { type: 'pending' } as AssignDecision,
          };
        }),
      ];

      setRefs(dbRefs);
      setSkipReasons(skips);
      setBatchDups(clustered.batchDuplicatesSkipped);
      setMatchedCards(nextMatched);
      setUnknownCards(nextUnknown);
      setSelectedIds(initialSelected);
      setStage('review');
    },
    [targetTeacherId]
  );

  useEffect(() => {
    void runAnalysis(currentAssets);
    return () => {
      cancelledRef.current = true;
    };
  }, [currentAssets, runAnalysis]);

  const confirmExit = useCallback(() => {
    if (saving) return;
    if (stage === 'analyzing') {
      cancelledRef.current = true;
      pop();
      return;
    }
    if (stage === 'empty') {
      pop();
      return;
    }
    Alert.alert('Закрыть разбор фото?', 'Выбранные группы и имена не будут сохранены.', [
      { text: 'Остаться', style: 'cancel' },
      { text: 'Выйти', style: 'destructive', onPress: pop },
    ]);
  }, [saving, stage, pop]);

  useEffect(() => {
    setBackGuard(() => {
      if (saving) return true;
      confirmExit();
      return true;
    });
    return () => setBackGuard(null);
  }, [setBackGuard, saving, confirmExit]);

  const pickAnotherBatch = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 30,
        quality: 1,
      });
      if (result.canceled || result.assets.length === 0) return;
      setCurrentAssets(result.assets.slice(0, 30).map((a) => ({ uri: a.uri })));
    } catch (error) {
      Alert.alert(
        'Ошибка',
        error instanceof Error ? error.message : 'Не удалось открыть галерею.'
      );
    }
  };

  const toggleFace = (faceId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(faceId)) next.delete(faceId);
      else next.add(faceId);
      return next;
    });
  };

  const toggleAllInMatched = (teacherId: string) => {
    const card = matchedCards.find((c) => c.teacherId === teacherId);
    if (!card) return;
    const allChecked = card.faces.every((f) => selectedIds.has(f.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allChecked) {
        for (const f of card.faces) next.delete(f.id);
      } else {
        let taken = 0;
        for (const f of card.faces) {
          if (!f.isDuplicateInDb && taken < card.availableSlots) {
            next.add(f.id);
            taken += 1;
          }
        }
      }
      return next;
    });
  };

  const addFacesToMatched = (teacherId: string, faces: ClusteredFace[]) => {
    const meta = teacherById.get(teacherId);
    const availableSlots = Math.max(0, MAX_PHOTOS - (meta?.photosCount ?? 0));
    setMatchedCards((prev) => {
      const existing = prev.find((c) => c.teacherId === teacherId);
      if (existing) {
        return prev.map((c) =>
          c.teacherId === teacherId ? { ...c, faces: [...c.faces, ...faces] } : c
        );
      }
      return [...prev, { teacherId, faces, availableSlots }];
    });
  };

  const removeFaceFromCard = (cardKind: 'matched' | 'unknown', cardId: string, faceId: string) => {
    if (cardKind === 'matched') {
      setMatchedCards((prev) =>
        prev
          .map((c) =>
            c.teacherId === cardId ? { ...c, faces: c.faces.filter((f) => f.id !== faceId) } : c
          )
          .filter((c) => c.faces.length > 0)
      );
    } else {
      setUnknownCards((prev) =>
        prev
          .map((c) => {
            if (c.id !== cardId) return c;
            const remaining = c.faces.filter((f) => f.id !== faceId);
            return {
              ...c,
              faces: remaining,
              kind: remaining.length >= 2 ? ('unknown-group' as const) : ('unknown-single' as const),
            };
          })
          .filter((c) => c.faces.length > 0)
      );
    }
  };

  const splitFaceOut = (cardKind: 'matched' | 'unknown', cardId: string, face: ClusteredFace) => {
    removeFaceFromCard(cardKind, cardId, face.id);
    const newId = `unk-split-${customIdRef.current++}`;
    setUnknownCards((prev) => [
      ...prev,
      {
        id: newId,
        kind: 'unknown-single',
        faces: [{ ...face, isDuplicateInDb: false, lowConfidence: false }],
        decision: { type: 'pending' },
      },
    ]);
    setSelectedIds((prev) => new Set(prev).add(face.id));
  };

  const reassignSingleFaceToTeacher = (
    cardKind: 'matched' | 'unknown',
    cardId: string,
    faceId: string,
    targetId: string
  ) => {
    if (cardKind === 'matched' && cardId === targetId) return;
    const sourceFace =
      cardKind === 'matched'
        ? matchedCards.find((c) => c.teacherId === cardId)?.faces.find((f) => f.id === faceId)
        : unknownCards.find((c) => c.id === cardId)?.faces.find((f) => f.id === faceId);
    if (!sourceFace) return;
    removeFaceFromCard(cardKind, cardId, faceId);
    addFacesToMatched(targetId, [{ ...sourceFace, isDuplicateInDb: false, lowConfidence: false }]);
    setSelectedIds((prev) => new Set(prev).add(faceId));
  };

  const reassignMatchedGroup = (fromTeacherId: string, toTeacherId: string) => {
    if (fromTeacherId === toTeacherId) return;
    const card = matchedCards.find((c) => c.teacherId === fromTeacherId);
    if (!card) return;
    const active = card.faces.filter((f) => selectedIds.has(f.id));
    const toMove = active.length > 0 ? active : card.faces;
    const movedIds = new Set(toMove.map((f) => f.id));

    setMatchedCards((prev) => {
      const stripped = prev
        .map((c) =>
          c.teacherId === fromTeacherId
            ? { ...c, faces: c.faces.filter((f) => !movedIds.has(f.id)) }
            : c
        )
        .filter((c) => c.faces.length > 0);
      const existingTarget = stripped.find((c) => c.teacherId === toTeacherId);
      const cleanFaces = toMove.map((f) => ({ ...f, isDuplicateInDb: false, lowConfidence: false }));
      if (existingTarget) {
        return stripped.map((c) =>
          c.teacherId === toTeacherId ? { ...c, faces: [...c.faces, ...cleanFaces] } : c
        );
      }
      const meta = teacherById.get(toTeacherId);
      return [
        ...stripped,
        {
          teacherId: toTeacherId,
          faces: cleanFaces,
          availableSlots: Math.max(0, MAX_PHOTOS - (meta?.photosCount ?? 0)),
        },
      ];
    });
  };

  const convertMatchedToUnknown = (teacherId: string) => {
    const card = matchedCards.find((c) => c.teacherId === teacherId);
    if (!card) return;
    setMatchedCards((prev) => prev.filter((c) => c.teacherId !== teacherId));
    const newId = `unk-conv-${customIdRef.current++}`;
    setUnknownCards((prev) => [
      {
        id: newId,
        kind: card.faces.length >= 2 ? 'unknown-group' : 'unknown-single',
        faces: card.faces.map((f) => ({ ...f, isDuplicateInDb: false, lowConfidence: false })),
        decision: { type: 'pending' },
      },
      ...prev,
    ]);
    setSingleAssignId(newId);
  };

  const setUnknownDecision = (cardId: string, decision: AssignDecision) => {
    setUnknownCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, decision } : c))
    );
  };

  const mergeUnknownCards = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setUnknownCards((prev) => {
      const src = prev.find((c) => c.id === sourceId);
      const dst = prev.find((c) => c.id === targetId);
      if (!src || !dst) return prev;
      const merged = [...dst.faces, ...src.faces];
      return prev
        .filter((c) => c.id !== sourceId)
        .map((c) =>
          c.id === targetId
            ? {
                ...c,
                faces: merged,
                kind: merged.length >= 2 ? ('unknown-group' as const) : ('unknown-single' as const),
              }
            : c
        );
    });
  };

  const activeAssignCardId =
    singleAssignId ?? (wizardQueue.length > 0 ? wizardQueue[wizardIndex] ?? null : null);
  const activeAssignCard = activeAssignCardId
    ? unknownCards.find((c) => c.id === activeAssignCardId) ?? null
    : null;
  const isWizardMode = singleAssignId === null && wizardQueue.length > 0 && activeAssignCard !== null;

  const advanceWizard = () => {
    if (singleAssignId !== null) {
      setSingleAssignId(null);
      return;
    }
    const nextIdx = wizardIndex + 1;
    if (nextIdx >= wizardQueue.length) {
      setWizardQueue([]);
      setWizardIndex(0);
    } else {
      setWizardIndex(nextIdx);
    }
  };

  const closeAssignModal = () => {
    setSingleAssignId(null);
    setWizardQueue([]);
    setWizardIndex(0);
  };

  const startWizard = () => {
    const queue = unknownCards
      .filter((c) => c.decision.type === 'pending')
      .sort((a, b) => (a.kind === b.kind ? b.faces.length - a.faces.length : a.kind === 'unknown-group' ? -1 : 1))
      .map((c) => c.id);
    if (queue.length === 0) return;
    setSingleAssignId(null);
    setWizardQueue(queue);
    setWizardIndex(0);
  };

  const unknownGroups = useMemo(
    () => unknownCards.filter((c) => c.kind === 'unknown-group'),
    [unknownCards]
  );
  const unknownSingles = useMemo(
    () => unknownCards.filter((c) => c.kind === 'unknown-single'),
    [unknownCards]
  );
  const pendingUnknowns = useMemo(
    () => unknownCards.filter((c) => c.decision.type === 'pending'),
    [unknownCards]
  );

  // Живой подсчет занятых слотов по каждому учителю (без учета текущей открытой карточки).
  const usedSlotsByTeacherId = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of matchedCards) {
      const count = c.faces.filter((f) => selectedIds.has(f.id)).length;
      if (count > 0) map.set(c.teacherId, (map.get(c.teacherId) ?? 0) + count);
    }
    for (const c of unknownCards) {
      if (c.id === activeAssignCardId) continue;
      if (c.decision.type === 'existing') {
        const count = c.faces.filter((f) => selectedIds.has(f.id)).length;
        if (count > 0) map.set(c.decision.teacherId, (map.get(c.decision.teacherId) ?? 0) + count);
      }
    }
    return map;
  }, [matchedCards, unknownCards, selectedIds, activeAssignCardId]);

  const summary = useMemo(() => {
    let totalFaces = 0;
    for (const c of matchedCards) totalFaces += c.faces.length;
    for (const c of unknownCards) totalFaces += c.faces.length;

    const existingPhotos = new Map<string, { image: string; embedding: ClusteredFace['embedding'] }[]>();
    for (const c of matchedCards) {
      const picked = c.faces.filter((f) => selectedIds.has(f.id));
      if (picked.length > 0) {
        existingPhotos.set(c.teacherId, [
          ...(existingPhotos.get(c.teacherId) ?? []),
          ...picked.map((f) => ({ image: f.thumb, embedding: f.embedding })),
        ]);
      }
    }

    const createList: SmartImportSavePlan['createNew'] = [];
    for (const c of unknownCards) {
      const picked = c.faces.filter((f) => selectedIds.has(f.id));
      if (picked.length === 0) continue;
      if (c.decision.type === 'existing') {
        existingPhotos.set(c.decision.teacherId, [
          ...(existingPhotos.get(c.decision.teacherId) ?? []),
          ...picked.map((f) => ({ image: f.thumb, embedding: f.embedding })),
        ]);
      } else if (c.decision.type === 'create' && c.decision.fullName.trim()) {
        createList.push({
          input: {
            fullName: c.decision.fullName.trim(),
            department: c.decision.department.trim(),
            description: c.decision.description.trim(),
          },
          photos: picked.slice(0, MAX_PHOTOS).map((f) => ({ image: f.thumb, embedding: f.embedding })),
        });
      }
    }

    let readyPhotos = 0;
    for (const [tid, list] of existingPhotos.entries()) {
      const meta = teacherById.get(tid);
      const free = Math.max(0, MAX_PHOTOS - (meta?.photosCount ?? 0));
      readyPhotos += Math.min(list.length, free);
    }
    for (const item of createList) readyPhotos += item.photos.length;

    const plan: SmartImportSavePlan = {
      appendToExisting: Array.from(existingPhotos.entries()).map(([teacherId, photos]) => ({
        teacherId,
        photos,
      })),
      createNew: createList,
    };

    return {
      totalFaces,
      readyPhotos,
      newTeachers: createList.length,
      updatedTeachers: plan.appendToExisting.length,
      plan,
    };
  }, [matchedCards, unknownCards, selectedIds, teacherById]);

  const handleSave = async () => {
    if (saving || summary.readyPhotos === 0) return;
    setSaving(true);
    try {
      const res = await applySmartImport(summary.plan);
      const lines = [
        `Добавлено фото: ${res.photosAdded}`,
        res.teachersCreated > 0 ? `Создано преподавателей: ${res.teachersCreated}` : null,
        res.teachersUpdated > 0 ? `Обновлено карточек: ${res.teachersUpdated}` : null,
        res.skippedDuplicates > 0 ? `Пропущено дубликатов: ${res.skippedDuplicates}` : null,
        res.skippedByLimit > 0 ? `Не поместилось по лимиту: ${res.skippedByLimit}` : null,
      ].filter(Boolean);
      Alert.alert('Готово', lines.join('\n'));
      pop();
    } catch (error) {
      setSaving(false);
      Alert.alert(
        'Не удалось сохранить',
        error instanceof Error ? error.message : 'Попробуйте еще раз.'
      );
    }
  };

  const otherUnknownOptions: OtherUnknownOption[] = useMemo(() => {
    if (!activeAssignCard) return [];
    return unknownCards
      .filter((c) => c.id !== activeAssignCard.id && c.decision.type !== 'skip')
      .map((c, idx) => ({
        id: c.id,
        label:
          c.decision.type === 'create'
            ? c.decision.fullName
            : c.decision.type === 'existing'
              ? teacherById.get(c.decision.teacherId)?.fullName ?? `Группа ${idx + 1}`
              : c.kind === 'unknown-group'
                ? `Неизвестная группа #${idx + 1}`
                : `Одиночное фото #${idx + 1}`,
        faces: c.faces,
      }));
  }, [activeAssignCard, unknownCards, teacherById]);

  const photoSheetActions = (): SheetAction[] => {
    if (!photoSheet) return [];
    const { cardKind, cardId, face } = photoSheet;
    const isChecked = selectedIds.has(face.id);
    const parentFaces =
      cardKind === 'matched'
        ? matchedCards.find((c) => c.teacherId === cardId)?.faces ?? []
        : unknownCards.find((c) => c.id === cardId)?.faces ?? [];
    const actions: SheetAction[] = [
      {
        label: isChecked ? 'Снять выбор' : 'Выбрать фото',
        icon: isChecked ? 'close-circle-outline' : 'checkmark-circle-outline',
        onPress: () => toggleFace(face.id),
      },
      {
        label: 'Перенести к другому преподавателю',
        icon: 'swap-horizontal-outline',
        onPress: () => setPicker({ kind: 'single-face', cardKind, cardId, faceId: face.id }),
      },
    ];
    if (parentFaces.length >= 2) {
      actions.push({
        label: 'Отделить как неизвестное',
        icon: 'cut-outline',
        onPress: () => splitFaceOut(cardKind, cardId, face),
      });
    }
    return actions;
  };

  const groupSheetActions = (): SheetAction[] => {
    if (!groupSheet) return [];
    const card = matchedCards.find((c) => c.teacherId === groupSheet.teacherId);
    if (!card) return [];
    const allChecked = card.faces.every((f) => selectedIds.has(f.id));
    return [
      {
        label: allChecked ? 'Снять выбор со всех' : 'Выбрать подходящие',
        icon: allChecked ? 'close-circle-outline' : 'checkmark-done-outline',
        onPress: () => toggleAllInMatched(groupSheet.teacherId),
      },
      {
        label: 'Другой преподаватель',
        icon: 'swap-horizontal-outline',
        onPress: () => setPicker({ kind: 'matched-group', teacherId: groupSheet.teacherId }),
      },
      {
        label: 'Создать как нового',
        icon: 'person-add-outline',
        onPress: () => convertMatchedToUnknown(groupSheet.teacherId),
      },
    ];
  };

  const pickerSimMap = useMemo(() => {
    if (!picker) return undefined;
    let targetFaces: ClusteredFace[] = [];
    if (picker.kind === 'matched-group') {
      targetFaces = matchedCards.find((c) => c.teacherId === picker.teacherId)?.faces ?? [];
    } else {
      const source =
        picker.cardKind === 'matched'
          ? matchedCards.find((c) => c.teacherId === picker.cardId)?.faces ?? []
          : unknownCards.find((c) => c.id === picker.cardId)?.faces ?? [];
      targetFaces = source.filter((f) => f.id === picker.faceId);
    }
    return rankTeachersForFaces(
      targetFaces,
      refs,
      teachers.map((t) => t.id)
    );
  }, [picker, matchedCards, unknownCards, refs, teachers]);

  const progressRatio = progress.total > 0 ? progress.done / progress.total : 0;

  if (stage === 'analyzing') {
    return (
      <View style={[styles.centerRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.analyzingCard}>
          {currentUri ? (
            <Image source={{ uri: currentUri }} style={styles.analyzingPreview} resizeMode="cover" />
          ) : (
            <View style={[styles.analyzingPreview, styles.analyzingPlaceholder]}>
              <Ionicons name="images-outline" size={44} color={colors.primary} />
            </View>
          )}
          <ActivityIndicator color={colors.primary} size="large" style={{ marginTop: 12 }} />
          <AppText variant="h2" center style={{ marginTop: 8 }}>
            Ищем и группируем лица
          </AppText>
          <AppText variant="body" center>
            {progress.done < progress.total
              ? `Анализ фото ${Math.min(progress.done + 1, progress.total)} из ${progress.total} · найдено лиц: ${progress.found}`
              : 'Сравниваем с базой и собираем группы…'}
          </AppText>
          <View style={styles.progressTrack}>
            <LinearGradient
              colors={gradients.primary}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[styles.progressFill, { width: `${Math.max(6, Math.round(progressRatio * 100))}%` }]}
            />
          </View>
          <Button
            title="Отмена"
            variant="soft"
            onPress={() => {
              cancelledRef.current = true;
              pop();
            }}
            style={{ marginTop: 12, alignSelf: 'stretch' }}
          />
        </View>
      </View>
    );
  }

  if (stage === 'empty') {
    return (
      <View style={[styles.centerRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24 }]}>
        <View style={[styles.emptyIcon, { backgroundColor: tones.peach.bg }]}>
          <Ionicons name="sad-outline" size={48} color={tones.peach.fg} />
        </View>
        <AppText variant="h2" center style={{ marginTop: 16 }}>
          Подходящих лиц не нашлось
        </AppText>
        <AppText variant="body" center style={{ marginTop: 6 }}>
          Попробуйте выбрать более четкие снимки с хорошо видимым лицом.
        </AppText>
        {skipReasons.length > 0 ? (
          <Card style={styles.emptyReasons}>
            {skipReasons.slice(0, 6).map((reason, idx) => (
              <AppText key={`er-${idx}`} variant="caption">
                {reason}
              </AppText>
            ))}
            {skipReasons.length > 6 ? (
              <AppText variant="caption">И еще пропущено: {skipReasons.length - 6}</AppText>
            ) : null}
          </Card>
        ) : null}
        <Button
          title="Выбрать другие фото"
          icon="images-outline"
          onPress={() => void pickAnotherBatch()}
          style={{ marginTop: 20, alignSelf: 'stretch' }}
        />
        <Button
          title="Назад"
          variant="soft"
          onPress={pop}
          style={{ marginTop: 10, alignSelf: 'stretch' }}
        />
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <IconButton icon="chevron-back" onPress={confirmExit} size={42} />
        <AppText variant="h2" style={{ flex: 1 }}>
          Разбор фото
        </AppText>
        <Chip label={`${summary.totalFaces} лиц`} tone="lilac" icon="scan-outline" />
        <IconButton icon="images-outline" onPress={() => void pickAnotherBatch()} size={42} />
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.scroll, { paddingBottom: 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.summaryStrip}>
          <Chip label={`В базе: ${matchedCards.length}`} tone="mint" icon="checkmark-circle-outline" />
          <Chip label={`Новые группы: ${unknownGroups.length}`} tone="lilac" icon="people-outline" />
          <Chip label={`Одиночные: ${unknownSingles.length}`} tone="sky" icon="person-outline" />
        </View>

        {skipReasons.length > 0 || batchDups > 0 ? (
          <Pressable
            onPress={() => setShowSkipped((v) => !v)}
            style={styles.notice}
          >
            <View style={styles.noticeHead}>
              <Ionicons name="information-circle-outline" size={18} color={tones.peach.fg} />
              <AppText variant="caption" color={tones.peach.fg} style={{ flex: 1 }}>
                {[
                  skipReasons.length > 0 ? `Пропущено фото: ${skipReasons.length}` : null,
                  batchDups > 0 ? `Дубликатов в выборе: ${batchDups}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </AppText>
              {skipReasons.length > 0 ? (
                <Ionicons
                  name={showSkipped ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={tones.peach.fg}
                />
              ) : null}
            </View>
            {showSkipped && skipReasons.length > 0 ? (
              <View style={{ marginTop: 8, gap: 4 }}>
                {skipReasons.slice(0, 10).map((r, i) => (
                  <AppText key={`sk-${i}`} variant="caption">
                    {r}
                  </AppText>
                ))}
                {skipReasons.length > 10 ? (
                  <AppText variant="caption">И еще: {skipReasons.length - 10}</AppText>
                ) : null}
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {matchedCards.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionDot, { backgroundColor: tones.mint.solid }]} />
              <AppText variant="h3">Найдены в базе</AppText>
            </View>
            {matchedCards.map((card) => {
              const teacher = teacherById.get(card.teacherId);
              if (!teacher) return null;
              const checkedCount = card.faces.filter((f) => selectedIds.has(f.id)).length;
              const hasLow = card.faces.some((f) => f.lowConfidence);
              const overLimit = checkedCount > card.availableSlots;
              const sims = card.faces.filter((f) => !f.isDuplicateInDb).map((f) => f.similarityToGroup);
              const minSim = sims.length > 0 ? Math.min(...sims) : null;
              const maxSim = sims.length > 0 ? Math.max(...sims) : null;
              const simLabel =
                card.assignedByTarget
                  ? 'из карточки'
                  : minSim !== null && maxSim !== null
                    ? minSim === maxSim || Math.round(minSim * 100) === Math.round(maxSim * 100)
                      ? `${Math.round(maxSim * 100)}%`
                      : `${Math.round(minSim * 100)}-${Math.round(maxSim * 100)}%`
                    : null;

              return (
                <Card key={card.teacherId} style={styles.groupCard}>
                  <View style={styles.cardTop}>
                    <Avatar id={teacher.id} name={teacher.fullName} uri={teacher.avatar} size={48} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <AppText variant="h3" numberOfLines={1}>
                        {teacher.fullName}
                      </AppText>
                      <AppText variant="caption" numberOfLines={1}>
                        {teacher.department || 'Кафедра не указана'}
                      </AppText>
                    </View>
                    <Pressable onPress={() => toggleAllInMatched(card.teacherId)} hitSlop={8}>
                      <Ionicons
                        name={checkedCount > 0 ? 'checkmark-circle' : 'ellipse-outline'}
                        size={26}
                        color={checkedCount > 0 ? tones.mint.solid : colors.muted}
                      />
                    </Pressable>
                  </View>

                  <View style={styles.chipRow}>
                    <Chip
                      label={checkedCount > 0 ? `+${checkedCount} фото` : '0 выбрано'}
                      tone={checkedCount > 0 ? 'mint' : 'neutral'}
                    />
                    {simLabel ? <Chip label={simLabel} tone={hasLow ? 'peach' : 'mint'} /> : null}
                    {hasLow ? <Chip label="Проверьте" tone="peach" icon="alert-circle-outline" /> : null}
                    {card.availableSlots === 0 ? (
                      <Chip label={`Лимит ${MAX_PHOTOS}/${MAX_PHOTOS}`} tone="neutral" />
                    ) : overLimit ? (
                      <Chip label={`Поместится ${card.availableSlots}`} tone="peach" />
                    ) : null}
                  </View>

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.faceStrip}
                  >
                    {card.faces.map((face) => {
                      const checked = selectedIds.has(face.id);
                      return (
                        <Pressable
                          key={face.id}
                          onPress={() => toggleFace(face.id)}
                          onLongPress={() =>
                            setPhotoSheet({ cardKind: 'matched', cardId: card.teacherId, face })
                          }
                          delayLongPress={260}
                          style={[
                            styles.thumbBox,
                            checked ? styles.thumbCheckedMint : styles.thumbUnchecked,
                          ]}
                        >
                          <Image
                            source={{ uri: photoDataUri(face.thumb) }}
                            style={[styles.thumbImg, { opacity: checked ? 1 : 0.35 }]}
                            resizeMode="cover"
                          />
                          <View
                            pointerEvents="none"
                            style={[
                              styles.thumbCheck,
                              { backgroundColor: checked ? tones.mint.solid : colors.scrim },
                            ]}
                          >
                            <Ionicons
                              name={checked ? 'checkmark' : 'close'}
                              size={12}
                              color={colors.white}
                            />
                          </View>
                          {face.isDuplicateInDb ? (
                            <View pointerEvents="none" style={styles.thumbTag}>
                              <AppText variant="caption" color={colors.white} style={styles.thumbTagText}>
                                Дубль
                              </AppText>
                            </View>
                          ) : face.lowConfidence && !card.assignedByTarget ? (
                            <View
                              pointerEvents="none"
                              style={[styles.thumbTag, { backgroundColor: 'rgba(180, 90, 40, 0.85)' }]}
                            >
                              <AppText variant="caption" color={colors.white} style={styles.thumbTagText}>
                                {Math.round(face.similarityToGroup * 100)}%
                              </AppText>
                            </View>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <View style={styles.cardActions}>
                    <AppText variant="caption" style={{ flex: 1 }}>
                      Удерживайте фото для переноса
                    </AppText>
                    <Pressable
                      onPress={() => setGroupSheet({ teacherId: card.teacherId })}
                      style={styles.textBtn}
                    >
                      <Ionicons name="ellipsis-horizontal" size={16} color={colors.primary} />
                      <AppText variant="label" color={colors.primary}>
                        Изменить
                      </AppText>
                    </Pressable>
                  </View>
                </Card>
              );
            })}
          </View>
        ) : null}

        {unknownGroups.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionDot, { backgroundColor: tones.lilac.solid }]} />
              <AppText variant="h3">Новые люди · несколько фото</AppText>
            </View>
            {unknownGroups.map((card, idx) => {
              const cover = card.faces[0];
              const checkedCount = card.faces.filter((f) => selectedIds.has(f.id)).length;
              const status = renderDecisionChip(card.decision, teacherById);
              const skipped = card.decision.type === 'skip';
              const nearTeacher = card.nearMatch
                ? teacherById.get(card.nearMatch.teacherId)
                : undefined;

              return (
                <Card key={card.id} style={[styles.groupCard, skipped ? styles.cardSkipped : null]}>
                  <View style={styles.cardTop}>
                    {cover ? (
                      <Image
                        source={{ uri: photoDataUri(cover.thumb) }}
                        style={styles.coverAvatar}
                        resizeMode="cover"
                      />
                    ) : null}
                    <View style={{ flex: 1, gap: 4 }}>
                      <AppText variant="h3" numberOfLines={1}>
                        {card.decision.type === 'create'
                          ? card.decision.fullName
                          : card.decision.type === 'existing'
                            ? teacherById.get(card.decision.teacherId)?.fullName ?? `Группа ${idx + 1}`
                            : `Неизвестный человек ${idx + 1}`}
                      </AppText>
                      <View style={styles.chipRow}>
                        <Chip label={`${checkedCount}/${card.faces.length} фото`} tone="lilac" />
                        <Chip label={status.label} tone={status.tone} />
                      </View>
                    </View>
                  </View>

                  {nearTeacher && card.decision.type === 'pending' ? (
                    <AppText variant="caption" color={tones.peach.fg}>
                      Похоже на {nearTeacher.fullName} ({Math.round(card.nearMatch!.similarity * 100)}%)
                    </AppText>
                  ) : null}

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.faceStrip}
                  >
                    {card.faces.map((face) => {
                      const checked = selectedIds.has(face.id);
                      return (
                        <Pressable
                          key={face.id}
                          onPress={() => toggleFace(face.id)}
                          onLongPress={() =>
                            setPhotoSheet({ cardKind: 'unknown', cardId: card.id, face })
                          }
                          delayLongPress={260}
                          style={[
                            styles.thumbBox,
                            checked ? styles.thumbCheckedLilac : styles.thumbUnchecked,
                          ]}
                        >
                          <Image
                            source={{ uri: photoDataUri(face.thumb) }}
                            style={[styles.thumbImg, { opacity: checked ? 1 : 0.35 }]}
                            resizeMode="cover"
                          />
                          <View
                            pointerEvents="none"
                            style={[
                              styles.thumbCheck,
                              { backgroundColor: checked ? colors.primary : colors.scrim },
                            ]}
                          >
                            <Ionicons
                              name={checked ? 'checkmark' : 'close'}
                              size={12}
                              color={colors.white}
                            />
                          </View>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <View style={styles.cardFooterBtns}>
                    <Pressable
                      onPress={() => setSingleAssignId(card.id)}
                      style={[styles.actionBtn, styles.actionBtnPrimary]}
                    >
                      <Ionicons
                        name={card.decision.type === 'pending' ? 'person-add-outline' : 'create-outline'}
                        size={16}
                        color={colors.primary}
                      />
                      <AppText variant="label" color={colors.primary}>
                        {card.decision.type === 'pending' ? 'Кто это?' : 'Изменить'}
                      </AppText>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        setUnknownDecision(
                          card.id,
                          skipped ? { type: 'pending' } : { type: 'skip' }
                        )
                      }
                      style={styles.actionBtn}
                    >
                      <AppText variant="label" color={colors.muted}>
                        {skipped ? 'Вернуть' : 'Пропустить'}
                      </AppText>
                    </Pressable>
                  </View>
                </Card>
              );
            })}
          </View>
        ) : null}

        {unknownSingles.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionDot, { backgroundColor: tones.sky.solid }]} />
              <AppText variant="h3">Разные неизвестные</AppText>
            </View>
            {unknownSingles.map((card, idx) => {
              const face = card.faces[0];
              if (!face) return null;
              const status = renderDecisionChip(card.decision, teacherById);
              const skipped = card.decision.type === 'skip';
              const nearTeacher = card.nearMatch
                ? teacherById.get(card.nearMatch.teacherId)
                : undefined;

              return (
                <Card key={card.id} style={[styles.singleCard, skipped ? styles.cardSkipped : null]}>
                  <Pressable
                    onPress={() => setSingleAssignId(card.id)}
                    onLongPress={() =>
                      setPhotoSheet({ cardKind: 'unknown', cardId: card.id, face })
                    }
                    delayLongPress={260}
                  >
                    <Image
                      source={{ uri: photoDataUri(face.thumb) }}
                      style={[styles.singleThumb, { opacity: skipped ? 0.45 : 1 }]}
                      resizeMode="cover"
                    />
                  </Pressable>
                  <View style={{ flex: 1, gap: 4 }}>
                    <AppText variant="h3" numberOfLines={1}>
                      {card.decision.type === 'create'
                        ? card.decision.fullName
                        : card.decision.type === 'existing'
                          ? teacherById.get(card.decision.teacherId)?.fullName ?? `Человек ${idx + 1}`
                          : `Неизвестный ${idx + 1}`}
                    </AppText>
                    <Chip label={status.label} tone={status.tone} />
                    {nearTeacher && card.decision.type === 'pending' ? (
                      <AppText variant="caption" color={tones.peach.fg} numberOfLines={1}>
                        Похоже на {nearTeacher.fullName} ({Math.round(card.nearMatch!.similarity * 100)}%)
                      </AppText>
                    ) : null}
                  </View>
                  <View style={styles.singleBtns}>
                    <Pressable
                      onPress={() => setSingleAssignId(card.id)}
                      style={[styles.miniBtn, { backgroundColor: colors.primarySoft }]}
                    >
                      <AppText variant="label" color={colors.primary}>
                        {card.decision.type === 'pending' ? 'Кто это?' : 'Изменить'}
                      </AppText>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        setUnknownDecision(
                          card.id,
                          skipped ? { type: 'pending' } : { type: 'skip' }
                        )
                      }
                      style={styles.miniBtn}
                    >
                      <AppText variant="caption" color={colors.muted}>
                        {skipped ? 'Вернуть' : 'Пропуск'}
                      </AppText>
                    </Pressable>
                  </View>
                </Card>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        {pendingUnknowns.length > 0 ? (
          <>
            <Button
              title={
                pendingUnknowns.length === 1
                  ? 'Указать имя (1)'
                  : `Разобрать неизвестных (${pendingUnknowns.length})`
              }
              icon="sparkles-outline"
              onPress={startWizard}
              disabled={saving}
            />
            {summary.readyPhotos > 0 ? (
              <Button
                title={`Сохранить готовые (${summary.readyPhotos} фото)`}
                variant="soft"
                loading={saving}
                onPress={() => void handleSave()}
              />
            ) : null}
          </>
        ) : summary.readyPhotos > 0 ? (
          <Button
            title={buildSaveLabel(summary.newTeachers, summary.updatedTeachers, summary.readyPhotos)}
            icon="checkmark"
            loading={saving}
            onPress={() => void handleSave()}
          />
        ) : (
          <>
            <Button title="Ничего не выбрано" disabled onPress={() => undefined} />
            <Button
              title="Выбрать другие фото"
              variant="soft"
              icon="images-outline"
              onPress={() => void pickAnotherBatch()}
            />
          </>
        )}
      </View>

      <PersonAssignModal
        visible={activeAssignCard !== null}
        cardId={activeAssignCard?.id ?? null}
        faces={activeAssignCard?.faces ?? []}
        selectedIds={selectedIds}
        decision={activeAssignCard?.decision ?? { type: 'pending' }}
        nearMatch={activeAssignCard?.nearMatch}
        wizard={
          isWizardMode ? { stepIndex: wizardIndex, totalSteps: wizardQueue.length } : undefined
        }
        teachers={teachers}
        refs={refs}
        usedSlotsByTeacherId={usedSlotsByTeacherId}
        otherUnknowns={otherUnknownOptions}
        onToggleFace={toggleFace}
        onSplitFace={(faceId) => {
          if (!activeAssignCard) return;
          const f = activeAssignCard.faces.find((x) => x.id === faceId);
          if (f && activeAssignCard.faces.length >= 2) {
            splitFaceOut('unknown', activeAssignCard.id, f);
          }
        }}
        onCreate={(input) => {
          if (!activeAssignCard) return;
          setUnknownDecision(activeAssignCard.id, { type: 'create', ...input });
          advanceWizard();
        }}
        onAssignExisting={(tid) => {
          if (!activeAssignCard) return;
          setUnknownDecision(activeAssignCard.id, { type: 'existing', teacherId: tid });
          advanceWizard();
        }}
        onMergeInto={(targetId) => {
          if (!activeAssignCard) return;
          mergeUnknownCards(activeAssignCard.id, targetId);
          advanceWizard();
        }}
        onSkip={() => {
          if (!activeAssignCard) return;
          setUnknownDecision(activeAssignCard.id, { type: 'skip' });
          advanceWizard();
        }}
        onClose={closeAssignModal}
      />

      <ActionSheet
        visible={photoSheet !== null}
        title="Действия с фото"
        imageUri={photoSheet ? photoDataUri(photoSheet.face.thumb) : null}
        actions={photoSheetActions()}
        onClose={() => setPhotoSheet(null)}
      />

      <ActionSheet
        visible={groupSheet !== null}
        title={groupSheet ? teacherById.get(groupSheet.teacherId)?.fullName ?? 'Группа' : ''}
        actions={groupSheetActions()}
        onClose={() => setGroupSheet(null)}
      />

      <TeacherPickerModal
        visible={picker !== null}
        title={
          picker?.kind === 'matched-group'
            ? 'Другой преподаватель'
            : 'Перенести фото'
        }
        subtitle="Сортировка по сходству с выбранным лицом"
        teachers={teachers}
        similarityByTeacherId={pickerSimMap}
        usedSlotsByTeacherId={usedSlotsByTeacherId}
        excludeTeacherId={
          picker?.kind === 'matched-group'
            ? picker.teacherId
            : picker?.cardKind === 'matched'
              ? picker.cardId
              : undefined
        }
        onSelect={(tid) => {
          if (!picker) return;
          if (picker.kind === 'matched-group') {
            reassignMatchedGroup(picker.teacherId, tid);
          } else {
            reassignSingleFaceToTeacher(picker.cardKind, picker.cardId, picker.faceId, tid);
          }
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
    </View>
  );
}

function renderDecisionChip(
  decision: AssignDecision,
  teacherById: Map<string, { fullName: string }>
): { label: string; tone: 'peach' | 'mint' | 'lilac' | 'neutral' } {
  if (decision.type === 'pending') return { label: 'Ждет решения', tone: 'peach' };
  if (decision.type === 'skip') return { label: 'Пропущено', tone: 'neutral' };
  if (decision.type === 'create') return { label: 'Новый', tone: 'mint' };
  const name = teacherById.get(decision.teacherId)?.fullName;
  return { label: name ? `К: ${name.split(' ')[0]}` : 'В базу', tone: 'lilac' };
}

function buildSaveLabel(newTeachers: number, updatedTeachers: number, photos: number): string {
  const parts: string[] = [];
  if (newTeachers > 0) parts.push(`+${newTeachers} новых`);
  if (updatedTeachers > 0) parts.push(`обн. ${updatedTeachers}`);
  parts.push(`${photos} фото`);
  return `Сохранить · ${parts.join(' · ')}`;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  centerRoot: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  analyzingCard: {
    width: '100%',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 24,
    gap: 8,
  },
  analyzingPreview: {
    width: 140,
    height: 140,
    borderRadius: radius.lg,
  },
  analyzingPlaceholder: {
    backgroundColor: tones.lilac.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.line,
    overflow: 'hidden',
    marginTop: 10,
  },
  progressFill: { height: '100%', borderRadius: 4 },
  emptyIcon: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyReasons: { width: '100%', marginTop: 16, gap: 6 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  scroll: { paddingHorizontal: 16, gap: 16 },
  summaryStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  notice: {
    backgroundColor: tones.peach.bg,
    borderRadius: radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 138, 91, 0.3)',
  },
  noticeHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  section: { gap: 12 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 },
  sectionDot: { width: 8, height: 8, borderRadius: 4 },
  groupCard: { gap: 12, padding: 14 },
  cardSkipped: { opacity: 0.65 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  coverAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: tones.lilac.bg,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  faceStrip: { gap: 8 },
  thumbBox: {
    width: 76,
    height: 76,
    borderRadius: radius.sm,
    overflow: 'hidden',
    borderWidth: 2,
    backgroundColor: tones.neutral.bg,
  },
  thumbCheckedMint: { borderColor: tones.mint.solid },
  thumbCheckedLilac: { borderColor: colors.primary },
  thumbUnchecked: { borderColor: colors.line },
  thumbImg: { width: '100%', height: '100%' },
  thumbCheck: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbTag: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrim,
    alignItems: 'center',
    paddingVertical: 1,
  },
  thumbTagText: { fontSize: 10, lineHeight: 13 },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  textBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
  },
  cardFooterBtns: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: tones.neutral.bg,
  },
  actionBtnPrimary: {
    flex: 1,
    backgroundColor: colors.primarySoft,
  },
  singleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
  },
  singleThumb: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: tones.sky.bg,
  },
  singleBtns: { alignItems: 'flex-end', gap: 6 },
  miniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: tones.neutral.bg,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: 8,
  },
});
