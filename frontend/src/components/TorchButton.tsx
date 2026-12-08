import { BoltIcon, BoltSlashIcon } from '@heroicons/react/24/outline';

interface TorchButtonProps {
  on: boolean;
  onToggle: () => void;
}

/** Flashlight toggle shown in the camera and scanner dialogs. */
export default function TorchButton({ on, onToggle }: TorchButtonProps) {
  const Icon = on ? BoltSlashIcon : BoltIcon;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={on ? 'Turn off flashlight' : 'Turn on flashlight'}
      className="inline-flex items-center rounded-md border border-line-strong bg-surface-raised px-4 py-2 text-sm font-medium text-muted shadow-sm hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
    >
      <Icon className="mr-2 h-5 w-5" />
      {on ? 'Light off' : 'Light on'}
    </button>
  );
}
