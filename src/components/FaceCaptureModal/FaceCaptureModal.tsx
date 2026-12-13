import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { FaceEmbedding } from '../../domain/Recognition';
import { FAIL_TEXT } from '../../vision/FaceEmbedder';
import { STORE_SIZE, toEmbedderInput } from '../../vision/imageSizes';
import { faceEmbedder } from '../../vision';
import { verifyEnrollmentPhoto } from '../../vision/enrollment';
import { colors, tones } from '../../theme';
import { AppText, Button, Chip, IconButton } from '../Common';

// Фронтальная камера: превью зеркальное, а снимок приходит в обычной ориентации.
// true — отражаем снимок так же, как превью, чтобы «чуть влево» на снимке совпадало с тем,
// что человек видел на экране. false — сохранять в обычной ориентации.
// Для текущего движка распознавания разницы нет: он сравнивает и обычное, и отражённое лицо.
const MIRROR_FRONT_CAPTURE = true;

type Props = {
  visible: boolean;
  title: string;
  hint: string;
  onClose: () => void;
  // thumbBase64 — квадрат STORE_SIZE x STORE_SIZE (JPEG, base64 без префикса).
  onCaptured: (thumbBase64: string, embedding: FaceEmbedding) => void;
};

export function FaceCaptureModal({ visible, title, hint, onClose, onCaptured }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);

  const [facing, setFacing] = useState<'back' | 'front'>('front');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setMessage(null);
      setBusy(false);
      setReady(false);
    }
  }, [visible]);

  const granted = permission?.granted ?? false;

  const guideW = Math.min(width * 0.72, 310);
  const guideH = guideW * 1.28;

  const minGuideTop = insets.top + 120;
  const desiredGuideTop = height * 0.27;
  const maxGuideTop = Math.max(minGuideTop, height - insets.bottom - 205 - guideH);

  const guideTop = Math.min(Math.max(desiredGuideTop, minGuideTop), maxGuideTop);

  const capture = async () => {
    if (!cameraRef.current || busy || !ready) return;

    setBusy(true);
    setMessage(null);

    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        shutterSound: false,
      });

      if (!photo) {
        throw new Error('empty-photo');
      }

      // Берём побольше пикселей, чем раньше (720), чтобы итоговое фото было чётким.
      const step1 = await ImageManipulator.manipulateAsync(
        photo.uri,
        [{ resize: { width: 1280 } }],
        {
          format: ImageManipulator.SaveFormat.JPEG,
          compress: 0.9,
        }
      );

      // Вырезаем центральные 72% (точно под размер овальной рамки на экране),
      // чтобы масштаб лица при добавлении совпадал с масштабом при сканировании.
      const side = Math.floor(Math.min(step1.width, step1.height) * 0.72);

      const step2 = await ImageManipulator.manipulateAsync(
        step1.uri,
        [
          {
            crop: {
              originX: Math.max(0, Math.floor((step1.width - side) / 2)),
              originY: Math.max(0, Math.floor((step1.height - side) / 2)),
              width: side,
              height: side,
            },
          },
          { resize: { width: STORE_SIZE, height: STORE_SIZE } },
        ],
        {
          format: ImageManipulator.SaveFormat.JPEG,
          compress: 0.9,
          base64: true,
        }
      );

      if (!step2.base64) {
        throw new Error('processed-image-empty');
      }

      let finalBase64: string = step2.base64;
      if (facing === 'front' && MIRROR_FRONT_CAPTURE) {
        const flipped = await ImageManipulator.manipulateAsync(
          step2.uri,
          [{ flip: ImageManipulator.FlipType.Horizontal }],
          { format: ImageManipulator.SaveFormat.JPEG, compress: 0.9, base64: true }
        );
        if (!flipped.base64) {
          throw new Error('flipped-image-empty');
        }
        finalBase64 = flipped.base64;
      }

      // Настоящий детектор: на снимке должно быть целое лицо почти анфас.
      const check = await verifyEnrollmentPhoto(finalBase64, STORE_SIZE);
      if (!check.ok) {
        setMessage(check.message);
        return;
      }

      const result = await faceEmbedder.embed(await toEmbedderInput(finalBase64));

      if (!result.ok) {
        setMessage(FAIL_TEXT[result.reason]);
        return;
      }

      onCaptured(finalBase64, result.embedding);
    } catch (error) {
      console.warn('FaceCaptureModal.capture failed', error);
      setMessage('Не удалось сделать снимок. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        {granted ? (
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing={facing}
            flash="off"
            animateShutter={false}
            mute
            onCameraReady={() => setReady(true)}
          />
        ) : (
          <View style={styles.permission}>
            <AppText variant="h2" color={colors.white} center>
              Нужен доступ к камере
            </AppText>

            <Button
              title="Разрешить"
              onPress={() => {
                void requestPermission();
              }}
              style={{ marginTop: 16 }}
            />
          </View>
        )}

        <View
          pointerEvents="none"
          style={[
            styles.guideWrap,
            {
              top: guideTop,
              height: guideH,
            },
          ]}
        >
          <View
            style={[
              styles.guide,
              {
                width: guideW,
                height: guideH,
                borderRadius: guideW / 2,
              },
            ]}
          />
        </View>

        <View style={[styles.top, { paddingTop: insets.top + 12 }]}>
          <IconButton icon="close" onPress={onClose} />

          <Chip label={title} tone="lilac" />

          <IconButton
            icon="camera-reverse-outline"
            onPress={() => {
              setReady(false);
              setFacing((current) => (current === 'back' ? 'front' : 'back'));
            }}
          />
        </View>

        <View
          style={[
            styles.bottom,
            {
              paddingBottom: insets.bottom + 24,
            },
          ]}
        >
          {message ? (
            <View
              style={[
                styles.banner,
                {
                  backgroundColor: tones.peach.bg,
                },
              ]}
            >
              <Ionicons name="alert-circle" size={18} color={tones.peach.fg} />

              <AppText variant="label" color={tones.peach.fg} style={{ flexShrink: 1 }}>
                {message}
              </AppText>
            </View>
          ) : (
            <AppText variant="body" color={colors.white} center style={styles.hint}>
              {hint}
            </AppText>
          )}

          <Pressable
            onPress={() => {
              void capture();
            }}
            disabled={busy || !ready}
            style={({ pressed }) => [
              styles.shutter,
              {
                opacity: busy || !ready ? 0.5 : 1,
                transform: [
                  {
                    scale: pressed ? 0.94 : 1,
                  },
                ],
              },
            ]}
          >
            <View style={styles.shutterInner}>
              {busy ? (
                <Ionicons name="hourglass-outline" size={26} color={colors.primary} />
              ) : null}
            </View>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#1B1730',
  },

  permission: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },

  guideWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  guide: {
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.88)',
    backgroundColor: 'transparent',
  },

  top: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 20,
    elevation: 20,
  },

  bottom: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 0,
    alignItems: 'center',
    gap: 20,
    zIndex: 20,
    elevation: 20,
  },

  hint: {
    backgroundColor: colors.scrim,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    overflow: 'hidden',
  },

  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    maxWidth: '100%',
  },

  shutter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 4,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },

  shutterInner: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
