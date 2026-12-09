import { useId, useRef, type ReactNode } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';

import TorchButton from '../TorchButton';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { roundButton, roundButtonThemed } from './styles';

export interface CameraShellProps {
  title: string;
  /** The one path for ×, Escape and backdrop clicks. The dialog decides
   *  whether to close straight away or ask first. */
  onRequestClose: () => void;
  torch: { supported: boolean; on: boolean; toggle: () => void };
  /** An extra round button in the top bar, left of the flashlight. */
  topAction?: ReactNode;
  /** Controls in the bottom bar. */
  footer?: ReactNode;
  /** Move the footer to a column on the right edge when a phone is on its
   *  side (the `side:` variant), within reach of the right thumb. */
  footerSide?: boolean;
  /** Drawn above everything, e.g. the discard prompt. */
  overlay?: ReactNode;
  /** The viewfinder layer. */
  children: ReactNode;
  /** Use the page's Day / Night colours in the top bar, for the "Camera
   *  access is off" screen, which follows the theme. */
  themed?: boolean;
}

/**
 * Full-screen dark camera dialog shared by the scanner and the camera.
 * Full screen on phones (portrait and landscape); a centred window only on
 * screens that are both wide and tall (the `win:` variant).
 */
export default function CameraShell({
  title,
  onRequestClose,
  torch,
  topAction,
  footer,
  footerSide = false,
  overlay,
  children,
  themed = false,
}: CameraShellProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(ref, onRequestClose);

  return (
    <div
      data-testid="camera-backdrop"
      className="fixed inset-0 z-50 bg-black win:flex win:items-center win:justify-center win:bg-overlay/75 win:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onRequestClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        // A long press (e.g. holding the shutter) must not select text or
        // open the iPhone callout menu.
        onContextMenu={(event) => event.preventDefault()}
        className="relative h-full w-full select-none overflow-hidden bg-black text-white [-webkit-touch-callout:none] focus:outline-none win:h-[min(80dvh,720px)] win:max-w-lg win:rounded-2xl win:shadow-2xl"
      >
        {/* Top bar first in the DOM so focus starts on Close. Drawn above
            the footer, which runs full height when a phone is sideways and
            would otherwise cover the flashlight button. */}
        <div
          // Three columns keep the title centred whatever sits either side.
          className={`absolute inset-x-0 top-0 z-30 grid grid-cols-[1fr_auto_1fr] items-center px-3.5 pt-3 ${
            themed
              ? 'bg-surface pb-3'
              : 'bg-gradient-to-b from-black/60 to-transparent pb-6'
          }`}
        >
          <button
            type="button"
            aria-label="Close"
            onClick={onRequestClose}
            className={`justify-self-start ${themed ? roundButtonThemed : roundButton}`}
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
          <h2
            id={titleId}
            className={
              themed
                ? 'text-[15px] font-semibold text-fg'
                : 'text-[15px] font-semibold text-white [text-shadow:0_1px_3px_rgba(0,0,0,.6)]'
            }
          >
            {title}
          </h2>
          <div className="flex items-center gap-2 justify-self-end">
            {topAction}
            {torch.supported ? (
              <TorchButton on={torch.on} onToggle={torch.toggle} />
            ) : (
              // Keeps the bar's height when there's nothing on the right.
              !topAction && <span className="h-10 w-10" aria-hidden="true" />
            )}
          </div>
        </div>

        <div className="absolute inset-0">{children}</div>

        {footer && (
          <div
            className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-b from-transparent to-black/70 to-45% px-4 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))] ${
              footerSide
                ? // Overlaid on the preview, so the photo's crop is unchanged.
                  'side:left-auto side:top-0 side:flex side:bg-gradient-to-r side:pl-10 side:pr-[max(1rem,env(safe-area-inset-right))] side:pt-[4.5rem] side:pb-[max(1rem,env(safe-area-inset-bottom))]'
                : ''
            }`}
          >
            {footer}
          </div>
        )}

        {overlay}
      </div>
    </div>
  );
}
