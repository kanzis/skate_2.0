import type { ExtractedFrame, SessionRecord } from '../types';
import { loadSessions as loadLegacyLocalSessions, saveSessions as saveLegacyLocalSessions } from './coachStorage';

const DB_NAME = 'coachframe_offline_db';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_FRAMES = 'frames';
const STORE_AUDIO = 'audio';
const MAX_OFFLINE_SESSIONS = 120;

interface StoredFramesRecord {
  sessionId: string;
  frames: ExtractedFrame[];
  savedAt: string;
}

interface StoredAudioRecord {
  sessionId: string;
  dataUrl: string;
  savedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

function openDb(): Promise<IDBDatabase> {
  if (!isIndexedDbSupported()) {
    return Promise.reject(new Error('Offline database is unavailable in this browser.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FRAMES)) {
        db.createObjectStore(STORE_FRAMES, { keyPath: 'sessionId' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO, { keyPath: 'sessionId' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Could not open offline storage.'));
    };
  });

  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Offline storage write failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Offline storage write aborted.'));
  });
}

function reqResult<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Offline storage read failed.'));
  });
}

/**
 * Loads all saved sessions directly from offline IndexedDB on this device.
 * Automatically migrates any older localStorage sessions once so nothing is lost.
 */
export async function getAllOfflineSessions(): Promise<SessionRecord[]> {
  if (!isIndexedDbSupported()) {
    return loadLegacyLocalSessions();
  }

  try {
    const db = await openDb();
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const store = tx.objectStore(STORE_SESSIONS);
    const existing = await reqResult<SessionRecord[]>(store.getAll());

    if (existing.length > 0) {
      return existing.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    }

    // One-time migration from legacy localStorage key if present
    const legacy = loadLegacyLocalSessions();
    if (legacy.length > 0) {
      const writeTx = db.transaction(STORE_SESSIONS, 'readwrite');
      const writeStore = writeTx.objectStore(STORE_SESSIONS);
      for (const s of legacy) {
        writeStore.put(s);
      }
      await txDone(writeTx);
      return legacy.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    }

    return [];
  } catch {
    return loadLegacyLocalSessions();
  }
}

/**
 * Saves or updates a session record offline on this device, optionally persisting
 * all extracted keyframes so the filmstrip and pose overlay stay available after reload.
 */
export async function putOfflineSession(
  session: SessionRecord,
  frames?: ExtractedFrame[]
): Promise<void> {
  if (!isIndexedDbSupported()) {
    const current = loadLegacyLocalSessions().filter((s) => s.id !== session.id);
    saveLegacyLocalSessions([session, ...current].slice(0, 24));
    return;
  }

  try {
    const db = await openDb();
    const storeNames = frames?.length ? [STORE_SESSIONS, STORE_FRAMES] : [STORE_SESSIONS];
    const tx = db.transaction(storeNames, 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(session);

    if (frames && frames.length > 0) {
      const rec: StoredFramesRecord = {
        sessionId: session.id,
        frames,
        savedAt: new Date().toISOString(),
      };
      tx.objectStore(STORE_FRAMES).put(rec);
    }

    await txDone(tx);

    // Keep lightweight legacy mirror trimmed to latest 10 sessions as extra safety
    const all = await getAllOfflineSessions();
    if (all.length > MAX_OFFLINE_SESSIONS) {
      const toRemove = all.slice(MAX_OFFLINE_SESSIONS);
      for (const old of toRemove) {
        await deleteOfflineSession(old.id);
      }
    }
    saveLegacyLocalSessions(all.slice(0, 10));
  } catch {
    const current = loadLegacyLocalSessions().filter((s) => s.id !== session.id);
    saveLegacyLocalSessions([session, ...current].slice(0, 20));
  }
}

export async function getOfflineFrames(sessionId: string): Promise<ExtractedFrame[]> {
  if (!isIndexedDbSupported()) return [];
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_FRAMES, 'readonly');
    const rec = await reqResult<StoredFramesRecord | undefined>(
      tx.objectStore(STORE_FRAMES).get(sessionId)
    );
    return Array.isArray(rec?.frames) ? rec.frames : [];
  } catch {
    return [];
  }
}

export async function putOfflineAudio(sessionId: string, dataUrl: string): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_AUDIO, 'readwrite');
    const rec: StoredAudioRecord = {
      sessionId,
      dataUrl,
      savedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE_AUDIO).put(rec);
    await txDone(tx);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export async function getOfflineAudio(sessionId: string): Promise<string | null> {
  if (!isIndexedDbSupported()) return null;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_AUDIO, 'readonly');
    const rec = await reqResult<StoredAudioRecord | undefined>(
      tx.objectStore(STORE_AUDIO).get(sessionId)
    );
    return typeof rec?.dataUrl === 'string' ? rec.dataUrl : null;
  } catch {
    return null;
  }
}

export async function deleteOfflineSession(sessionId: string): Promise<void> {
  if (!isIndexedDbSupported()) {
    saveLegacyLocalSessions(loadLegacyLocalSessions().filter((s) => s.id !== sessionId));
    return;
  }
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_SESSIONS, STORE_FRAMES, STORE_AUDIO], 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.objectStore(STORE_FRAMES).delete(sessionId);
    tx.objectStore(STORE_AUDIO).delete(sessionId);
    await txDone(tx);
    saveLegacyLocalSessions(loadLegacyLocalSessions().filter((s) => s.id !== sessionId));
  } catch {
    // Ignore gracefully
  }
}

export async function clearAllOfflineData(): Promise<void> {
  try {
    window.localStorage.removeItem('coachframe_sessions_v1');
  } catch {
    // Ignore
  }
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_SESSIONS, STORE_FRAMES, STORE_AUDIO], 'readwrite');
    tx.objectStore(STORE_SESSIONS).clear();
    tx.objectStore(STORE_FRAMES).clear();
    tx.objectStore(STORE_AUDIO).clear();
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export interface OfflineStorageSummary {
  usedBytes: number;
  sessionCount: number;
  frameSetsCount: number;
  audioCount: number;
}

export async function estimateOfflineStorage(): Promise<OfflineStorageSummary> {
  if (!isIndexedDbSupported()) {
    const legacy = loadLegacyLocalSessions();
    return {
      usedBytes: new Blob([JSON.stringify(legacy)]).size,
      sessionCount: legacy.length,
      frameSetsCount: 0,
      audioCount: 0,
    };
  }

  try {
    const db = await openDb();
    const tx = db.transaction([STORE_SESSIONS, STORE_FRAMES, STORE_AUDIO], 'readonly');
    const [sessionCount, frameSetsCount, audioCount] = await Promise.all([
      reqResult<number>(tx.objectStore(STORE_SESSIONS).count()),
      reqResult<number>(tx.objectStore(STORE_FRAMES).count()),
      reqResult<number>(tx.objectStore(STORE_AUDIO).count()),
    ]);

    let usedBytes = 0;
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usedBytes = est.usage ?? 0;
    }

    return {
      usedBytes,
      sessionCount,
      frameSetsCount,
      audioCount,
    };
  } catch {
    return { usedBytes: 0, sessionCount: 0, frameSetsCount: 0, audioCount: 0 };
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function exportOfflineBackup(): Promise<string> {
  const sessions = await getAllOfflineSessions();
  const payload = {
    app: 'Kanzis',
    version: 1,
    exportedAt: new Date().toISOString(),
    sessions,
  };
  return JSON.stringify(payload, null, 2);
}

export async function importOfflineBackup(jsonText: string): Promise<{ imported: number; sessions: SessionRecord[] }> {
  const parsed = JSON.parse(jsonText) as { sessions?: unknown };
  const candidate = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.sessions)
      ? parsed.sessions
      : null;

  if (!candidate) {
    throw new Error('That file does not look like a Kanzis backup.');
  }

  let imported = 0;
  for (const item of candidate) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as SessionRecord).id === 'string' &&
      typeof (item as SessionRecord).trickName === 'string' &&
      (item as SessionRecord).feedback &&
      typeof (item as SessionRecord).feedback.readinessScore === 'number'
    ) {
      await putOfflineSession(item as SessionRecord);
      imported++;
    }
  }

  if (imported === 0) {
    throw new Error('No valid practice sessions were found in that backup file.');
  }

  const sessions = await getAllOfflineSessions();
  return { imported, sessions };
}
