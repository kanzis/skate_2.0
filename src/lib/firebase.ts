import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { CoachTone, SessionRecord, Sport, UserProfile } from '../types';

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 24;
export const USERNAME_REGEX = /^[a-zA-Z0-9_.-]+$/;
export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

const ALLOWED_SPORTS = new Set<Sport>([
  'Skateboard',
  'Soccer',
  'Basketball',
  'Calisthenics',
  'Gymnastics',
  'Jump Rope',
  'Dance',
  'Parkour',
  'Other',
]);

const ALLOWED_TONES = new Set<CoachTone>(['encouraging', 'direct', 'step-by-step']);

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function isValidUsername(username: string): boolean {
  const trimmed = username.trim();
  return (
    trimmed.length >= USERNAME_MIN &&
    trimmed.length <= USERNAME_MAX &&
    USERNAME_REGEX.test(trimmed)
  );
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export function formatAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : '';

  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Google sign-in isn't enabled for "${host}" yet. Add "${host}" under Firebase Console > Authentication > Settings > Authorized domains (or sign in from the published web app).`;
  }
  if (code === 'auth/popup-blocked') {
    return 'Your browser blocked the Google sign-in window. Allow pop-ups for Kanzis and try again.';
  }
  if (
    code === 'auth/operation-not-supported-in-this-environment' ||
    msg.includes('disallowed_useragent')
  ) {
    return 'Google sign-in is blocked inside this embedded Android app view. Open your published Kanzis link in Chrome to sign in and sync.';
  }
  if (code === 'auth/network-request-failed') {
    return 'No internet connection right now. Try signing in again when you are back online.';
  }
  return msg || 'Google sign-in failed. Please try again.';
}

function safeSport(val: unknown): Sport {
  return typeof val === 'string' && ALLOWED_SPORTS.has(val as Sport)
    ? (val as Sport)
    : 'Skateboard';
}

function safeTone(val: unknown): CoachTone {
  return typeof val === 'string' && ALLOWED_TONES.has(val as CoachTone)
    ? (val as CoachTone)
    : 'encouraging';
}

function clampStr(val: unknown, max: number): string {
  return typeof val === 'string' ? val.trim().slice(0, max) : '';
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  if (!uid || !ID_REGEX.test(uid)) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid: String(d.uid ?? uid),
      username: String(d.username ?? ''),
      displayName: String(d.displayName ?? ''),
      email: String(d.email ?? ''),
      preferredSport: safeSport(d.preferredSport),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserProfile(params: {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  preferredSport: Sport;
  isNew: boolean;
}): Promise<UserProfile> {
  const cleanUsername = params.username.trim();
  if (!isValidUsername(cleanUsername)) {
    throw new Error(
      `Username must be ${USERNAME_MIN}–${USERNAME_MAX} characters (letters, numbers, _, ., or -).`
    );
  }

  const cleanDisplayName = clampStr(params.displayName, 60);
  const cleanEmail = clampStr(params.email, 160);
  const cleanSport = safeSport(params.preferredSport);
  const path = `users/${params.uid}`;
  const ref = doc(db, 'users', params.uid);

  try {
    if (params.isNew) {
      await setDoc(ref, {
        uid: params.uid,
        username: cleanUsername,
        displayName: cleanDisplayName,
        email: cleanEmail,
        preferredSport: cleanSport,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        username: cleanUsername,
        displayName: cleanDisplayName,
        preferredSport: cleanSport,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      uid: params.uid,
      username: cleanUsername,
      displayName: cleanDisplayName,
      email: cleanEmail,
      preferredSport: cleanSport,
    };
  } catch (error) {
    handleFirestoreError(
      error,
      params.isNew ? OperationType.CREATE : OperationType.UPDATE,
      path
    );
  }
}

function buildCompactSessionPayload(uid: string, session: SessionRecord) {
  const cleanFollowUps = Array.isArray(session.followUps)
    ? session.followUps.slice(-40).map((m) => ({
        id: clampStr(m.id, 60) || `m_${Date.now()}`,
        role: m.role === 'coach' ? 'coach' : 'student',
        text: clampStr(m.text, 800),
        createdAt: clampStr(m.createdAt, 40) || new Date().toISOString(),
      }))
    : [];

  const cleanFixes = Array.isArray(session.feedback.fixes)
    ? session.feedback.fixes.slice(0, 4).map((fx) => ({
        timestamp: clampStr(fx.timestamp, 40),
        issue: clampStr(fx.issue, 300),
        howToFix: clampStr(fx.howToFix, 400),
      }))
    : [];

  const cleanAngles = Array.isArray(session.feedback.angleCallouts)
    ? session.feedback.angleCallouts.slice(0, 4).map((ac) => ({
        label: clampStr(ac.label, 80),
        value: clampStr(ac.value, 60),
        note: clampStr(ac.note, 260),
      }))
    : [];

  const cleanWell = Array.isArray(session.feedback.whatWentWell)
    ? session.feedback.whatWentWell.slice(0, 4).map((s) => clampStr(s, 300))
    : [];

  const cleanPlan = Array.isArray(session.feedback.progressionPlan)
    ? session.feedback.progressionPlan.slice(0, 4).map((s) => clampStr(s, 300))
    : [];

  const safeScore = Math.max(
    1,
    Math.min(10, Math.round(Number(session.feedback.readinessScore) || 5))
  );
  const safeDuration = Math.max(
    0,
    Math.min(300, Number(session.durationSec) || 0)
  );
  const frameCount = Math.max(
    0,
    Math.min(24, Math.round(session.frameTimestamps?.length ?? 0))
  );
  const peakFrameIndex = Math.max(
    0,
    Math.min(24, Math.round(session.peakFrameIndex ?? 0))
  );

  return {
    id: clampStr(session.id, 80),
    ownerId: uid,
    trickName: clampStr(session.trickName, 80) || 'Trick',
    sport: safeSport(session.sport),
    tone: safeTone(session.tone),
    note: clampStr(session.note, 300),
    durationSec: safeDuration,
    readinessScore: safeScore,
    headline: clampStr(session.feedback.headline, 200),
    spokenFeedback: clampStr(session.feedback.spokenFeedback, 1200),
    whatWentWell: cleanWell,
    fixes: cleanFixes,
    nextDrill: clampStr(session.feedback.nextDrill, 500),
    safetyNote: clampStr(session.feedback.safetyNote, 400),
    comparisonNote: clampStr(session.feedback.comparisonNote, 600),
    progressionPlan: cleanPlan,
    angleCallouts: cleanAngles,
    followUps: cleanFollowUps,
    frameCount,
    peakFrameIndex,
    deepCoaching: session.deepCoaching !== false,
    clientCreatedAt: clampStr(session.createdAt, 40) || new Date().toISOString(),
    syncedAt: serverTimestamp(),
  };
}

export async function syncSessionToCloud(
  uid: string,
  session: SessionRecord,
  mode: 'create' | 'update' = 'create'
): Promise<void> {
  if (!uid || !session.id || !ID_REGEX.test(session.id)) return;
  const path = `users/${uid}/sessions/${session.id}`;
  const ref = doc(db, 'users', uid, 'sessions', session.id);

  try {
    if (mode === 'update') {
      const payload = buildCompactSessionPayload(uid, session);
      await updateDoc(ref, {
        followUps: payload.followUps,
        syncedAt: serverTimestamp(),
      });
    } else {
      const payload = buildCompactSessionPayload(uid, session);
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(
      error,
      mode === 'update' ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

export async function fetchCloudSessions(uid: string): Promise<SessionRecord[]> {
  if (!uid || !ID_REGEX.test(uid)) return [];
  const path = `users/${uid}/sessions`;
  try {
    const q = query(
      collection(db, 'users', uid, 'sessions'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const out: SessionRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const frameCount = typeof d.frameCount === 'number' ? d.frameCount : 0;
      out.push({
        id: String(d.id ?? docSnap.id),
        trickName: String(d.trickName ?? 'Trick'),
        sport: safeSport(d.sport),
        tone: safeTone(d.tone),
        note: String(d.note ?? ''),
        durationSec: typeof d.durationSec === 'number' ? d.durationSec : 0,
        thumbnailUrl: '',
        frameTimestamps: Array.from({ length: frameCount }, (_, i) => i * 0.5),
        peakFrameIndex: typeof d.peakFrameIndex === 'number' ? d.peakFrameIndex : 0,
        deepCoaching: d.deepCoaching !== false,
        feedback: {
          headline: String(d.headline ?? ''),
          spokenFeedback: String(d.spokenFeedback ?? ''),
          whatWentWell: Array.isArray(d.whatWentWell) ? d.whatWentWell.map(String) : [],
          fixes: Array.isArray(d.fixes)
            ? d.fixes.map((fx: { timestamp?: unknown; issue?: unknown; howToFix?: unknown }) => ({
                timestamp: String(fx.timestamp ?? ''),
                issue: String(fx.issue ?? ''),
                howToFix: String(fx.howToFix ?? ''),
              }))
            : [],
          nextDrill: String(d.nextDrill ?? ''),
          readinessScore: Math.max(1, Math.min(10, Number(d.readinessScore) || 5)),
          safetyNote: String(d.safetyNote ?? ''),
          comparisonNote: String(d.comparisonNote ?? ''),
          progressionPlan: Array.isArray(d.progressionPlan) ? d.progressionPlan.map(String) : [],
          angleCallouts: Array.isArray(d.angleCallouts)
            ? d.angleCallouts.map((ac: { label?: unknown; value?: unknown; note?: unknown }) => ({
                label: String(ac.label ?? ''),
                value: String(ac.value ?? ''),
                note: String(ac.note ?? ''),
              }))
            : [],
        },
        followUps: Array.isArray(d.followUps)
          ? d.followUps.map((m: { id?: unknown; role?: unknown; text?: unknown; createdAt?: unknown }) => ({
              id: String(m.id ?? ''),
              role: m.role === 'coach' ? 'coach' : 'student',
              text: String(m.text ?? ''),
              createdAt: String(m.createdAt ?? ''),
            }))
          : [],
        createdAt: String(d.clientCreatedAt ?? new Date().toISOString()),
      });
    });
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteCloudSession(uid: string, sessionId: string): Promise<void> {
  if (!uid || !sessionId || !ID_REGEX.test(sessionId)) return;
  const path = `users/${uid}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
