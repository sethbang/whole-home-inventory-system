import { useCallback, useState } from 'react';

/**
 * Flashlight ("torch") control for a camera stream.
 *
 * Browsers expose it as a video-track capability: Chrome on Android has it
 * for rear cameras with a flash, recent iOS Safari reports it on some
 * devices. Nothing is promised, so `supported` is read from the track
 * itself and callers only show a toggle when it is true.
 */

// `torch` isn't in the DOM typings yet.
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };

export function useTorch(stream: MediaStream | null) {
  // Remember which stream the light was switched on for, so a new stream
  // (the camera reopened) starts with it off without an extra render.
  const [litStream, setLitStream] = useState<MediaStream | null>(null);
  const track = stream?.getVideoTracks?.()[0] ?? null;
  const capabilities = track?.getCapabilities?.() as TorchCapabilities | undefined;
  const supported = Boolean(capabilities?.torch);
  const on = stream !== null && litStream === stream;

  const toggle = useCallback(async () => {
    if (!track || !supported) return;
    const next = !on;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setLitStream(next ? stream : null);
    } catch (err) {
      // Some devices advertise the capability but refuse it while the
      // camera is busy; leave the button state unchanged.
      console.warn('Could not switch the flashlight', err);
    }
  }, [track, supported, on, stream]);

  return { supported, on, toggle };
}
