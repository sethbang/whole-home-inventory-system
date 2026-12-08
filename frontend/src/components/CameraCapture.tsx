import React, { useCallback, useRef, useState } from 'react';
import { XMarkIcon, CameraIcon } from '@heroicons/react/24/outline';

import TorchButton from './TorchButton';
import { useTorch } from '../hooks/useTorch';

// Each camera open gets its own liveness check, so a stream or retry that
// outlives the dialog (closed mid permission prompt, StrictMode remount)
// can tell it should shut down instead of leaking.
type IsActive = () => boolean;

// play() can reject transiently on iOS while the element warms up; retry
// briefly, then give up rather than polling forever.
const PLAY_RETRY_MS = 100;
const MAX_PLAY_ATTEMPTS = 20;

interface CameraCaptureProps {
  onCapture: (file: File) => void;
  onClose: () => void;
}

// Safari's non-standard ``navigator.standalone`` isn't in the DOM typedef;
// narrow the feature test without reaching for `any`.
interface SafariStandaloneNavigator {
  standalone?: boolean;
}

export default function CameraCapture({ onCapture, onClose }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Hold the stream in a ref so stopCamera has stable identity and the
  // unmount cleanup doesn't re-run every time `stream` changes.
  const streamRef = useRef<MediaStream | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const torch = useTorch(stream);
  const [error, setError] = useState<string | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isIOSPWA = () => {
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const nav = window.navigator as Navigator & SafariStandaloneNavigator;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      nav.standalone === true ||
      document.referrer.includes('ios-app://');
    return isIOS && isStandalone;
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

  const startCamera = useCallback(async (isActive: IsActive) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('Camera access is not supported in this browser.');
      return;
    }

    try {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

      // For iOS PWA, we need to ensure we're using the right constraints
      const constraints = {
        video: {
          facingMode: 'environment',
          width: isIOS ? { ideal: 1920, max: 1920 } : undefined,
          height: isIOS ? { ideal: 1080, max: 1080 } : undefined,
        }
      };

      // Try to get camera access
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
            setError(
              "Couldn't start the camera preview. Close this dialog and try again.",
            );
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
      const error = err as Error;
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
      const isChrome = /CriOS/.test(navigator.userAgent);
      const isPWA = isIOSPWA();
      
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        if (isIOS) {
          if (isPWA) {
            setError(
              'Camera access was denied. Please close this app completely, go to iOS Settings > WHIS > Camera, enable access, then reopen the app.'
            );
          } else if (isChrome) {
            setError(
              'Camera access was denied. To enable: Go to iOS Settings > Chrome > Camera, then allow access for this site.'
            );
          } else {
            setError(
              'Camera access was denied. For local development, make sure to use https:// or enable camera access in iOS Settings > Safari > Camera, then allow access for this site.'
            );
          }
        } else {
          setError(
            'Camera access was denied. Please allow camera access when prompted.'
          );
        }
      } else {
        setError('Unable to access camera. Please make sure your device has a working camera.');
      }
    }
  }, []);

  const handleCapture = () => {
    if (videoRef.current && canvasRef.current) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');

      if (context) {
        // Set canvas dimensions to match video
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;

        // Draw the current video frame
        context.drawImage(video, 0, 0, canvas.width, canvas.height);

        // Convert to file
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

  const requestCameraPermission = useCallback(async (isActive: IsActive) => {
    // For iOS PWA, we need to request permissions differently
    if (isIOSPWA()) {
      try {
        // Try to get a temporary stream just to trigger the permission prompt
        const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
        tempStream.getTracks().forEach(track => track.stop());
        // If we get here, permission was granted, so start the real camera
        await startCamera(isActive);
      } catch (err) {
        if (!isActive()) return;
        // If permission was denied, show PWA-specific instructions
        const error = err as Error;
        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
          setError(
            'Camera access was denied. Please close this app completely, go to iOS Settings > WHIS > Camera, enable access, then reopen the app.'
          );
        } else {
          await startCamera(isActive); // Try regular camera start for other errors
        }
      }
    } else {
      // For non-PWA, start camera normally
      await startCamera(isActive);
    }
  }, [startCamera]);

  React.useEffect(() => {
    let active = true;
    requestCameraPermission(() => active);
    return () => {
      active = false;
      stopCamera();
    };
  }, [requestCameraPermission, stopCamera]);

  return (
    <div className="fixed inset-0 bg-overlay bg-opacity-75 z-50 flex items-center justify-center p-4">
      <div className="bg-surface-raised rounded-lg shadow-xl max-w-lg w-full overflow-hidden">
        <div className="p-4 flex justify-between items-center border-b">
          <h3 className="text-lg font-medium">Take Photo</h3>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close camera"
            className="text-subtle hover:text-subtle"
          >
            <XMarkIcon className="h-6 w-6" />
          </button>
        </div>

        <div className="relative aspect-[4/3] bg-overlay">
          {error ? (
            <div className="absolute inset-0 flex items-center justify-center text-white text-center p-4">
              <div className="max-w-sm">
                <p className="mb-4">{error}</p>
                {error.includes('Camera access was denied') && (
                  <div className="text-sm opacity-80">
                    <p className="mb-2">Steps to enable:</p>
                    {error.includes('WHIS > Camera') ? (
                      <ol className="list-decimal list-inside text-left">
                        <li>Close this app completely (swipe up to remove)</li>
                        <li>Open iOS Settings</li>
                        <li>Scroll down to WHIS</li>
                        <li>Tap Camera</li>
                        <li>Enable camera access</li>
                        <li>Reopen the app</li>
                      </ol>
                    ) : error.includes('Chrome') ? (
                      <ol className="list-decimal list-inside text-left">
                        <li>Open iOS Settings</li>
                        <li>Scroll down to Chrome</li>
                        <li>Tap Camera</li>
                        <li>Find this website and select "Allow"</li>
                        <li>Return here and refresh the page</li>
                      </ol>
                    ) : error.includes('Safari') ? (
                      <ol className="list-decimal list-inside text-left">
                        <li>Open iOS Settings</li>
                        <li>Scroll down to Safari</li>
                        <li>Tap Camera</li>
                        <li>Find this website and select "Allow"</li>
                        <li>Return here and refresh the page</li>
                      </ol>
                    ) : (
                      <p>When prompted, click "Allow" to give this site access to your camera.</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted // Required for iOS autoplay
              controls={false}
              // Rear camera: shown as-is. Mirroring only suits a selfie
              // view and made labels in the shot read backwards.
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
        </div>

        <canvas ref={canvasRef} className="hidden" />

        <div className="p-4 flex items-center justify-center gap-3">
          {torch.supported && <TorchButton on={torch.on} onToggle={torch.toggle} />}
          <button
            type="button"
            onClick={handleCapture}
            disabled={!!error}
            className="inline-flex items-center px-4 py-2 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-primary hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <CameraIcon className="h-5 w-5 mr-2" />
            Capture Photo
          </button>
        </div>
      </div>
    </div>
  );
}
