import { useCallback, useEffect, useId, useRef, useState } from 'react';

import CameraShell from './camera/CameraShell';
import { DevicePhoneMobileIcon } from '@heroicons/react/24/outline';

import CameraPaused, { type PausedAction } from './camera/CameraPaused';
import ShotStrip from './camera/ShotStrip';
import { roundButton } from './camera/styles';
import { useTorch } from '../hooks/useTorch';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { coverCrop } from '../lib/coverCrop';
import {
  cameraUnsupportedError,
  currentCameraEnv,
  describeCameraError,
  type CameraErrorInfo,
} from '../lib/cameraErrors';

// Each camera open gets its own liveness check, so a stream or retry that
// outlives the dialog (closed mid permission prompt, StrictMode remount)
// can tell it should shut down instead of leaking.
type IsActive = () => boolean;

// play() can reject transiently on iOS while the element warms up; retry
// briefly, then give up rather than polling forever.
const PLAY_RETRY_MS = 100;
const MAX_PLAY_ATTEMPTS = 20;

/** Photos per camera session; keeps the uploads after a save reasonable. */
export const MAX_SHOTS = 10;
const LIMIT_NOTE = '10 photos is the limit. Tap Done to add them.';
const FLASH_MS = 120;

interface CameraCaptureProps {
  /** Every kept photo, once, when the user taps Done. */
  onDone: (files: File[]) => void;
  onClose: () => void;
}

// The live camera isn't running: access is off, or photos are coming from
// the phone's own camera. One state, so the screen, the top bar's colours
// and the footer always agree.
type Paused = { kind: 'blocked'; info: CameraErrorInfo } | { kind: 'phone' };

const plural = (n: number) => `${n} photo${n === 1 ? '' : 's'}`;

export default function CameraCapture({ onDone, onClose }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Hold the stream in a ref so stopCamera has stable identity and the
  // unmount cleanup doesn't re-run every time `stream` changes.
  const streamRef = useRef<MediaStream | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const torch = useTorch(stream);
  const [paused, setPaused] = useState<Paused | null>(null);
  const usingPhoneCamera = paused?.kind === 'phone';
  // `capture` opens the phone's camera on touch screens; elsewhere it's
  // ignored and would just be a file picker, so the option is hidden.
  const [touchScreen] = useState(
    () => window.matchMedia?.('(pointer: coarse)')?.matches ?? false,
  );
  // Mounted for the whole session (not inside a screen that swaps), so
  // its change event arrives after the phone's camera closes.
  const captureInputRef = useRef<HTMLInputElement>(null);
  // Bumped by "Try again" to ask for the camera once more.
  const [retryKey, setRetryKey] = useState(0);
  // The preview has a picture size, so a capture can't come out empty.
  const [ready, setReady] = useState(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flash, setFlash] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Shots and in-flight captures are kept in refs as well as state: the
  // limit check and Done must see captures that finished since the last
  // render, and toBlob callbacks can land in any order.
  const [shots, setShots] = useState<File[]>([]);
  const shotsRef = useRef<File[]>([]);
  const [pending, setPending] = useState(0);
  const pendingRef = useRef(0);
  // Done was tapped while captures were still encoding.
  const [finishing, setFinishing] = useState(false);
  const finishingRef = useRef(false);
  // Discarded, done or unmounted: late captures are dropped.
  const endedRef = useRef(false);
  const seqRef = useRef(0);
  const onDoneRef = useRef(onDone);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onDoneRef.current = onDone;
    onCloseRef.current = onClose;
  }, [onDone, onClose]);

  useEffect(() => {
    endedRef.current = false;
    return () => {
      endedRef.current = true;
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const updateShots = (next: File[]) => {
    shotsRef.current = next;
    setShots(next);
  };
  const updatePending = (next: number) => {
    pendingRef.current = next;
    setPending(next);
  };

  const stopCamera = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStream(null);
    }
  }, []);

  /** Hands back the kept photos exactly once (or closes if there are none). */
  const finish = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    stopCamera();
    const files = shotsRef.current;
    if (files.length > 0) onDoneRef.current(files);
    else onCloseRef.current();
  }, [stopCamera]);

  const startCamera = useCallback(async (isActive: IsActive) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPaused({
        kind: 'blocked',
        info: describeCameraError(cameraUnsupportedError(), currentCameraEnv()),
      });
      return;
    }

    try {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
      const constraints = {
        video: {
          facingMode: 'environment',
          // Ask everyone for 1080p: photos are cropped to the preview, so a
          // small default stream would save small photos. `ideal` never
          // fails; iOS keeps its cap so it doesn't pick a larger mode.
          width: isIOS ? { ideal: 1920, max: 1920 } : { ideal: 1920 },
          height: isIOS ? { ideal: 1080, max: 1080 } : { ideal: 1080 },
        },
      };

      const mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!isActive()) {
        mediaStream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = mediaStream;
      setStream(mediaStream);
      // Attach the stream once the video element exists and start playback
      // (iOS needs an explicit play()). Retries are bounded and stop when
      // the dialog closes.
      let attempts = 0;
      const waitForVideo = async () => {
        retryTimerRef.current = null;
        if (!isActive()) return;
        attempts += 1;
        const retry = () => {
          if (!isActive()) return;
          if (attempts < MAX_PLAY_ATTEMPTS) {
            retryTimerRef.current = setTimeout(waitForVideo, PLAY_RETRY_MS);
          } else {
            // Release the camera so its light and the flashlight button
            // match the "camera is off" screen.
            stopCamera();
            setPaused({
              kind: 'blocked',
              info: { message: "Couldn't start the camera preview.", steps: [] },
            });
          }
        };
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
          try {
            await videoRef.current.play();
          } catch (playError) {
            console.error('Error playing video:', playError);
            retry();
          }
        } else {
          retry();
        }
      };
      await waitForVideo();
    } catch (err) {
      if (!isActive()) return;
      setPaused({
        kind: 'blocked',
        info: describeCameraError(err, currentCameraEnv()),
      });
    }
  }, [stopCamera]);

  const requestCameraPermission = useCallback(
    async (isActive: IsActive) => {
      const env = currentCameraEnv();
      const isIOSApp = /iPad|iPhone|iPod/.test(env.userAgent) && env.standalone;
      if (!isIOSApp) {
        await startCamera(isActive);
        return;
      }
      // The installed iPhone app needs a throwaway stream first to raise
      // the permission prompt.
      try {
        const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
        tempStream.getTracks().forEach((track) => track.stop());
        await startCamera(isActive);
      } catch (err) {
        if (!isActive()) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setPaused({
            kind: 'blocked',
            info: describeCameraError(err, env),
          });
        } else {
          await startCamera(isActive);
        }
      }
    },
    [startCamera],
  );

  useEffect(() => {
    // The phone's camera is in use: leave ours off until "Back".
    if (usingPhoneCamera) return;
    let active = true;
    requestCameraPermission(() => active);
    return () => {
      active = false;
      stopCamera();
    };
  }, [requestCameraPermission, stopCamera, retryKey, usingPhoneCamera]);

  const atLimit = shots.length + pending >= MAX_SHOTS;

  const handleCapture = () => {
    if (endedRef.current || finishingRef.current) return;
    if (shotsRef.current.length + pendingRef.current >= MAX_SHOTS) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }
    // Save what the preview shows: object-cover crops the camera frame to
    // the shape of the screen.
    const { sx, sy, sw, sh } = coverCrop(
      video.videoWidth,
      video.videoHeight,
      video.clientWidth,
      video.clientHeight,
    );
    canvas.width = sw;
    canvas.height = sh;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

    updatePending(pendingRef.current + 1);
    setFlash(true);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setFlash(false), FLASH_MS);

    canvas.toBlob(
      (blob) => {
        if (endedRef.current) return;
        const left = pendingRef.current - 1;
        updatePending(left);
        if (blob) {
          seqRef.current += 1;
          const file = new File(
            [blob],
            `camera-${Date.now()}-${seqRef.current}.jpg`,
            { type: 'image/jpeg' },
          );
          updateShots([...shotsRef.current, file]);
        }
        if (finishingRef.current && left === 0) finish();
      },
      'image/jpeg',
      0.92,
    );
  };

  const handleDone = () => {
    if (pendingRef.current > 0) {
      finishingRef.current = true;
      setFinishing(true);
      return;
    }
    finish();
  };

  const close = () => {
    stopCamera();
    onClose();
  };

  const discard = () => {
    endedRef.current = true;
    close();
  };

  // ×, Escape and backdrop clicks all come here. With photos, ask first;
  // with the question showing, they mean "keep shooting".
  const requestClose = () => {
    if (confirming) {
      setConfirming(false);
      return;
    }
    if (shotsRef.current.length + pendingRef.current > 0) setConfirming(true);
    else close();
  };

  const removeShot = (index: number) =>
    updateShots(shotsRef.current.filter((_, i) => i !== index));

  const choosePhotos = (files: File[]) => {
    const room = MAX_SHOTS - shotsRef.current.length - pendingRef.current;
    if (room <= 0) return;
    updateShots([...shotsRef.current, ...files.slice(0, room)]);
  };

  const openPhoneCamera = () => {
    // Two apps can't share the iPhone camera, so ours goes off first. The
    // input opens synchronously, inside the tap, or iOS ignores it.
    stopCamera();
    setReady(false);
    setPaused({ kind: 'phone' });
    captureInputRef.current?.click();
  };

  const takePhoneShot = () => captureInputRef.current?.click();

  const retry = () => {
    setPaused(null);
    setReady(false);
    setRetryKey((k) => k + 1);
  };

  const library: PausedAction = {
    kind: 'library',
    label: 'Choose from library',
    onChoose: choosePhotos,
  };

  // What the paused screen shows. Plain values, not functions called
  // during render, so the refs behind the handlers are only read on tap.
  const blockedInfo = paused?.kind === 'blocked' ? paused.info : null;
  const blockedScreen = {
    heading: 'Camera access is off',
    message: blockedInfo?.message ?? '',
    steps: blockedInfo?.steps ?? [],
    icon: 'off' as const,
    actions: [
      { kind: 'button', label: 'Try again', onClick: retry, primary: true },
      ...(touchScreen
        ? [
            {
              kind: 'button',
              label: 'Take photo with phone camera',
              onClick: openPhoneCamera,
              disabled: atLimit,
            } satisfies PausedAction,
          ]
        : []),
      library,
    ] satisfies PausedAction[],
  };

  const some = shots.length > 0;
  const phoneScreen = {
    heading: "Using your phone's camera",
    message: some
      ? 'Take another, or tap Done to add them.'
      : "Take a photo with your phone's camera, or choose some from your library.",
    icon: 'phone' as const,
    actions: [
      {
        kind: 'button',
        label: some ? 'Take another photo' : 'Take a photo',
        onClick: takePhoneShot,
        primary: true,
        disabled: atLimit,
      },
      library,
      { kind: 'button', label: 'Back to WHIS camera', onClick: retry },
    ] satisfies PausedAction[],
  };

  const markReady = () => {
    const video = videoRef.current;
    setReady(!!video && video.videoWidth > 0 && video.videoHeight > 0);
  };

  const limitNote =
    shots.length >= MAX_SHOTS ? (
      <p className="mt-2 text-center text-[13px]">{LIMIT_NOTE}</p>
    ) : null;

  const doneButton = (
    <button
      type="button"
      onClick={handleDone}
      disabled={finishing}
      className="touch-manipulation justify-self-end rounded-full bg-primary px-[18px] py-2.5 text-[15px] font-semibold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60"
    >
      Done
    </button>
  );

  return (
    <CameraShell
      title="Take photos"
      onRequestClose={requestClose}
      torch={torch}
      themed={paused !== null}
      topAction={
        touchScreen && !paused ? (
          <button
            type="button"
            aria-label="Use phone camera"
            onClick={openPhoneCamera}
            disabled={atLimit}
            className={`${roundButton} disabled:opacity-40`}
          >
            <DevicePhoneMobileIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : undefined
      }
      footerSide
      overlay={
        confirming ? (
          <DiscardPrompt
            count={shots.length + pending}
            onKeep={() => setConfirming(false)}
            onDiscard={discard}
          />
        ) : undefined
      }
      footer={
        paused ? undefined : (
          // Sideways: thumbnails in a column, then count / shutter / Done
          // stacked down the right edge.
          <div className="side:flex side:h-full side:items-stretch side:gap-3">
            <ShotStrip files={shots} onRemove={removeShot} sideways />
            <div className="side:flex side:flex-col side:items-center">
              {atLimit && (
                // Sideways there's little height: a short note, and the
                // count steps aside so Done always fits.
                <p className="mt-2 text-center text-[13px] side:mt-0 side:mb-1 side:w-20 side:text-xs">
                  <span className="side:hidden">{LIMIT_NOTE}</span>
                  <span className="hidden side:inline">Limit reached</span>
                </p>
              )}
              <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center side:mt-0 side:min-h-0 side:flex-1 side:grid-cols-1 side:grid-rows-[1fr_auto_1fr] side:gap-y-2 side:justify-items-center">
                <span
                  className={`justify-self-start text-[13px] text-gray-300 side:self-start side:justify-self-center ${
                    atLimit ? 'side:hidden' : ''
                  }`}
                >
                  {shots.length > 0 ? plural(shots.length) : ''}
                </span>
                <button
                  type="button"
                  aria-label="Take photo"
                  onClick={handleCapture}
                  disabled={!ready || atLimit || finishing}
                  className="grid h-[74px] w-[74px] touch-manipulation place-items-center rounded-full border-4 border-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-40"
                >
                  <span className="h-[58px] w-[58px] rounded-full bg-white" />
                </button>
                <div className="justify-self-end side:self-end side:justify-self-center">
                  {doneButton}
                </div>
              </div>
            </div>
          </div>
        )
      }
    >
      {paused ? (
        <CameraPaused
          {...(paused.kind === 'blocked' ? blockedScreen : phoneScreen)}
          footer={
            shots.length > 0 ? (
              // Pinned to the bottom so chosen photos and Done stay in
              // view when the steps scroll (e.g. a phone on its side).
              // Sideways it's one row (photos, then count and Done) so the
              // actions above stay in view.
              <div className="sticky -bottom-10 -mx-6 mt-6 border-t border-line bg-surface px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 side:mt-3 side:flex side:items-center side:gap-4 side:pt-2">
                <div className="min-w-0 side:flex-1">
                  <ShotStrip files={shots} onRemove={removeShot} />
                  {limitNote}
                </div>
                <div className="mt-3 grid grid-cols-[1fr_auto] items-center side:mt-0 side:shrink-0 side:gap-3">
                  <span className="text-[13px] text-muted">{plural(shots.length)}</span>
                  {doneButton}
                </div>
              </div>
            ) : undefined
          }
        />
      ) : (
        <>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted // Required for iOS autoplay
            controls={false}
            onLoadedMetadata={markReady}
            onResize={markReady}
            onPlaying={markReady}
            // Rear camera: shown as-is. Mirroring only suits a selfie
            // view and made labels in the shot read backwards.
            className="absolute inset-0 h-full w-full object-cover"
          />
          {flash && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-white/55" />
          )}
        </>
      )}
      <canvas ref={canvasRef} className="hidden" />
      <input
        ref={captureInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={atLimit}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Clear so the next photo fires a change even if it's identical.
          event.target.value = '';
          if (files.length > 0) choosePhotos(files);
        }}
      />
    </CameraShell>
  );
}

interface DiscardPromptProps {
  count: number;
  onKeep: () => void;
  onDiscard: () => void;
}

/** "Discard N photos?", drawn inside the camera dialog (never confirm()). */
function DiscardPrompt({ count, onKeep, onDiscard }: DiscardPromptProps) {
  const ref = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  // Escape is left to the camera dialog, which reads it as "keep shooting".
  useDialogFocus(ref, null, { lockScroll: false, initialFocus: keepRef });

  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-black/60 p-6">
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-xs rounded-2xl bg-surface-raised p-5 text-fg shadow-xl"
      >
        <h3 id={titleId} className="text-lg font-semibold">
          Discard {plural(count)}?
        </h3>
        <p className="mt-1 text-sm text-muted">They haven&apos;t been added to the item.</p>
        <div className="mt-5 grid gap-2.5">
          <button
            ref={keepRef}
            type="button"
            onClick={onKeep}
            className="touch-manipulation rounded-xl bg-primary p-3 font-semibold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            Keep shooting
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className="touch-manipulation rounded-xl border border-line-strong p-3 font-semibold text-danger hover:bg-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          >
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}
