import { useRef, type ReactNode } from 'react';
import {
  DevicePhoneMobileIcon,
  VideoCameraSlashIcon,
} from '@heroicons/react/24/outline';

export type PausedAction =
  | {
      kind: 'button';
      label: string;
      onClick: () => void;
      primary?: boolean;
      disabled?: boolean;
    }
  | { kind: 'library'; label: string; onChoose: (files: File[]) => void };

interface CameraPausedProps {
  heading: string;
  message: string;
  steps?: string[];
  /** Which picture to show above the heading. */
  icon?: 'off' | 'phone';
  actions: PausedAction[];
  /** Extra content under the actions, e.g. the chosen photos and Done. */
  footer?: ReactNode;
}

const buttonBase =
  'rounded-xl p-3 text-center font-semibold focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';
const primaryClass = `${buttonBase} bg-primary text-white hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2`;
const secondaryClass = `${buttonBase} border border-line-strong text-muted hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-primary`;

/**
 * The screen shown while the live camera isn't running: camera access is
 * off, or photos are coming from the phone's own camera. Unlike the live
 * camera it follows the Day / Night theme.
 */
export default function CameraPaused({
  heading,
  message,
  steps = [],
  icon = 'off',
  actions,
  footer,
}: CameraPausedProps) {
  const Icon = icon === 'phone' ? DevicePhoneMobileIcon : VideoCameraSlashIcon;
  return (
    <div className="absolute inset-0 flex flex-col overflow-y-auto bg-surface px-6 pt-20 side:pt-16 pb-[max(2.5rem,env(safe-area-inset-bottom))] text-fg">
      <div className="mb-4 grid h-14 w-14 place-items-center side:hidden rounded-2xl bg-surface-muted">
        <Icon className="h-7 w-7 text-muted" aria-hidden="true" />
      </div>
      <h3 className="mb-1.5 text-lg font-semibold">{heading}</h3>
      <p className="mb-3.5 text-sm text-muted">{message}</p>
      {steps.length > 0 && (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      {/* Sideways there's little height: the actions sit in one row. */}
      <div className="mt-auto grid gap-2.5 pt-6 side:auto-cols-fr side:grid-flow-col side:pt-3">
        {actions.map((action) =>
          action.kind === 'library' ? (
            <LibraryButton key={action.label} {...action} />
          ) : (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={action.primary ? primaryClass : secondaryClass}
            >
              {action.label}
            </button>
          ),
        )}
      </div>
      {footer}
    </div>
  );
}

function LibraryButton({
  label,
  onChoose,
}: {
  label: string;
  onChoose: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <label
      className={`${secondaryClass} cursor-pointer focus-within:ring-2 focus-within:ring-primary`}
    >
      {label}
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
          if (files.length > 0) onChoose(files);
        }}
      />
    </label>
  );
}
