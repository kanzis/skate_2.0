import {
  CheckCircle2,
  Cloud,
  Loader2,
  LogOut,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  isValidUsername,
  USERNAME_MAX,
  USERNAME_MIN,
} from '../lib/firebase';
import type { Sport, UserProfile } from '../types';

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

interface ProfileViewProps {
  authReady: boolean;
  authUser: User | null;
  profile: UserProfile | null;
  sessionCount: number;
  isSyncing: boolean;
  syncMessage: string | null;
  authError: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSaveProfile: (data: {
    username: string;
    displayName: string;
    preferredSport: Sport;
  }) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onBackToCoach: () => void;
}

export function ProfileView({
  authReady,
  authUser,
  profile,
  sessionCount,
  isSyncing,
  syncMessage,
  authError,
  onSignIn,
  onSignOut,
  onSaveProfile,
  onSyncNow,
  onBackToCoach,
}: ProfileViewProps) {
  const [username, setUsername] = useState(profile?.username ?? '');
  const [displayName, setDisplayName] = useState(
    profile?.displayName ?? authUser?.displayName ?? ''
  );
  const [preferredSport, setPreferredSport] = useState<Sport>(
    profile?.preferredSport ?? 'Skateboard'
  );
  const [saving, setSaving] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    if (profile) {
      setUsername(profile.username);
      setDisplayName(profile.displayName);
      setPreferredSport(profile.preferredSport);
    } else if (authUser) {
      const suggested = (authUser.displayName || authUser.email?.split('@')[0] || '')
        .toLowerCase()
        .replace(/[^a-z0-9_.-]/g, '')
        .slice(0, USERNAME_MAX);
      setUsername((prev) => prev || suggested);
      setDisplayName((prev) => prev || authUser.displayName || '');
    }
  }, [profile, authUser]);

  const handleGoogleClick = async () => {
    setFormError(null);
    setSigningIn(true);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSavedOk(false);

    const trimmed = username.trim();
    if (!isValidUsername(trimmed)) {
      setFormError(
        `Pick a username between ${USERNAME_MIN} and ${USERNAME_MAX} characters using letters, numbers, _, ., or -.`
      );
      return;
    }

    setSaving(true);
    try {
      await onSaveProfile({
        username: trimmed,
        displayName: displayName.trim(),
        preferredSport,
      });
      setSavedOk(true);
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      if (raw.startsWith('{') && raw.includes('operationType')) {
        setFormError('Could not save your profile right now. Check your connection and try again.');
      } else {
        setFormError(raw || 'Could not save your profile right now.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-lg mx-auto my-10 bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-8 flex flex-col items-center gap-3 text-center">
        <Loader2 className="w-6 h-6 text-[#39FF88] animate-spin" />
        <p className="text-sm text-[#9DB2CE]">Checking your account...</p>
      </div>
    );
  }

  // Signed-out screen
  if (!authUser) {
    return (
      <div className="max-w-lg mx-auto flex flex-col gap-5 pb-10 pt-2">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Your Kanzis Account
          </h1>
          <p className="text-sm text-[#9DB2CE] mt-1">
            Sign in with Google to choose your username and keep your trick progress backed up if you switch phones.
          </p>
        </div>

        <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-6 flex flex-col gap-5">
          <div className="flex items-start gap-3">
            <Cloud className="w-5 h-5 text-[#39FF88] shrink-0 mt-0.5" />
            <div className="text-sm text-slate-200 leading-relaxed">
              Your coaching notes, readiness scores, improvement charts, and chosen username follow your Google account across every device.
            </div>
          </div>

          <button
            type="button"
            onClick={handleGoogleClick}
            disabled={signingIn}
            className="w-full min-h-[50px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] disabled:opacity-70 text-[#042312] text-sm font-bold inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
          >
            {signingIn ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Opening Google sign-in...
              </>
            ) : (
              <>
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#042312"
                    d="M21.35 11.1H12v2.9h5.35c-.25 1.5-1.75 4.4-5.35 4.4-3.22 0-5.85-2.67-5.85-5.95S8.78 6.5 12 6.5c1.83 0 3.06.78 3.76 1.45l2.57-2.47C16.68 3.93 14.55 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.19 0 8.63-3.65 8.63-8.79 0-.59-.07-1.03-.28-1.11z"
                  />
                </svg>
                Continue with Google
              </>
            )}
          </button>

          {authError && (
            <p
              className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3.5 py-2.5 font-medium"
              role="alert"
            >
              {authError}
            </p>
          )}

          <p className="text-xs text-[#9DB2CE] leading-relaxed border-t border-[#1E3A6B]/80 pt-3">
            Prefer staying local? You can keep practicing without signing in — your clips stay saved offline on this device. Full video frames and voice audio always remain local on your phone for speed and privacy.
          </p>
        </section>
      </div>
    );
  }

  const isFirstSetup = !profile;
  const initials = (profile?.username || authUser.displayName || authUser.email || 'K')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="max-w-lg mx-auto flex flex-col gap-5 pb-10 pt-2">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            {isFirstSetup ? 'Pick your username' : `@${profile.username}`}
          </h1>
          <p className="text-sm text-[#9DB2CE] mt-1">
            {isFirstSetup
              ? 'One quick step — choose the name you want on your Kanzis profile to turn on cross-device backup.'
              : 'Your coaching notes and progress charts stay synced with your Google account.'}
          </p>
        </div>
        <div className="w-12 h-12 rounded-2xl bg-[#0D1D3A] border border-[#39FF88]/50 flex items-center justify-center font-mono text-sm font-bold text-[#39FF88] shrink-0">
          {initials}
        </div>
      </div>

      {/* Username & Preferences Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-4"
      >
        <div>
          <label
            htmlFor="kanzis-username-input"
            className="block text-xs font-semibold text-[#9DB2CE] mb-1.5"
          >
            Desired username
          </label>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-[#39FF88]">
              @
            </span>
            <input
              id="kanzis-username-input"
              type="text"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                setSavedOk(false);
                setFormError(null);
              }}
              placeholder="skater_jay"
              minLength={USERNAME_MIN}
              maxLength={USERNAME_MAX}
              autoComplete="username"
              className="w-full min-h-[48px] pl-8 pr-3.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm font-mono text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
            />
          </div>
          <p className="text-[11px] text-[#7E96B8] mt-1">
            {USERNAME_MIN}–{USERNAME_MAX} characters · letters, numbers, underscores, dots, or hyphens.
          </p>
        </div>

        <div>
          <label
            htmlFor="kanzis-display-input"
            className="block text-xs font-semibold text-[#9DB2CE] mb-1.5"
          >
            Display name <span className="font-normal text-[#6E86A8]">(optional)</span>
          </label>
          <input
            id="kanzis-display-input"
            type="text"
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setSavedOk(false);
            }}
            placeholder="Your name"
            maxLength={60}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
          />
        </div>

        <div>
          <span className="block text-xs font-semibold text-[#9DB2CE] mb-2">
            Main sport
          </span>
          <div className="flex flex-wrap gap-1.5">
            {SPORTS.map((item) => {
              const active = preferredSport === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setPreferredSport(item);
                    setSavedOk(false);
                  }}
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

        {formError && (
          <p
            className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3.5 py-2.5 font-medium"
            role="alert"
          >
            {formError}
          </p>
        )}

        {savedOk && !formError && (
          <p className="text-xs text-[#39FF88] font-medium flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {isFirstSetup
              ? 'Username saved — your progress now syncs across devices.'
              : 'Profile updated.'}
          </p>
        )}

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] disabled:opacity-70 text-[#042312] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <UserCheck className="w-4 h-4" />
                {isFirstSetup ? 'Save Username & Continue' : 'Save Changes'}
              </>
            )}
          </button>

          {profile && (
            <button
              type="button"
              onClick={onBackToCoach}
              className="min-h-[48px] px-4 rounded-xl bg-[#08152B] hover:bg-[#132952] border border-[#244680] text-sm font-semibold text-white cursor-pointer"
            >
              Back to Coach
            </button>
          )}
        </div>
      </form>

      {/* Account & Sync Controls */}
      <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {authUser.email}
            </div>
            <div className="text-xs text-[#9DB2CE] font-mono tabular-nums mt-0.5">
              {sessionCount} clip{sessionCount === 1 ? '' : 's'} tracked · Google linked
            </div>
          </div>
          <Cloud className="w-4 h-4 text-[#39FF88] shrink-0" />
        </div>

        {syncMessage && (
          <p className="text-xs text-[#39FF88] font-medium">{syncMessage}</p>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          {profile && (
            <button
              type="button"
              onClick={() => void onSyncNow()}
              disabled={isSyncing}
              className="min-h-[42px] px-3.5 rounded-xl bg-[#08152B] hover:bg-[#132952] border border-[#244680] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#39FF88] ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Sync now'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="min-h-[42px] px-3.5 rounded-xl bg-[#08152B] hover:bg-rose-500/15 border border-[#244680] hover:border-rose-400/40 text-xs font-semibold text-[#CBD5E1] hover:text-rose-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </section>
    </div>
  );
}
