import {
  Camera,
  Clock,
  GitCompare,
  Loader2,
  MapPin,
  MessageSquareText,
  Send,
  User as UserIcon,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraRecorder } from './components/CameraRecorder';
import { FeedbackView } from './components/FeedbackView';
import { HistoryView } from './components/HistoryView';
import { ProfileView } from './components/ProfileView';
import { SpotMapView } from './components/SpotMapView';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { formatRelativeDate } from './lib/coachStorage';
import { apiUrl, formatCoachFetchError } from './lib/apiBase';
import {
  auth,
  deleteCloudSession,
  fetchCloudSessions,
  fetchUserProfile,
  formatAuthError,
  saveUserProfile,
  signInWithGoogle,
  signOutUser,
  syncSessionToCloud,
} from './lib/firebase';
import {
  deleteOfflineSession,
  getAllOfflineSessions,
  getOfflineFrames,
  putOfflineSession,
} from './lib/offlineDb';
import { extractVideoFrames } from './lib/videoFrames';
import type {
  CoachFeedback,
  CoachTab,
  CoachTone,
  ExtractedFrame,
  FollowUpMessage,
  SessionRecord,
  Sport,
  TrimRange,
  UserProfile,
} from './types';

const SPORTS: Sport[] = [
  'Skateboard',
  'Soccer',
  'Basketball',
  'Calisthenics',
  'Gymnastics',
  'Jump Rope',
  'Dance',
  'Parkour',
  'Other',
];

const TRICK_SUGGESTIONS: Record<Sport, string[]> = {
  Skateboard: ['Ollie', 'Kickflip', 'Heelflip', 'Pop Shuvit'],
  Soccer: ['Rainbow Flick', 'Stepover', 'Knuckleball', 'Juggling'],
  Basketball: ['Jump Shot', 'Euro Step', 'Between the Legs', 'Layup'],
  Calisthenics: ['Muscle-Up', 'Handstand', 'Front Lever', 'Pistol Squat'],
  Gymnastics: ['Cartwheel', 'Back Tuck', 'Roundoff', 'Handstand'],
  'Jump Rope': ['Double Under', 'Criss-Cross', 'Side Swing', 'Boxer Step'],
  Dance: ['Moonwalk', 'Pirouette', 'Popping Wave', 'Freeze'],
  Parkour: ['Kong Vault', 'Precision Jump', 'Wall Run', 'Safety Roll'],
  Other: ['Balance Drill', 'Jump Form', 'Footwork'],
};

const TONE_OPTIONS: Array<{ value: CoachTone; label: string }> = [
  { value: 'encouraging', label: 'Encouraging' },
  { value: 'direct', label: 'Direct' },
  { value: 'step-by-step', label: 'Step-by-step' },
];

export default function App() {
  const [tab, setTab] = useState<CoachTab>('coach');
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [liveFramesBySession, setLiveFramesBySession] = useState<Record<string, ExtractedFrame[]>>({});

  const [clipBlob, setClipBlob] = useState<Blob | null>(null);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [trimRange, setTrimRange] = useState<TrimRange | null>(null);
  const [sport, setSport] = useState<Sport>('Skateboard');
  const [trickName, setTrickName] = useState('');
  const [note, setNote] = useState('');
  const [tone, setTone] = useState<CoachTone>('encouraging');
  const [deepCoaching, setDeepCoaching] = useState(true);
  const [compareWithLast, setCompareWithLast] = useState(true);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStage, setAnalyzeStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [askingFollowUp, setAskingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);

  // Firebase Auth & Cloud Sync state
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const sessionsRef = useRef<SessionRecord[]>([]);
  const localHydratedRef = useRef(false);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const mergeAndSyncSessions = useCallback(async (uid: string) => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const localList = localHydratedRef.current
        ? sessionsRef.current
        : await getAllOfflineSessions();
      const cloudList = await fetchCloudSessions(uid);

      const mergedMap = new Map<string, SessionRecord>();
      // Seed with cloud sessions first (from other devices)
      for (const cs of cloudList) {
        mergedMap.set(cs.id, cs);
      }

      const toUpload: SessionRecord[] = [];
      // Merge local sessions over cloud to preserve local thumbnails/frames
      for (const ls of localList) {
        const existing = mergedMap.get(ls.id);
        if (existing) {
          const mergedFollowUps =
            ls.followUps.length >= existing.followUps.length
              ? ls.followUps
              : existing.followUps;
          mergedMap.set(ls.id, {
            ...existing,
            ...ls,
            followUps: mergedFollowUps,
          });
        } else {
          mergedMap.set(ls.id, ls);
          toUpload.push(ls);
        }
      }

      // Upload offline-only sessions created before sign-in (capped safely)
      for (const missing of toUpload.slice(0, 30)) {
        await syncSessionToCloud(uid, missing, 'create');
      }

      const merged = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      // Persist newly pulled cloud sessions offline too
      for (const item of cloudList) {
        const localMatch = localList.find((l) => l.id === item.id);
        if (!localMatch) {
          await putOfflineSession(item);
        }
      }

      setSessions(merged);
      setSyncMessage(
        toUpload.length > 0
          ? `Backed up ${toUpload.length} clip${toUpload.length === 1 ? '' : 's'} & synced ${merged.length} total.`
          : `All ${merged.length} clip${merged.length === 1 ? '' : 's'} synced across devices.`
      );
    } catch {
      setSyncMessage('Could not sync right now — your offline copies are safe.');
    } finally {
      setIsSyncing(false);
    }
  }, []);

  // Hydrate full practice log from offline IndexedDB on startup
  useEffect(() => {
    let active = true;
    getAllOfflineSessions().then((loaded) => {
      if (active) {
        localHydratedRef.current = true;
        setSessions(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to Google Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthError(null);
      setSyncMessage(null);

      if (!user) {
        setUserProfile(null);
        setAuthReady(true);
        return;
      }

      try {
        const profile = await fetchUserProfile(user.uid);
        setUserProfile(profile);
        if (profile) {
          setSport(profile.preferredSport);
          await mergeAndSyncSessions(user.uid);
        } else {
          // New Google sign-in without a username yet: route straight to username setup
          setTab('profile');
        }
      } catch {
        setAuthError('Could not load your saved profile right now. Try refreshing.');
      } finally {
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, [mergeAndSyncSessions]);

  useEffect(() => {
    return () => {
      if (clipUrl) URL.revokeObjectURL(clipUrl);
    };
  }, [clipUrl]);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;

  const previousMatch = trickName.trim()
    ? sessions.find(
        (s) => s.trickName.trim().toLowerCase() === trickName.trim().toLowerCase()
      ) ?? null
    : null;

  const activePreviousSession = activeSession?.previousSessionId
    ? sessions.find((s) => s.id === activeSession.previousSessionId) ?? null
    : null;

  // Lazily hydrate 12 saved keyframes from IndexedDB when viewing a past session offline
  useEffect(() => {
    if (!activeSession) return;
    if (liveFramesBySession[activeSession.id]?.length) return;
    let active = true;
    getOfflineFrames(activeSession.id).then((frames) => {
      if (active && frames.length > 0) {
        setLiveFramesBySession((prev) => ({
          ...prev,
          [activeSession.id]: frames,
        }));
      }
    });
    return () => {
      active = false;
    };
  }, [activeSession?.id, liveFramesBySession]);

  const handleClipReady = (blob: Blob, previewUrl: string) => {
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    setClipBlob(blob);
    setClipUrl(previewUrl);
    setTrimRange(null);
    setErrorMsg(null);
  };

  const handleClearClip = () => {
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    setClipBlob(null);
    setClipUrl(null);
    setTrimRange(null);
    setErrorMsg(null);
  };

  const extractRawBase64 = (dataUrl: string): string | undefined => {
    const marker = 'base64,';
    const idx = dataUrl.indexOf(marker);
    if (idx < 0) return undefined;
    const raw = dataUrl.slice(idx + marker.length);
    return raw.length >= 20 && raw.length <= 1_500_000 ? raw : undefined;
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);

    if (!clipBlob) {
      setErrorMsg('Record or upload a clip first so your coach has something to watch.');
      return;
    }
    const cleanTrick = trickName.trim();
    if (!cleanTrick) {
      setErrorMsg('Type the name of the trick you are trying.');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('You are offline right now. Connect to send a new clip — your saved clips and progress charts still open offline in Progress.');
      return;
    }

    const matchedPrev = compareWithLast ? previousMatch : null;

    setAnalyzing(true);
    try {
      setAnalyzeStage('Scanning clip for peak motion...');
      const { frames, durationSec, peakIndex } = await extractVideoFrames(
        clipBlob,
        12,
        512,
        trimRange
      );

      setAnalyzeStage(
        deepCoaching
          ? 'Coach is breaking down every angle...'
          : 'Your coach is watching it back...'
      );

      const previousAttemptPayload = matchedPrev
        ? {
            trickName: matchedPrev.trickName,
            readinessScore: matchedPrev.feedback.readinessScore,
            headline: matchedPrev.feedback.headline,
            fixesSummary: matchedPrev.feedback.fixes
              .map((fx) => `${fx.timestamp}: ${fx.issue}`)
              .join(' | '),
            thumbnailBase64: matchedPrev.thumbnailUrl
              ? extractRawBase64(matchedPrev.thumbnailUrl)
              : undefined,
          }
        : undefined;

      const res = await fetch(apiUrl('/api/analyze-clip'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trickName: cleanTrick,
          sport,
          tone,
          note: note.trim(),
          deepCoaching,
          peakIndex,
          frames: frames.map((f) => ({
            timestampSec: f.timestampSec,
            base64: f.base64,
          })),
          previousAttempt: previousAttemptPayload,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        feedback?: CoachFeedback;
        error?: string;
      };

      if (!res.ok || !data.feedback) {
        throw new Error(data.error || 'Could not reach your coach right now. Try again in a moment.');
      }

      const id = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const thumbFrame = frames[peakIndex] ?? frames[Math.floor(frames.length / 2)] ?? frames[0];

      const record: SessionRecord = {
        id,
        trickName: cleanTrick,
        sport,
        tone,
        note: note.trim(),
        durationSec,
        thumbnailUrl: thumbFrame?.dataUrl ?? '',
        frameTimestamps: frames.map((f) => f.timestampSec),
        peakFrameIndex: peakIndex,
        previousSessionId: matchedPrev?.id,
        comparedTrickName: matchedPrev?.trickName,
        deepCoaching,
        feedback: data.feedback,
        followUps: [],
        createdAt: new Date().toISOString(),
      };

      await putOfflineSession(record, frames);

      if (authUser && userProfile) {
        syncSessionToCloud(authUser.uid, record, 'create').catch(() => {
          // Saved offline; user can hit Sync now later
        });
      }

      setLiveFramesBySession((prev) => ({ ...prev, [id]: frames }));
      setSessions((prev) => [record, ...prev]);
      setActiveSessionId(id);
      setNote('');
      setFollowUpError(null);
      setTab('feedback');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorMsg(formatCoachFetchError(err, 'Something went wrong analyzing that clip.'));
    } finally {
      setAnalyzing(false);
      setAnalyzeStage('');
    }
  };

  const handleAskFollowUp = async (question: string) => {
    if (!activeSession) return;
    setFollowUpError(null);
    setAskingFollowUp(true);

    const studentMsg: FollowUpMessage = {
      id: `m_${Date.now()}_s`,
      role: 'student',
      text: question,
      createdAt: new Date().toISOString(),
    };

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? { ...s, followUps: [...s.followUps, studentMsg] }
          : s
      )
    );

    try {
      const res = await fetch(apiUrl('/api/ask-coach'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trickName: activeSession.trickName,
          sport: activeSession.sport,
          tone: activeSession.tone,
          headline: activeSession.feedback.headline,
          spokenFeedback: activeSession.feedback.spokenFeedback,
          question,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        answer?: string;
        error?: string;
      };

      if (!res.ok || !data.answer) {
        throw new Error(data.error || 'Could not get a reply right now.');
      }

      const coachMsg: FollowUpMessage = {
        id: `m_${Date.now()}_c`,
        role: 'coach',
        text: data.answer,
        createdAt: new Date().toISOString(),
      };

      setSessions((prev) => {
        const updated = prev.map((s) =>
          s.id === activeSession.id
            ? { ...s, followUps: [...s.followUps, coachMsg] }
            : s
        );
        const match = updated.find((s) => s.id === activeSession.id);
        if (match) {
          void putOfflineSession(match);
          if (authUser && userProfile) {
            syncSessionToCloud(authUser.uid, match, 'update').catch(() => {});
          }
        }
        return updated;
      });
    } catch (err) {
      setFollowUpError(formatCoachFetchError(err, 'Could not reach your coach.'));
    } finally {
      setAskingFollowUp(false);
    }
  };

  const handleDeleteSession = (id: string) => {
    void deleteOfflineSession(id);
    if (authUser && userProfile) {
      deleteCloudSession(authUser.uid, id).catch(() => {});
    }
    setSessions((prev) => prev.filter((s) => s.id !== id));
    setLiveFramesBySession((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    if (activeSessionId === id) {
      setActiveSessionId(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      const user = await signInWithGoogle();
      const profile = await fetchUserProfile(user.uid);
      if (!profile) {
        setTab('profile');
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (code !== 'auth/popup-closed-by-user' && !msg.includes('popup-closed-by-user')) {
        setAuthError(formatAuthError(err));
      }
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutUser();
    setUserProfile(null);
    setSyncMessage(null);
  };

  const handleSaveProfile = async (data: {
    username: string;
    displayName: string;
    preferredSport: Sport;
  }) => {
    if (!authUser) throw new Error('Sign in with Google first.');
    const isNew = !userProfile;
    const saved = await saveUserProfile({
      uid: authUser.uid,
      username: data.username,
      displayName: data.displayName,
      email: authUser.email ?? '',
      preferredSport: data.preferredSport,
      isNew,
    });
    setUserProfile(saved);
    setSport(saved.preferredSport);
    await mergeAndSyncSessions(authUser.uid);
  };

  const suggestions = TRICK_SUGGESTIONS[sport];
  const canSubmit = Boolean(clipBlob && trickName.trim() && !analyzing);

  return (
    <div className="min-h-screen flex flex-col text-slate-100">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-[#071226]/95 backdrop-blur-md border-b border-[#1E3A6B]">
        <div className="max-w-[1200px] mx-auto h-[54px] md:h-16 px-4 md:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setTab('coach')}
            className="font-display text-[19px] md:text-[20px] font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2"
          >
            <img
              src="/icon.svg"
              alt=""
              className="w-7 h-7 rounded-lg shrink-0"
              aria-hidden="true"
            />
            <span>Kan<span className="text-[#39FF88]">zis</span></span>
          </button>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
            {(
              [
                { id: 'coach', label: 'Coach' },
                { id: 'feedback', label: 'Feedback' },
                { id: 'log', label: 'Progress' },
                { id: 'map', label: 'Map' },
                { id: 'profile', label: userProfile ? `@${userProfile.username}` : 'Account' },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active ? 'text-[#39FF88]' : 'text-[#9DB2CE] hover:text-white'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-[21px] h-[2px] bg-[#39FF88]" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setTab('profile')}
              className="md:hidden min-h-[40px] px-3.5 rounded-xl border border-[#244680] bg-[#0D1D3A] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserIcon className="w-3.5 h-3.5 text-[#39FF88]" />
              {userProfile ? `@${userProfile.username}` : 'Sign in'}
            </button>
            <button
              type="button"
              onClick={() => setTab('coach')}
              className="hidden sm:inline-flex items-center justify-center min-h-[38px] px-4 rounded-xl bg-[#39FF88] hover:bg-[#22E574] text-[#042312] text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              New Clip
            </button>
          </div>
        </div>
      </header>

      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <OfflineBanner />

      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 md:px-8 pt-5 md:pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-12">
        {tab === 'coach' && (
          <form
            onSubmit={handleAnalyze}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start"
          >
            <div className="lg:col-span-7 flex flex-col gap-4">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                  Show your coach the clip.
                </h1>
                <p className="text-sm text-[#9DB2CE] mt-1">
                  Record a quick attempt, name the trick, and get real, plain-spoken feedback on what to tweak next.
                </p>
              </div>

              <CameraRecorder
                clipUrl={clipUrl}
                trimRange={trimRange}
                onTrimChange={setTrimRange}
                onClipReady={handleClipReady}
                onClearClip={handleClearClip}
                disabled={analyzing}
              />
            </div>

            <div className="lg:col-span-5 bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-5">
              <div>
                <span className="block text-xs font-semibold text-[#9DB2CE] mb-2">
                  Sport or style
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SPORTS.map((item) => {
                    const active = sport === item;
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setSport(item)}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#3B82F6] border-[#60A5FA] text-white'
                            : 'bg-[#08152B] border-[#1E3A6B] text-[#CBD5E1] hover:border-[#60A5FA]'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="trick-name-input"
                  className="block text-xs font-semibold text-[#9DB2CE] mb-1.5"
                >
                  What trick are you trying?
                </label>
                <input
                  id="trick-name-input"
                  type="text"
                  value={trickName}
                  onChange={(e) => setTrickName(e.target.value)}
                  placeholder={`e.g. ${suggestions[0]}`}
                  maxLength={80}
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setTrickName(s)}
                      className="text-xs text-[#60A5FA] hover:text-[#39FF88] underline underline-offset-2 cursor-pointer transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="student-note-input"
                  className="block text-xs font-semibold text-[#9DB2CE] mb-1.5"
                >
                  Anything feel off? <span className="font-normal text-[#6E86A8]">(optional)</span>
                </label>
                <input
                  id="student-note-input"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. I keep landing behind it"
                  maxLength={300}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-[#9DB2CE] mb-2">
                  Coaching style
                </span>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#08152B] border border-[#1E3A6B] rounded-xl">
                  {TONE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTone(opt.value)}
                      className={`min-h-[44px] px-2 rounded-lg text-center transition-colors cursor-pointer ${
                        tone === opt.value
                          ? 'bg-[#3B82F6] text-white'
                          : 'text-[#9DB2CE] hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-semibold whitespace-nowrap">{opt.label}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Deep Breakdown Toggle */}
              <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#1E3A6B]/80">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">Deep breakdown</div>
                  <div className="text-[11px] text-[#9DB2CE]">
                    {deepCoaching
                      ? 'Slower, thorough angle & progression notes'
                      : 'Faster quick-check feedback'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={deepCoaching}
                  onClick={() => setDeepCoaching((v) => !v)}
                  className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${
                    deepCoaching ? 'bg-[#39FF88]' : 'bg-[#162C55]'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 w-5 h-5 rounded-full transition-transform ${
                      deepCoaching ? 'translate-x-5 bg-[#042312]' : 'translate-x-0 bg-[#9DB2CE]'
                    }`}
                  />
                </button>
              </div>

              {/* Before & After Comparison Toggle (auto-shown when trick matches history) */}
              {previousMatch && (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#08152B] border border-[#39FF88]/35 px-3.5 py-2.5">
                  <div className="min-w-0 flex items-center gap-2.5">
                    <GitCompare className="w-4 h-4 text-[#39FF88] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        Compare with last {previousMatch.trickName}
                      </div>
                      <div className="text-[11px] text-[#9DB2CE] font-mono tabular-nums">
                        {previousMatch.feedback.readinessScore}/10 · {formatRelativeDate(previousMatch.createdAt)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={compareWithLast}
                    onClick={() => setCompareWithLast((v) => !v)}
                    className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                      compareWithLast ? 'bg-[#39FF88]' : 'bg-[#162C55]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform ${
                        compareWithLast ? 'translate-x-5 bg-[#042312]' : 'translate-x-0 bg-[#9DB2CE]'
                      }`}
                    />
                  </button>
                </div>
              )}

              {errorMsg && (
                <p
                  className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3.5 py-2.5 font-medium leading-snug"
                  role="alert"
                >
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full min-h-[50px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] disabled:bg-[#162C55] disabled:text-[#6E86A8] text-[#042312] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed active:scale-[0.99] shadow-[0_0_24px_rgba(57,255,136,0.2)] disabled:shadow-none"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {analyzeStage || 'Sending to coach...'}
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Send to Coach
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {tab === 'feedback' &&
          (activeSession ? (
            <FeedbackView
              session={activeSession}
              previousSession={activePreviousSession}
              liveFrames={liveFramesBySession[activeSession.id]}
              onBackToCoach={() => setTab('coach')}
              onAskFollowUp={handleAskFollowUp}
              askingFollowUp={askingFollowUp}
              followUpError={followUpError}
            />
          ) : (
            <div className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-8 text-center flex flex-col items-center gap-3 max-w-lg mx-auto my-8">
              <h2 className="font-display text-xl font-bold text-white">
                No coaching note yet
              </h2>
              <p className="text-sm text-[#9DB2CE]">
                Record or upload a clip, name the trick you are practicing, and your teacher’s breakdown will appear here.
              </p>
              <button
                type="button"
                onClick={() => setTab('coach')}
                className="mt-2 min-h-[44px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] text-[#042312] text-sm font-bold cursor-pointer"
              >
                Record a Clip
              </button>
            </div>
          ))}

        {tab === 'log' && (
          <HistoryView
            sessions={sessions}
            onSelectSession={(sess) => {
              setActiveSessionId(sess.id);
              setFollowUpError(null);
              setTab('feedback');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onDeleteSession={handleDeleteSession}
            onReplaceSessions={(merged) => {
              setSessions(merged);
              if (merged.length === 0) {
                setLiveFramesBySession({});
                setActiveSessionId(null);
              }
            }}
            onStartNew={() => setTab('coach')}
          />
        )}

        {tab === 'map' && <SpotMapView />}

        {tab === 'profile' && (
          <ProfileView
            authReady={authReady}
            authUser={authUser}
            profile={userProfile}
            sessionCount={sessions.length}
            isSyncing={isSyncing}
            syncMessage={syncMessage}
            authError={authError}
            onSignIn={handleGoogleSignIn}
            onSignOut={handleGoogleSignOut}
            onSaveProfile={handleSaveProfile}
            onSyncNow={async () => {
              if (authUser && userProfile) {
                await mergeAndSyncSessions(authUser.uid);
              }
            }}
            onBackToCoach={() => setTab('coach')}
          />
        )}
      </main>

      {/* Fixed Bottom Tab Bar for Mobile Thumb Zone (64px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 pb-[env(safe-area-inset-bottom)] bg-[#071226]/95 backdrop-blur-md border-t border-[#1E3A6B]"
      >
        <div className="h-16 grid grid-cols-4 items-center">
        {(
          [
            { id: 'coach', label: 'Coach', Icon: Camera },
            { id: 'feedback', label: 'Feedback', Icon: MessageSquareText },
            { id: 'log', label: 'Progress', Icon: Clock },
            { id: 'map', label: 'Map', Icon: MapPin },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`h-full flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                active ? 'text-[#39FF88]' : 'text-[#8BA3C7]'
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
              <span className="text-[11px] font-medium leading-none">{label}</span>
            </button>
          );
        })}
        </div>
      </nav>
    </div>
  );
}
