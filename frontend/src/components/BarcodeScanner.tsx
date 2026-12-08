import { useRef, useState, useCallback, useEffect } from 'react';
import { XMarkIcon, CameraIcon, QrCodeIcon } from '@heroicons/react/24/outline';
import { BrowserMultiFormatReader, Result } from '@zxing/library';

interface BarcodeScannerProps {
  onCapture: (file: File) => void;
  onBarcodeScan: (result: string) => void;
  onClose: () => void;
}

// How long to ignore results after a successful scan, so one code held in
// front of the camera isn't reported over and over.
const SCAN_PAUSE_MS = 2000;

export default function BarcodeScanner({ onCapture, onBarcodeScan, onClose }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(true);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  // Keep the stream in a ref so stopCamera has stable identity and the
  // unmount cleanup isn't recreated every time `stream` state changes.
  const streamRef = useRef<MediaStream | null>(null);
  // The decode callback is registered once per stream, so it reads the
  // latest props and scan state through refs rather than closures.
  const onBarcodeScanRef = useRef(onBarcodeScan);
  const lastScannedRef = useRef<string | null>(null);
  const pausedRef = useRef(false);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onBarcodeScanRef.current = onBarcodeScan;
  }, [onBarcodeScan]);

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
  }, []);

  // Open the camera once per mount. A stream that arrives after the
  // scanner closed (e.g. while the permission prompt was up) is stopped
  // right away instead of leaking with the camera light on.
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
      } catch {
        if (active) {
          setError(
            'Unable to access camera. Please make sure you have granted camera permissions.',
          );
        }
      }
    })();
    return () => {
      active = false;
      stopCamera();
    };
  }, [stopCamera]);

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
        pausedRef.current = true;
        setIsScanning(false);
        pauseTimerRef.current = setTimeout(() => {
          pausedRef.current = false;
          pauseTimerRef.current = null;
          setIsScanning(true);
        }, SCAN_PAUSE_MS);
      })
      .catch((err: unknown) => {
        if (readerRef.current !== reader) return; // closed meanwhile
        console.error('Error initializing barcode reader:', err);
        setError('Failed to initialize barcode scanner.');
      });
  }, [stream]);

  const handleCapture = () => {
    if (videoRef.current && canvasRef.current) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');

      if (context) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);

        canvas.toBlob((blob) => {
          if (blob) {
            const file = new File([blob], `camera-capture-${Date.now()}.jpg`, {
              type: 'image/jpeg',
            });
            onCapture(file);
            stopCamera();
            onClose();
          }
        }, 'image/jpeg');
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-overlay bg-opacity-75 z-50 flex items-center justify-center p-4">
      <div className="bg-surface-raised rounded-lg shadow-xl max-w-lg w-full overflow-hidden">
        <div className="p-4 flex justify-between items-center border-b">
          <h3 className="text-lg font-medium">Scan Barcode or Take Photo</h3>
          <button
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="text-subtle hover:text-subtle"
          >
            <XMarkIcon className="h-6 w-6" />
          </button>
        </div>

        <div className="relative aspect-[4/3] bg-overlay">
          {error ? (
            <div className="absolute inset-0 flex items-center justify-center text-white text-center p-4">
              {error}
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                className="absolute inset-0 w-full h-full object-cover"
              />
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-64 h-64 border-2 border-white/50 rounded-lg"></div>
              </div>
              {!isScanning && (
                <div className="absolute bottom-4 left-0 right-0 mx-auto text-center">
                  <div className="bg-success text-white px-4 py-2 rounded-full inline-flex items-center">
                    <QrCodeIcon className="h-5 w-5 mr-2" />
                    Code Scanned!
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <canvas ref={canvasRef} className="hidden" />

        <div className="p-4 flex justify-center space-x-4">
          <button
            onClick={handleCapture}
            disabled={!!error}
            className="inline-flex items-center px-4 py-2 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-primary hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <CameraIcon className="h-5 w-5 mr-2" />
            Take Photo
          </button>
        </div>
      </div>
    </div>
  );
}