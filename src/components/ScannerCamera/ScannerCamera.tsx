import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, StyleSheet } from 'react-native';
import { Camera, useCameraDevice } from 'react-native-vision-camera';
import type { CameraRef } from 'react-native-vision-camera';
import { useFaceScannerOutput } from 'vision-camera-face-detection';
import type { Face } from 'vision-camera-face-detection';
import { clampZoom } from '../../vision/zoomMath';

type Props = {
  facing: 'front' | 'back';
  paused?: boolean;
  // Размер области камеры на экране: по нему детектор сам пересчитывает рамки (autoMode).
  w: number;
  h: number;
  onFaceScanned: (faces: readonly Face[]) => void;
  onError: (error: { message: string }) => void;
};

export type SilentSnapshot = {
  uri: string;
  width: number;
  height: number;
};

// Управление увеличением и бесшумным снимком превью снаружи.
export type ScannerCameraHandle = {
  getDisplayZoom(): number | null;
  getDisplayRange(): { min: number; max: number } | null;
  setDisplayZoom(factor: number): void;
  animateDisplayZoom(factor: number): void;
  // Бесшумно снимает текущую картинку с PreviewView (без звука затвора и без usePhotoOutput).
  takeSilentSnapshot(): Promise<SilentSnapshot | null>;
};

const ANIM_STEPS = 8;
const ANIM_STEP_MS = 18;

const isTransientCameraError = (msg: string) =>
  /Camera is disabled|device policy|OperationCanceledException|Cancelled due to another zoom/i.test(
    msg
  );

export const ScannerCamera = memo(
  forwardRef<ScannerCameraHandle, Props>(function ScannerCamera(
    { facing, paused = false, w, h, onFaceScanned, onError },
    ref
  ) {
    const device = useCameraDevice(facing);
    const cameraRef = useRef<CameraRef>(null);
    const animRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const zoomBusyRef = useRef(false);
    const pendingZoomRef = useRef<number | null>(null);

    // Выключаем сессию камеры, когда приложение свёрнуто, чтобы Android не выбрасывал
    // ошибку "Camera is disabled, probably due to a device policy!".
    const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');

    useEffect(() => {
      const sub = AppState.addEventListener('change', (nextState) => {
        setAppActive(nextState === 'active');
      });
      return () => {
        sub.remove();
        if (animRef.current) clearTimeout(animRef.current);
      };
    }, []);

    const handleOutputError = useCallback(
      (err: { message: string }) => {
        if (isTransientCameraError(err.message ?? '')) return;
        onError(err);
      },
      [onError]
    );

    const handleCameraError = useCallback(
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientCameraError(msg)) return;
        onError({ message: msg });
      },
      [onError]
    );

    const output = useFaceScannerOutput({
      onFaceScanned,
      onError: handleOutputError,
      runLandmarks: true,
      runContours: false,
      trackingEnabled: true,
      performanceMode: 'fast',
      minFaceSize: 0.1,
      cameraFacing: facing,
      autoMode: true,
      windowWidth: w,
      windowHeight: h,
    });

    const outputs = useMemo(() => [output], [output]);

    useImperativeHandle(
      ref,
      () => {
        const read = () => {
          const c = cameraRef.current?.controller;
          if (!c || !(c.zoom > 0)) return null;
          return { c, k: c.displayableZoomFactor / c.zoom };
        };

        const flushZoom = () => {
          if (zoomBusyRef.current) return;
          const factor = pendingZoomRef.current;
          if (factor === null) return;
          pendingZoomRef.current = null;

          const r = read();
          if (!r) return;
          const z = clampZoom(factor / r.k, r.c.minZoom, r.c.maxZoom);
          zoomBusyRef.current = true;
          r.c
            .setZoom(z)
            .catch((e: unknown) => {
              const msg = e instanceof Error ? e.message : String(e);
              if (isTransientCameraError(msg)) return;
              console.warn('setZoom не удался', e);
            })
            .finally(() => {
              zoomBusyRef.current = false;
              if (pendingZoomRef.current !== null) flushZoom();
            });
        };

        const apply = (factor: number) => {
          pendingZoomRef.current = factor;
          flushZoom();
        };

        return {
          getDisplayZoom: () => {
            const r = read();
            return r ? r.c.displayableZoomFactor : null;
          },
          getDisplayRange: () => {
            const r = read();
            return r ? { min: r.c.minZoom * r.k, max: r.c.maxZoom * r.k } : null;
          },
          setDisplayZoom: (factor: number) => {
            if (animRef.current) clearTimeout(animRef.current);
            apply(factor);
          },
          animateDisplayZoom: (factor: number) => {
            const r = read();
            if (!r) return;
            if (animRef.current) clearTimeout(animRef.current);
            const from = r.c.displayableZoomFactor;
            let step = 0;
            const tick = () => {
              step += 1;
              const t = step / ANIM_STEPS;
              const eased = 1 - Math.pow(1 - t, 3);
              apply(from + (factor - from) * eased);
              animRef.current = step < ANIM_STEPS ? setTimeout(tick, ANIM_STEP_MS) : null;
            };
            tick();
          },
          takeSilentSnapshot: async () => {
            try {
              const cam = cameraRef.current as unknown as {
                takeSnapshot?: () => Promise<unknown>;
                preview?: { takeSnapshot?: () => Promise<unknown> };
              } | null;
              const fn = cam?.takeSnapshot
                ? () => cam.takeSnapshot!()
                : cam?.preview?.takeSnapshot
                  ? () => cam.preview!.takeSnapshot!()
                  : null;
              if (!fn) return null;

              const snap = (await fn()) as {
                width?: number;
                height?: number;
                path?: string;
                saveToTemporaryFileAsync?: (format?: 'jpg' | 'png', quality?: number) => Promise<string>;
                dispose?: () => void;
              } | null;
              if (!snap) return null;

              try {
                let rawPath = snap.path;
                if (!rawPath && typeof snap.saveToTemporaryFileAsync === 'function') {
                  rawPath = await snap.saveToTemporaryFileAsync('jpg', 85);
                }
                if (!rawPath) return null;
                const uri =
                  rawPath.startsWith('file://') || rawPath.startsWith('content://')
                    ? rawPath
                    : `file://${rawPath}`;
                return {
                  uri,
                  width: snap.width ?? 0,
                  height: snap.height ?? 0,
                };
              } finally {
                if (typeof snap.dispose === 'function') snap.dispose();
              }
            } catch (e) {
              console.warn('takeSilentSnapshot failed', e);
              return null;
            }
          },
        };
      },
      []
    );

    if (!device) return null;
    return (
      <Camera
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        isActive={appActive && !paused}
        device={device}
        outputs={outputs}
        onError={handleCameraError}
        enableNativeTapToFocusGesture
      />
    );
  })
);
