/**
 * Whether to show the React Query devtools badge. It floats over the
 * bottom-right corner, where the camera's Done button sits, so it's off
 * unless asked for with VITE_QUERY_DEVTOOLS=true, and never in a build.
 */
export function showQueryDevtools(env: {
  DEV?: boolean;
  VITE_QUERY_DEVTOOLS?: string;
}): boolean {
  return env.DEV === true && env.VITE_QUERY_DEVTOOLS === 'true';
}
