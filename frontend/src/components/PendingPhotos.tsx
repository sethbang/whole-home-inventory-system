import { useEffect, useMemo } from 'react';
import { XMarkIcon } from '@heroicons/react/20/solid';

interface PendingPhotosProps {
  files: File[];
  onRemove: (index: number) => void;
}

/**
 * Thumbnails of photos picked or taken for an item that hasn't been saved
 * yet. They upload when the item is saved; until then this is the only
 * sign that a capture worked.
 */
export default function PendingPhotos({ files, onRemove }: PendingPhotosProps) {
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  if (files.length === 0) return null;

  return (
    <div className="mt-3">
      <p className="text-xs text-muted">
        {files.length} photo{files.length === 1 ? '' : 's'} will be added when you save.
      </p>
      <ul aria-label="Photos to add" className="mt-2 flex flex-wrap gap-2">
        {urls.map((url, i) => (
          <li key={url} className="relative h-20 w-20 overflow-hidden rounded-md border border-line">
            <img src={url} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute right-1 top-1 rounded-full bg-overlay p-1 text-white focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
