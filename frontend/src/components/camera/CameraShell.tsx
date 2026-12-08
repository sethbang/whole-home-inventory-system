import { useId, useRef, type ReactNode } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';

import TorchButton from '../TorchButton';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { roundButton } from './styles';

export interface CameraShellProps {
  title: string;
  /** The one path for ×, Escape and backdrop clicks. The dialog decides
   *  whether to close straight away or ask first. */
  onRequestClose: () => void;
  torch: { supported: boolean; on: boolean; toggle: () => void };
  /** Controls in the bottom bar. */
  footer?: ReactNode;
  /** Drawn above everything, e.g. the discard prompt. */
  overlay?: ReactNode;
  /** The viewfinder layer. */
  children: ReactNode;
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
  footer,
  overlay,
  children,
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
        className="relative h-full w-full overflow-hidden bg-black text-white focus:outline-none win:h-[min(80dvh,720px)] win:max-w-lg win:rounded-2xl win:shadow-2xl"
      >
        <div className="absolute inset-0">{children}</div>

        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent px-3.5 pb-6 pt-3">
          <button
            type="button"
            aria-label="Close"
            onClick={onRequestClose}
            className={roundButton}
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
          <h2
            id={titleId}
            className="text-[15px] font-semibold [text-shadow:0_1px_3px_rgba(0,0,0,.6)]"
          >
            {title}
          </h2>
          {torch.supported ? (
            <TorchButton on={torch.on} onToggle={torch.toggle} />
          ) : (
            <span className="h-10 w-10" aria-hidden="true" />
          )}
        </div>

        {footer && (
          <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-b from-transparent to-black/70 to-45% px-4 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}

        {overlay}
      </div>
    </div>
  );
}
