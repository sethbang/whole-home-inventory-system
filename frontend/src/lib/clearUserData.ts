/**
 * Forget everything cached for the signed-in user.
 *
 * Query keys aren't scoped by user and route loaders serve cached data
 * without refetching, so on a shared device the next user would otherwise
 * see the previous user's inventory. The service worker's NetworkFirst
 * runtime cache (see `workbox.runtimeCaching` in vite.config.ts) keys
 * responses by URL only, so it has to go too.
 */

import { queryClient } from '../queryClient';
import { logger } from './logger';

/** Must match `cacheName` of the /api/ rule in vite.config.ts. */
export const API_CACHE_NAME = 'api-cache';

export async function clearUserData(): Promise<void> {
  queryClient.clear();
  // Cache Storage only exists in secure contexts (and not in jsdom).
  if (typeof caches === 'undefined' || !caches) return;
  try {
    await caches.delete(API_CACHE_NAME);
  } catch (err) {
    logger.warn('could not clear the offline API cache', { err });
  }
}
