import { XMarkIcon } from '@heroicons/react/20/solid';

import { useObjectUrls } from '../../hooks/useObjectUrls';

interface ShotStripProps {
  files: File[];
  onRemove: (index: number) => void;
  /** Become a vertical, scrolling column when a phone is on its side. */
  sideways?: boolean;
}

/** Thumbnails of the photos taken so far, each with a remove button. */
export default function ShotStrip({
  files,
  onRemove,
  sideways = false,
}: ShotStripProps) {
  const urls = useObjectUrls(files);

  if (files.length === 0) return null;

  return (
    <ul
      aria-label="Photos taken"
      className={`flex justify-center-safe gap-2 overflow-x-auto px-2 pt-2 ${
        sideways
          ? 'side:max-h-full side:flex-col side:overflow-x-hidden side:overflow-y-auto side:pb-2'
          : ''
      }`}
    >
      {files.map((file, i) => (
        <li key={urls[i] ?? `${i}-${file.name}`} className="relative shrink-0">
          <img
            src={urls[i]}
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
