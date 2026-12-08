export interface CameraEnv {
  userAgent: string;
  /** Running as an installed app (home-screen web app). */
  standalone: boolean;
}

export interface CameraErrorInfo {
  message: string;
  /** How to turn camera access back on, one action per item. */
  steps: string[];
}

// Safari's non-standard `navigator.standalone` isn't in the DOM typedef.
interface SafariStandaloneNavigator {
  standalone?: boolean;
}

/** The browser facts `describeCameraError` needs, read from the page. */
export function currentCameraEnv(): CameraEnv {
  const nav = window.navigator as Navigator & SafariStandaloneNavigator;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true ||
    document.referrer.includes('ios-app://');
  return { userAgent: navigator.userAgent, standalone };
}

/** An error for browsers without `getUserMedia`. */
export function cameraUnsupportedError(): Error {
  const err = new Error('getUserMedia is not available');
  err.name = 'CameraUnsupportedError';
  return err;
}

const AFTER = 'Come back here and tap Try again.';

/**
 * Turns a `getUserMedia` failure into the words for the "Camera access is
 * off" screen, with steps that fit the device: the installed iPhone app,
 * Chrome on iPhone, Safari on iPhone, or any other browser.
 */
export function describeCameraError(
  err: unknown,
  env: CameraEnv,
): CameraErrorInfo {
  const name = (err as { name?: string } | null)?.name;

  if (name === 'CameraUnsupportedError') {
    return {
      message: 'Camera access is not supported in this browser.',
      steps: [],
    };
  }

  if (name !== 'NotAllowedError' && name !== 'PermissionDeniedError') {
    return {
      message:
        'Unable to access camera. Please make sure your device has a working camera.',
      steps: [],
    };
  }

  const message = 'Camera access was denied.';
  const isIOS = /iPad|iPhone|iPod/.test(env.userAgent);

  if (isIOS && env.standalone) {
    return {
      message,
      steps: [
        'Close WHIS completely (swipe it away in the app switcher).',
        'Open iOS Settings.',
        'Scroll down to WHIS and turn on Camera.',
        'Reopen WHIS.',
      ],
    };
  }
  if (isIOS && /CriOS/.test(env.userAgent)) {
    return {
      message,
      steps: [
        'Open iOS Settings.',
        'Tap Chrome, then turn on Camera.',
        AFTER,
      ],
    };
  }
  if (isIOS) {
    return {
      message,
      steps: [
        'Make sure this page was opened with https://.',
        'Open iOS Settings.',
        'Tap Safari, then Camera, and choose Allow.',
        AFTER,
      ],
    };
  }
  return {
    message,
    steps: [
      'Use the camera icon in the address bar (or the site settings) to allow the camera.',
      AFTER,
    ],
  };
}
