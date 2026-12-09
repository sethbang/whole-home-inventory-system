import { useEffect, useState } from 'react';

/**
 * Object URLs for showing `files` as images, released when the files
 * change or the component goes away.
 *
 * The URLs are made inside the effect (not in useMemo) so React's
 * StrictMode double mount can't leave the page showing URLs that the
 * first cleanup already revoked.
 */
export function useObjectUrls(files: File[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const made = files.map((file) => URL.createObjectURL(file));
    // Syncing with an external resource (object URLs) is what effects are
    // for; the state only mirrors it for rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrls(made);
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  return urls;
}
