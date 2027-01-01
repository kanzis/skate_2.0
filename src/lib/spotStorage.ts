import type { SkateSpot } from '../types';

const SPOTS_KEY = 'kanzis_user_spots_v1';
const TERMS_KEY = 'kanzis_map_terms_accepted_v1';

export function loadUserSpots(): SkateSpot[] {
  try {
    const raw = window.localStorage.getItem(SPOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is SkateSpot =>
        Boolean(s) &&
        typeof s.id === 'string' &&
        typeof s.lat === 'number' &&
        typeof s.lng === 'number' &&
        (s.rating === 'green' || s.rating === 'yellow' || s.rating === 'red')
    );
  } catch {
    return [];
  }
}

export function saveUserSpots(spots: SkateSpot[]): void {
  try {
    window.localStorage.setItem(SPOTS_KEY, JSON.stringify(spots.slice(0, 100)));
  } catch {
    // Ignore storage quota errors
  }
}

export function hasAcceptedMapTerms(): boolean {
  try {
    return window.localStorage.getItem(TERMS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function acceptMapTerms(): void {
  try {
    window.localStorage.setItem(TERMS_KEY, 'true');
  } catch {
    // Ignore storage errors
  }
}
