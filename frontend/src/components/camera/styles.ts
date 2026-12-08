// The camera chrome is dark in both themes (it sits over a live picture),
// so these use raw black/white/amber rather than the Day/Night tokens.

const roundBase =
  'grid h-10 w-10 place-items-center rounded-full border backdrop-blur ' +
  'touch-manipulation focus:outline-none focus-visible:ring-2 ' +
  'focus-visible:ring-white';

/** Round translucent button for the camera top bar. */
export const roundButton = `${roundBase} border-white/20 bg-gray-900/60 text-white`;

/** The same button when switched on (the flashlight). */
export const roundButtonOn = `${roundBase} border-amber-200 bg-amber-200 text-gray-900`;

/** Round button on a themed surface (the "Camera access is off" screen). */
export const roundButtonThemed =
  'grid h-10 w-10 place-items-center rounded-full border border-line-strong ' +
  'bg-surface-raised text-fg touch-manipulation hover:bg-surface-muted ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
