import { BoltIcon } from '@heroicons/react/24/outline';
import { BoltIcon as BoltSolidIcon } from '@heroicons/react/24/solid';

import { roundButton, roundButtonOn } from './camera/styles';

interface TorchButtonProps {
  on: boolean;
  onToggle: () => void;
}

/**
 * Round flashlight toggle for the camera dialogs. Its state shows as
 * colour (yellow and filled when on) and as `aria-pressed`, not as text.
 */
export default function TorchButton({ on, onToggle }: TorchButtonProps) {
  const Icon = on ? BoltSolidIcon : BoltIcon;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={on ? 'Turn off flashlight' : 'Turn on flashlight'}
      className={on ? roundButtonOn : roundButton}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}
