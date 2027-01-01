const rawBase =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL)
    : '';

export const API_BASE = rawBase.trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

export function formatCoachFetchError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return API_BASE
      ? "Couldn't reach the Kanzis coaching server. Make sure your phone is online and the Kanzis web app is published live."
      : "Couldn't reach the Kanzis coaching server. Check your internet connection and try again.";
  }
  return msg || fallback;
}
