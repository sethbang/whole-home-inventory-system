import { useRef, type ReactNode } from 'react';
import { VideoCameraSlashIcon } from '@heroicons/react/24/outline';

interface CameraBlockedProps {
  message: string;
  steps: string[];
  onRetry: () => void;
  /** When given, offers the photo library instead (camera only). */
  onChoosePhotos?: (files: File[]) => void;
  /** Extra content under the actions, e.g. the chosen photos and Done. */
  footer?: ReactNode;
}

/**
 * The "no camera access" screen. Unlike the live camera screens it
 * follows the Day / Night theme.
 */
export default function CameraBlocked({
  message,
  steps,
  onRetry,
  onChoosePhotos,
  footer,
}: CameraBlockedProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="absolute inset-0 flex flex-col overflow-y-auto bg-surface px-6 pt-20 pb-[max(2.5rem,env(safe-area-inset-bottom))] text-fg">
      <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-surface-muted">
        <VideoCameraSlashIcon className="h-7 w-7 text-muted" aria-hidden="true" />
      </div>
      <h3 className="mb-1.5 text-lg font-semibold">Camera access is off</h3>
      <p className="mb-3.5 text-sm text-muted">{message}</p>
      {steps.length > 0 && (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <div className="mt-auto grid gap-2.5 pt-6">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-xl bg-primary p-3 font-semibold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Try again
        </button>
        {onChoosePhotos && (
          <label className="cursor-pointer rounded-xl border border-line-strong p-3 text-center font-semibold text-muted hover:bg-surface-muted focus-within:ring-2 focus-within:ring-primary">
            Choose a photo instead
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                // Clear so choosing the same photo again still fires.
                if (inputRef.current) inputRef.current.value = '';
                if (files.length > 0) onChoosePhotos(files);
              }}
            />
          </label>
        )}
      </div>
      {footer}
    </div>
  );
}
