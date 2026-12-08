import { useEffect, useMemo } from 'react';
import { XMarkIcon } from '@heroicons/react/20/solid';

interface ShotStripProps {
  files: File[];
  onRemove: (index: number) => void;
}

/** Thumbnails of the photos taken so far, each with a remove button. */
export default function ShotStrip({ files, onRemove }: ShotStripProps) {
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  if (files.length === 0) return null;

  return (
    <ul
      aria-label="Photos taken"
      className="flex justify-center gap-2 overflow-x-auto px-2 pt-2"
    >
      {urls.map((url, i) => (
        <li key={url} className="relative shrink-0">
          <img
            src={url}
            alt={`Photo ${i + 1}`}
            className="h-[46px] w-[46px] rounded-lg border-2 border-white/85 object-cover"
          />
          <button
            type="button"
            onClick={() => onRemove(i)}
            aria-label={`Remove photo ${i + 1}`}
            // Raw colours: shown over the dark camera chrome.
            className="absolute -right-1.5 -top-1.5 grid h-5 w-5 touch-manipulation place-items-center rounded-full border border-white/50 bg-gray-900 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <XMarkIcon className="h-3 w-3" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
