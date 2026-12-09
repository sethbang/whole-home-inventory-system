import { useRef, useState, useCallback, useEffect } from 'react';
import { CheckIcon } from '@heroicons/react/24/solid';
import { BrowserMultiFormatReader, Result } from '@zxing/library';

import CameraShell from './camera/CameraShell';
import CameraPaused from './camera/CameraPaused';
import { useTorch } from '../hooks/useTorch';
import {
  currentCameraEnv,
  describeCameraError,
  type CameraErrorInfo,
} from '../lib/cameraErrors';

interface BarcodeScannerProps {
  onBarcodeScan: (result: string) => void;
  onClose: () => void;
}

// How long to ignore results after a successful scan, so one code held in
// front of the camera isn't reported over and over.
const SCAN_PAUSE_MS = 2000;
// How long the success state shows before the scanner closes itself.
const CLOSE_AFTER_SCAN_MS = 900;

// Frame corner brackets. Raw colours: the camera chrome is always dark.
const corner = 'absolute h-[26px] w-[26px] border-[3.5px]';

export default function BarcodeScanner({ onBarcodeScan, onClose }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [blocked, setBlocked] = useState<CameraErrorInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [scanned, setScanned] = useState<string | null>(null);
  // Bumped by "Try again" to ask for the camera once more.
  const [retryKey, setRetryKey] = useState(0);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  // Keep the stream in a ref so stopCamera has stable identity and the
  // unmount cleanup isn't recreated every time `stream` state changes.
  const streamRef = useRef<MediaStream | null>(null);
  // The decode callback is registered once per stream, so it reads the
  // latest props and scan state through refs rather than closures.
  const onBarcodeScanRef = useRef(onBarcodeScan);
  const onCloseRef = useRef(onClose);
  const lastScannedRef = useRef<string | null>(null);
  const pausedRef = useRef(false);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const torch = useTorch(stream);

  useEffect(() => {
    onBarcodeScanRef.current = onBarcodeScan;
    onCloseRef.current = onClose;
  }, [onBarcodeScan, onClose]);

  const stopCamera = useCallback(() => {
    // reset() stops the decode loop and the stream the reader was given.
    if (readerRef.current) {
      readerRef.current.reset();
      readerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStream(null);
    }
    if (pauseTimerRef.current) {
      clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  // Open the camera once per mount, and again on "Try again". A stream
  // that arrives after the scanner closed (e.g. while the permission
  // prompt was up) is stopped right away instead of leaking with the
  // camera light on.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active) {
          mediaStream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = mediaStream;
        setStream(mediaStream);
      } catch (err) {
        if (active) setBlocked(describeCameraError(err, currentCameraEnv()));
      }
    })();
    return () => {
      active = false;
      stopCamera();
    };
  }, [stopCamera, retryKey]);

  // One reader per stream, fed our own stream (decodeFromVideoDevice would
  // open a second camera stream). Pausing after a scan only ignores
  // results; resetting the reader would stop the stream for good.
  useEffect(() => {
    const video = videoRef.current;
    if (!stream || !video) return;
    const reader = new BrowserMultiFormatReader();
    readerRef.current = reader;
    reader
      .decodeFromStream(stream, video, (result: Result | null) => {
        if (!result || pausedRef.current) return;
        const text = result.getText();
        if (text === lastScannedRef.current) return;
        lastScannedRef.current = text;
        onBarcodeScanRef.current(text);
        navigator.vibrate?.(60);
        pausedRef.current = true;
        setScanned(text);
        pauseTimerRef.current = setTimeout(() => {
          pausedRef.current = false;
          pauseTimerRef.current = null;
          setScanned(null);
        }, SCAN_PAUSE_MS);
        // Let the success state register, then get out of the way.
        if (!closeTimerRef.current) {
          closeTimerRef.current = setTimeout(() => {
            closeTimerRef.current = null;
            onCloseRef.current();
          }, CLOSE_AFTER_SCAN_MS);
        }
      })
      .catch((err: unknown) => {
        if (readerRef.current !== reader) return; // closed meanwhile
        console.error('Error initializing barcode reader:', err);
        setFailed('Failed to initialize barcode scanner.');
      });
  }, [stream]);

  const close = () => {
    stopCamera();
    onClose();
  };

  const retry = () => {
    setBlocked(null);
    setRetryKey((k) => k + 1);
  };

  const ok = scanned !== null;

  return (
    <CameraShell
      title="Scan barcode"
      onRequestClose={close}
      torch={torch}
      themed={blocked !== null}
      footer={
        blocked ? undefined : (
          <div className="flex justify-center">
            {ok ? (
              <div
                role="status"
                className="flex max-w-full items-center gap-2.5 rounded-2xl border border-green-400/45 bg-gray-900/90 px-3.5 py-2.5"
              >
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-success">
                  <CheckIcon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <small className="block text-xs text-gray-300">Code scanned</small>
                  <code className="block truncate font-mono text-[15px] font-semibold tracking-wide">
                    {scanned}
                  </code>
                </span>
              </div>
            ) : (
              <p
                role="status"
                className="rounded-full border border-white/10 bg-gray-900/70 px-3.5 py-1.5 text-[13px]"
              >
                {failed ?? 'Line up the barcode inside the frame'}
              </p>
            )}
          </div>
        )
      }
    >
      {blocked ? (
        <CameraPaused
          heading="Camera access is off"
          message={blocked.message}
          steps={blocked.steps}
          actions={[{ kind: 'button', label: 'Try again', onClick: retry, primary: true }]}
        />
      ) : (
        <>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="absolute inset-0 h-full w-full object-cover"
          />
          {/* Guidance only: decoding still reads the whole picture. */}
          <div
            aria-hidden="true"
            className={`absolute left-1/2 top-[44%] h-32 w-[236px] -translate-x-1/2 -translate-y-1/2 rounded-[14px] ${
              ok
                ? 'shadow-[0_0_0_999px_rgba(0,0,0,.6),inset_0_0_0_2px_rgba(74,222,128,.55)]'
                : 'shadow-[0_0_0_999px_rgba(0,0,0,.48)]'
            }`}
          >
            {[
              'left-[-2px] top-[-2px] rounded-tl-[14px] border-b-0 border-r-0',
              'right-[-2px] top-[-2px] rounded-tr-[14px] border-b-0 border-l-0',
              'bottom-[-2px] left-[-2px] rounded-bl-[14px] border-r-0 border-t-0',
              'bottom-[-2px] right-[-2px] rounded-br-[14px] border-l-0 border-t-0',
            ].map((pos) => (
              <i
                key={pos}
                className={`${corner} ${pos} ${ok ? 'border-green-400' : 'border-white'}`}
              />
            ))}
            {ok ? (
              <span className="absolute inset-0 grid place-items-center">
                <span className="grid h-[52px] w-[52px] place-items-center rounded-full bg-success shadow-[0_0_0_6px_rgba(22,163,74,.3)]">
                  <CheckIcon className="h-7 w-7" />
                </span>
              </span>
            ) : (
              <span className="absolute inset-x-2.5 top-1/2 h-0.5 bg-primary-accent shadow-[0_0_10px_2px_rgba(14,165,233,.7)] motion-safe:animate-[scan-sweep_2.2s_ease-in-out_infinite]" />
            )}
          </div>
        </>
      )}
    </CameraShell>
  );
}
