import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Modal, PanResponder, StyleSheet, View } from 'react-native';
import type { GestureResponderHandlers, LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { FaceRect } from '../../vision/FaceDetector';
import { colors } from '../../theme';
import { AppText, Button, Chip, IconButton } from '../Common';

// Фото, подготовленное к обрезке: размеры настоящие (после нормализации), rect - стартовая рамка.
export type PreparedPhoto = { uri: string; width: number; height: number; rect: FaceRect };

type Props = {
  visible: boolean;
  photo: PreparedPhoto | null;
  position: string; // «Фото 2 из 5»
  approximate: boolean; // рамка подобрана приблизительно (нет настоящего детектора)
  busy: boolean;
  onApply: (rect: FaceRect) => void;
  onSkip: () => void;
  onClose: () => void;
};

type Kind = 'move' | 'tl' | 'tr' | 'bl' | 'br';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const HIT = 52; // зона касания уголка
const DOT = 28; // видимый кружок
const MIN_SCREEN = 60; // минимальный размер рамки на экране, px
const DIM = 'rgba(20, 16, 35, 0.6)';

// Редактор рамки лица: рамка квадратная (в эмбеддинг уходит квадрат),
// ее можно двигать и тянуть за углы.
// Уголки вынесены из рамки в отдельные соседние View: раньше они были вложены
// в рамку, которая сама двигалась и перерисовывалась во время жеста.
export function PhotoCropModal({
  visible,
  photo,
  position,
  approximate,
  busy,
  onApply,
  onSkip,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [box, setBox] = useState<FaceRect | null>(null);

  // Жесты читают актуальные значения через ref, поэтому PanResponder создается один раз.
  const boxRef = useRef<FaceRect | null>(null);
  const startRef = useRef<FaceRect | null>(null);
  const scaleRef = useRef(1);
  const dimsRef = useRef({ w: 1, h: 1 });

  useEffect(() => {
    boxRef.current = photo?.rect ?? null;
    setBox(photo?.rect ?? null);
    if (photo) dimsRef.current = { w: photo.width, h: photo.height };
  }, [photo]);

  const k =
    photo && area.w > 0 && area.h > 0 ? Math.min(area.w / photo.width, area.h / photo.height) : 0;
  scaleRef.current = k;

  const update = useCallback((next: FaceRect) => {
    boxRef.current = next;
    setBox(next);
  }, []);

  const responders = useMemo(() => {
    const make = (kind: Kind) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          startRef.current = boxRef.current ? { ...boxRef.current } : null;
        },
        onPanResponderMove: (_e, g) => {
          const s0 = startRef.current;
          const scale = scaleRef.current;
          if (!s0 || scale <= 0) return;

          const { w: iw, h: ih } = dimsRef.current;
          const dx = g.dx / scale;
          const dy = g.dy / scale;

          if (kind === 'move') {
            update({
              x: clamp(s0.x + dx, 0, Math.max(0, iw - s0.size)),
              y: clamp(s0.y + dy, 0, Math.max(0, ih - s0.size)),
              size: s0.size,
            });
            return;
          }

          // Тянем за угол: противоположный угол стоит на месте, рамка остается квадратом.
          // sx/sy: в какую сторону от якоря растет рамка по каждой оси.
          const sx = kind === 'tr' || kind === 'br' ? 1 : -1;
          const sy = kind === 'bl' || kind === 'br' ? 1 : -1;

          const anchorX = sx === 1 ? s0.x : s0.x + s0.size;
          const anchorY = sy === 1 ? s0.y : s0.y + s0.size;

          // Максимум: пока рамка не упрется в край фото по любой из осей.
          const maxX = sx === 1 ? iw - anchorX : anchorX;
          const maxY = sy === 1 ? ih - anchorY : anchorY;
          const maxS = Math.max(1, Math.min(maxX, maxY));
          const minS = Math.min(maxS, Math.max(24, MIN_SCREEN / scale));

          // Новый размер - среднее от смещений по осям (в сторону роста).
          let s = s0.size + (sx * dx + sy * dy) / 2;
          if (!Number.isFinite(s)) return;
          s = clamp(s, minS, maxS);

          update({
            x: sx === 1 ? anchorX : anchorX - s,
            y: sy === 1 ? anchorY : anchorY - s,
            size: s,
          });
        },
      });

    return {
      move: make('move'),
      tl: make('tl'),
      tr: make('tr'),
      bl: make('bl'),
      br: make('br'),
    };
  }, [update]);

  const onLayout = (e: LayoutChangeEvent) => {
    setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  };

  let editor: React.ReactNode = null;
  if (photo && box && k > 0) {
    const dw = photo.width * k;
    const dh = photo.height * k;
    const ox = (area.w - dw) / 2;
    const oy = (area.h - dh) / 2;
    const bx = ox + box.x * k;
    const by = oy + box.y * k;
    const bs = box.size * k;

    editor = (
      <>
        <Image
          source={{ uri: photo.uri }}
          style={{ position: 'absolute', left: ox, top: oy, width: dw, height: dh }}
        />

        {/* Затемнение вокруг рамки, чтобы лицо было в фокусе */}
        <View pointerEvents="none" style={[styles.dim, { left: ox, top: oy, width: dw, height: by - oy }]} />
        <View
          pointerEvents="none"
          style={[styles.dim, { left: ox, top: by + bs, width: dw, height: oy + dh - (by + bs) }]}
        />
        <View pointerEvents="none" style={[styles.dim, { left: ox, top: by, width: bx - ox, height: bs }]} />
        <View
          pointerEvents="none"
          style={[styles.dim, { left: bx + bs, top: by, width: ox + dw - (bx + bs), height: bs }]}
        />

        {/* Сама рамка - только для перемещения */}
        <View
          {...responders.move.panHandlers}
          style={[styles.box, { left: bx, top: by, width: bs, height: bs }]}
        />

        {/* Уголки - соседи рамки, а не ее дети */}
        <Handle x={bx} y={by} handlers={responders.tl.panHandlers} />
        <Handle x={bx + bs} y={by} handlers={responders.tr.panHandlers} />
        <Handle x={bx} y={by + bs} handlers={responders.bl.panHandlers} />
        <Handle x={bx + bs} y={by + bs} handlers={responders.br.panHandlers} />
      </>
    );
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <View style={[styles.top, { paddingTop: insets.top + 12 }]}>
          <IconButton icon="close" onPress={onClose} />
          <Chip label={position} tone="lilac" />
          <View style={{ width: 46 }} />
        </View>

        {approximate ? (
          <View style={styles.notice}>
            <Chip label="Рамка подобрана приблизительно" tone="lemon" icon="information-circle-outline" />
          </View>
        ) : null}

        <View style={styles.area} onLayout={onLayout}>
          {editor}
        </View>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
          <AppText variant="body" color={colors.white} center style={{ opacity: 0.85 }}>
            Перетащите рамку на лицо и потяните за уголки, чтобы подогнать размер.
          </AppText>
          <View style={styles.actions}>
            <Button title="Пропустить" variant="soft" onPress={onSkip} disabled={busy} style={{ flex: 1 }} />
            <Button
              title="Готово"
              onPress={() => {
                if (box) onApply(box);
              }}
              loading={busy}
              disabled={!box}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Handle({ x, y, handlers }: { x: number; y: number; handlers: GestureResponderHandlers }) {
  return (
    <View
      {...handlers}
      style={[styles.handleHit, { left: x - HIT / 2, top: y - HIT / 2 }]}
    >
      <View pointerEvents="none" style={styles.handleDot} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1B1730' },
  top: {
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  notice: { alignItems: 'center', marginTop: 10 },
  area: { flex: 1, marginVertical: 12 },
  dim: { position: 'absolute', backgroundColor: DIM },
  box: {
    position: 'absolute',
    borderWidth: 3,
    borderColor: colors.white,
    borderRadius: 20,
  },
  handleHit: {
    position: 'absolute',
    width: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    elevation: 10,
  },
  handleDot: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: colors.white,
    borderWidth: 4,
    borderColor: colors.primary,
  },
  bottom: { paddingHorizontal: 16, gap: 14 },
  actions: { flexDirection: 'row', gap: 12 },
});
