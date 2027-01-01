import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  GitCompare,
  Loader2,
  Send,
  Square,
  TrendingUp,
  Volume2,
  Wrench,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatRelativeDate } from '../lib/coachStorage';
import { apiUrl, formatCoachFetchError } from '../lib/apiBase';
import { getOfflineAudio, putOfflineAudio } from '../lib/offlineDb';
import type { ExtractedFrame, FollowUpMessage, SessionRecord } from '../types';
import { PoseOverlay } from './PoseOverlay';

interface FeedbackViewProps {
  session: SessionRecord;
  previousSession?: SessionRecord | null;
  liveFrames?: ExtractedFrame[];
  onBackToCoach: () => void;
  onAskFollowUp: (question: string) => Promise<void>;
  askingFollowUp: boolean;
  followUpError: string | null;
}

export function FeedbackView({
  session,
  previousSession = null,
  liveFrames = [],
  onBackToCoach,
  onAskFollowUp,
  askingFollowUp,
  followUpError,
}: FeedbackViewProps) {
  const defaultPeak = Math.max(
    0,
    Math.min(
      Math.max(0, liveFrames.length - 1),
      session.feedback.peakPose?.frameIndex ?? session.peakFrameIndex ?? 0
    )
  );

  const [selectedFrameIdx, setSelectedFrameIdx] = useState(defaultPeak);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showCompareImages, setShowCompareImages] = useState(true);
  const [question, setQuestion] = useState('');

  const [voiceState, setVoiceState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoVoice, setAutoVoice] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('kanzis_auto_voice') !== 'false';
    } catch {
      return true;
    }
  });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cachedAudioUrlRef = useRef<Record<string, string>>({});
  const autoPlayedSessionRef = useRef<string | null>(null);

  useEffect(() => {
    const nextPeak = Math.max(
      0,
      Math.min(
        Math.max(0, liveFrames.length - 1),
        session.feedback.peakPose?.frameIndex ?? session.peakFrameIndex ?? 0
      )
    );
    setSelectedFrameIdx(nextPeak);
    setShowSkeleton(Boolean(session.feedback.peakPose));
    setVoiceError(null);

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setVoiceState('idle');

    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [session.id, session.feedback.peakPose, session.peakFrameIndex, liveFrames.length]);

  const playAudioUrl = async (url: string) => {
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = () => setVoiceState('idle');
    audio.onerror = () => {
      setVoiceState('idle');
      setVoiceError('Could not play audio on this device. Tap again to retry.');
    };
    setVoiceState('playing');
    await audio.play();
  };

  const handleToggleSpeech = async () => {
    setVoiceError(null);

    if (voiceState === 'playing' && audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setVoiceState('idle');
      return;
    }

    if (voiceState === 'loading') return;

    const cached = cachedAudioUrlRef.current[session.id];
    if (cached) {
      try {
        await playAudioUrl(cached);
        return;
      } catch {
        setVoiceState('idle');
      }
    }

    // Check offline device storage before calling the server
    const offlineAudio = await getOfflineAudio(session.id);
    if (offlineAudio) {
      cachedAudioUrlRef.current[session.id] = offlineAudio;
      try {
        await playAudioUrl(offlineAudio);
        return;
      } catch {
        setVoiceState('idle');
      }
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setVoiceError('You are offline. Connect once to generate voice audio for this clip, then it stays saved offline.');
      return;
    }

    const topFix = session.feedback.fixes?.[0];
    const parts = [
      session.feedback.headline,
      session.feedback.spokenFeedback,
      topFix ? `Main fix: ${topFix.issue}. ${topFix.howToFix}` : '',
      session.feedback.nextDrill ? `Here is your next drill: ${session.feedback.nextDrill}` : '',
    ].filter(Boolean);
    const rawText = parts.join(' ');
    const fullText =
      rawText.length <= 900
        ? rawText
        : rawText.slice(0, 900).replace(/\s+\S*$/, '').trim();

    setVoiceState('loading');
    try {
      const res = await fetch(apiUrl('/api/coach-voice'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: fullText,
          tone: session.tone,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };

      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not generate coach voice right now.');
      }

      const mime = data.mimeType || 'audio/wav';
      const dataUrl = `data:${mime};base64,${data.audioBase64}`;
      cachedAudioUrlRef.current[session.id] = dataUrl;
      await putOfflineAudio(session.id, dataUrl);
      await playAudioUrl(dataUrl);
    } catch (err) {
      setVoiceState('idle');
      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : '';
      if (errName === 'NotAllowedError' || /user didn't interact|play\(\) failed/i.test(errMsg)) {
        return;
      }
      setVoiceError(formatCoachFetchError(err, 'Coach voice unavailable right now.'));
    }
  };

  useEffect(() => {
    if (!autoVoice || autoPlayedSessionRef.current === session.id) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    autoPlayedSessionRef.current = session.id;
    const timer = window.setTimeout(() => {
      void handleToggleSpeech().catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
    // Only trigger once per newly opened session when autoVoice is enabled
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, autoVoice]);

  const toggleAutoVoice = () => {
    setAutoVoice((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('kanzis_auto_voice', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleSubmitQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || askingFollowUp) return;
    setQuestion('');
    await onAskFollowUp(trimmed);
  };

  const { feedback } = session;
  const activeFrame = liveFrames[selectedFrameIdx];
  const poseFrameIndex = feedback.peakPose?.frameIndex ?? session.peakFrameIndex ?? -1;
  const hasPoseForActiveFrame = Boolean(
    feedback.peakPose && activeFrame && selectedFrameIdx === poseFrameIndex
  );
  const peakIndexForBadge = session.feedback.peakPose?.frameIndex ?? session.peakFrameIndex ?? -1;

  const scorePct = Math.max(10, Math.min(100, feedback.readinessScore * 10));
  const scoreLabel =
    feedback.readinessScore >= 8
      ? 'Dialed in'
      : feedback.readinessScore >= 6
        ? 'Getting close'
        : feedback.readinessScore >= 4
          ? 'Building reps'
          : 'Early stage';

  const ringCircumference = 2 * Math.PI * 22;
  const ringOffset = ringCircumference * (1 - scorePct / 100);

  const scoreDelta = previousSession
    ? feedback.readinessScore - previousSession.feedback.readinessScore
    : null;

  return (
    <div className="flex flex-col gap-5 pb-8">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBackToCoach}
            className="min-h-[36px] inline-flex items-center gap-1.5 text-sm font-medium text-[#60A5FA] hover:text-[#39FF88] cursor-pointer mb-1 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Film another try
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white truncate">
            {session.trickName}
          </h1>
          <div className="text-xs text-[#9DB2CE] mt-1 flex flex-wrap items-center gap-x-2">
            <span>{session.sport}</span>
            <span aria-hidden="true">·</span>
            <span>{session.durationSec.toFixed(1)}s clip</span>
            <span aria-hidden="true">·</span>
            <span>{session.frameTimestamps.length} frames</span>
            {session.deepCoaching !== false && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#39FF88]">Deep breakdown</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{formatRelativeDate(session.createdAt)}</span>
          </div>
        </div>

        {/* Readiness Ring */}
        <div className="shrink-0 flex items-center gap-2.5 bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl px-3.5 py-2.5">
          <div className="relative w-12 h-12 flex items-center justify-center">
            <svg viewBox="0 0 56 56" className="w-12 h-12 -rotate-90" aria-hidden="true">
              <circle cx="28" cy="28" r="22" fill="none" stroke="#1E3A6B" strokeWidth="5" />
              <circle
                cx="28"
                cy="28"
                r="22"
                fill="none"
                stroke="#39FF88"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            </svg>
            <span className="absolute font-mono text-sm font-bold text-[#39FF88] tabular-nums">
              {feedback.readinessScore}
            </span>
          </div>
          <div className="hidden sm:block">
            <div className="text-xs font-semibold text-white">{scoreLabel}</div>
            <div className="text-[11px] font-mono text-[#9DB2CE] tabular-nums">
              {feedback.readinessScore}/10
              {scoreDelta !== null && (
                <span
                  className={
                    scoreDelta > 0
                      ? ' text-[#39FF88] ml-1'
                      : scoreDelta < 0
                        ? ' text-amber-300 ml-1'
                        : ' text-[#9DB2CE] ml-1'
                  }
                >
                  ({scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta === 0 ? '±0' : scoreDelta})
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Coach Voice + Motion Filmstrip & Pose Overlay + Before/After */}
        <div className="lg:col-span-6 flex flex-col gap-5">
          <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#39FF88] mb-1">Your coach says</div>
                <h2 className="font-display text-xl font-bold text-white leading-snug">
                  {feedback.headline}
                </h2>
              </div>

              <button
                type="button"
                onClick={handleToggleSpeech}
                disabled={voiceState === 'loading'}
                className={`min-h-[44px] shrink-0 inline-flex items-center gap-1.5 px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-80 ${
                  voiceState === 'playing'
                    ? 'bg-[#3B82F6] text-white'
                    : 'bg-[#39FF88] hover:bg-[#22E574] text-[#042312]'
                }`}
              >
                {voiceState === 'loading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Voicing...
                  </>
                ) : voiceState === 'playing' ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop
                  </>
                ) : (
                  <>
                    <Volume2 className="w-4 h-4" />
                    Hear Coach
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="text-[11px] font-medium text-[#9DB2CE]">
                {voiceState === 'playing'
                  ? 'Coach is reading this explanation aloud — follow along below.'
                  : 'Listen to the coach explain while keeping the full written guide below.'}
              </div>
              <button
                type="button"
                onClick={toggleAutoVoice}
                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                  autoVoice
                    ? 'bg-[#39FF88]/15 border-[#39FF88]/50 text-[#39FF88]'
                    : 'bg-[#08152B] border-[#1E3A6B] text-[#9DB2CE] hover:text-white'
                }`}
              >
                Auto-voice: {autoVoice ? 'On' : 'Off'}
              </button>
            </div>

            {voiceError && (
              <p className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3 py-2 font-medium" role="alert">
                {voiceError}
              </p>
            )}

            <p className="text-[15px] text-slate-200 leading-relaxed">
              {feedback.spokenFeedback}
            </p>

            {feedback.safetyNote && (
              <div className="rounded-xl bg-amber-500/12 border border-amber-400/35 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{feedback.safetyNote}</span>
              </div>
            )}
          </section>

          {/* 12-frame Motion Filmstrip + Toggleable Skeleton Overlay */}
          {liveFrames.length > 0 ? (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl overflow-hidden">
              <div className="px-4 py-2.5 bg-[#0A1730] border-b border-[#1E3A6B] flex items-center justify-between gap-3">
                <div className="text-xs font-medium text-[#9DB2CE]">
                  {selectedFrameIdx === peakIndexForBadge ? (
                    <span className="text-[#39FF88] font-semibold">Peak motion frame</span>
                  ) : (
                    <span>Frame {selectedFrameIdx + 1} of {liveFrames.length}</span>
                  )}
                </div>

                {feedback.peakPose && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!hasPoseForActiveFrame) {
                        setSelectedFrameIdx(poseFrameIndex);
                        setShowSkeleton(true);
                      } else {
                        setShowSkeleton((v) => !v);
                      }
                    }}
                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      showSkeleton && hasPoseForActiveFrame
                        ? 'bg-[#39FF88]/15 border-[#39FF88] text-[#39FF88]'
                        : 'bg-[#08152B] border-[#1E3A6B] text-[#CBD5E1] hover:border-[#60A5FA]'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {showSkeleton && hasPoseForActiveFrame ? 'Hide Skeleton' : 'Show Skeleton'}
                  </button>
                )}
              </div>

              <div className="relative bg-[#040B18] flex items-center justify-center min-h-[220px] p-2">
                {activeFrame && (
                  <div className="relative inline-block max-w-full max-h-[360px] leading-none">
                    <img
                      src={activeFrame.dataUrl}
                      alt={`Clip moment at ${activeFrame.timestampSec.toFixed(1)} seconds`}
                      className="block max-w-full max-h-[360px] w-auto h-auto rounded-lg"
                    />
                    {hasPoseForActiveFrame && showSkeleton && feedback.peakPose && (
                      <PoseOverlay pose={feedback.peakPose} />
                    )}
                    <span className="absolute bottom-2.5 left-2.5 px-2 py-1 rounded-md bg-[#071226]/90 border border-[#39FF88]/45 text-[#39FF88] font-mono text-[11px] tabular-nums">
                      {activeFrame.timestampSec.toFixed(1)}s
                      {selectedFrameIdx === peakIndexForBadge ? ' · PEAK' : ''}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-3 flex gap-2 overflow-x-auto bg-[#0A1730] border-t border-[#1E3A6B]">
                {liveFrames.map((fr, idx) => {
                  const isPeak = idx === peakIndexForBadge;
                  const isSelected = selectedFrameIdx === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedFrameIdx(idx)}
                      className={`relative shrink-0 w-[68px] aspect-[4/3] rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[#39FF88] ring-1 ring-[#39FF88]'
                          : isPeak
                            ? 'border-[#3B82F6] opacity-90 hover:opacity-100'
                            : 'border-transparent opacity-65 hover:opacity-100'
                      }`}
                      aria-label={`View frame at ${fr.timestampSec.toFixed(1)} seconds`}
                    >
                      <img src={fr.dataUrl} alt="" className="w-full h-full object-cover" />
                      {isPeak && (
                        <span className="absolute top-0.5 right-0.5 px-1 rounded bg-[#39FF88] text-[#042312] font-mono text-[8px] font-bold leading-tight">
                          PK
                        </span>
                      )}
                      <span className="absolute bottom-0 inset-x-0 bg-[#071226]/85 text-white font-mono text-[9px] text-center py-0.5 tabular-nums">
                        {fr.timestampSec.toFixed(1)}s
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : session.thumbnailUrl ? (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl overflow-hidden">
              <div className="relative flex items-center justify-center bg-[#040B18] p-2">
                <div className="relative inline-block max-w-full leading-none">
                  <img
                    src={session.thumbnailUrl}
                    alt={`Saved snapshot of ${session.trickName}`}
                    className="block max-w-full max-h-[360px] w-auto h-auto rounded-lg"
                  />
                  {feedback.peakPose && showSkeleton && (
                    <PoseOverlay pose={feedback.peakPose} />
                  )}
                </div>
              </div>
            </section>
          ) : null}

          {/* Before & After Comparison */}
          {previousSession && (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-display text-base font-semibold text-white flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-[#39FF88]" />
                  Before &amp; After
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCompareImages((v) => !v)}
                  className="text-xs font-semibold text-[#60A5FA] hover:text-[#39FF88] cursor-pointer transition-colors"
                >
                  {showCompareImages ? 'Hide photos' : 'Show photos'}
                </button>
              </div>

              {showCompareImages && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <div className="relative aspect-[4/3] rounded-xl overflow-hidden border border-[#1E3A6B] bg-[#040B18]">
                      {previousSession.thumbnailUrl ? (
                        <img
                          src={previousSession.thumbnailUrl}
                          alt="Previous attempt"
                          className="w-full h-full object-cover opacity-90"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs text-[#6E86A8]">
                          No thumbnail
                        </div>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-[#071226]/90 text-[10px] font-mono text-[#CBD5E1] tabular-nums">
                        Last · {previousSession.feedback.readinessScore}/10
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="relative aspect-[4/3] rounded-xl overflow-hidden border border-[#39FF88]/60 bg-[#040B18]">
                      {session.thumbnailUrl ? (
                        <img
                          src={session.thumbnailUrl}
                          alt="New attempt"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs text-[#6E86A8]">
                          No thumbnail
                        </div>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-[#071226]/90 text-[10px] font-mono text-[#39FF88] tabular-nums">
                        New · {feedback.readinessScore}/10
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {feedback.comparisonNote && (
                <p className="text-sm text-slate-200 leading-relaxed">
                  {feedback.comparisonNote}
                </p>
              )}
            </section>
          )}
        </div>

        {/* Right: Wins, Fixes, Angles, Drill, Progression & Follow-up */}
        <div className="lg:col-span-6 flex flex-col gap-5">
          {feedback.whatWentWell.length > 0 && (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5">
              <h3 className="font-display text-base font-semibold text-white mb-3 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#39FF88]" />
                What you already have right
              </h3>
              <ul className="flex flex-col gap-2.5 text-sm text-slate-200 leading-relaxed">
                {feedback.whatWentWell.map((item, idx) => (
                  <li key={idx} className="pb-2.5 border-b border-[#1E3A6B]/80 last:pb-0 last:border-b-0">
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {feedback.fixes.length > 0 && (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5">
              <h3 className="font-display text-base font-semibold text-white mb-3 flex items-center gap-2">
                <Wrench className="w-4 h-4 text-[#60A5FA]" />
                What to fix next
              </h3>
              <div className="flex flex-col gap-4">
                {feedback.fixes.map((fix, idx) => (
                  <div
                    key={idx}
                    className="pb-4 border-b border-[#1E3A6B]/80 last:pb-0 last:border-b-0"
                  >
                    <div className="text-xs font-mono font-semibold text-[#60A5FA] tabular-nums mb-1">
                      {fix.timestamp}
                    </div>
                    <p className="text-sm font-semibold text-white leading-snug">
                      {fix.issue}
                    </p>
                    <p className="text-sm text-[#B6C7DF] leading-relaxed mt-1">
                      {fix.howToFix}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Body-Angle Cues */}
          {feedback.angleCallouts && feedback.angleCallouts.length > 0 && (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5">
              <h3 className="font-display text-base font-semibold text-white mb-3 flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#39FF88]" />
                Body angle cues
              </h3>
              <div className="flex flex-col gap-3">
                {feedback.angleCallouts.map((cue, idx) => (
                  <div
                    key={idx}
                    className="pb-3 border-b border-[#1E3A6B]/80 last:pb-0 last:border-b-0 flex flex-col gap-0.5"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-semibold text-white">{cue.label}</span>
                      <span className="font-mono text-xs font-semibold text-[#39FF88] tabular-nums shrink-0">
                        {cue.value}
                      </span>
                    </div>
                    <p className="text-xs text-[#B6C7DF] leading-relaxed">{cue.note}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {feedback.nextDrill && (
            <section className="bg-gradient-to-br from-[#0F2A56] to-[#0A1E3D] border border-[#39FF88]/45 rounded-2xl p-5">
              <div className="text-xs font-mono font-semibold text-[#39FF88] mb-1.5">
                Next 2-minute drill
              </div>
              <p className="text-sm leading-relaxed text-slate-100">
                {feedback.nextDrill}
              </p>
            </section>
          )}

          {/* Sport-Specific Progression Plan */}
          {feedback.progressionPlan && feedback.progressionPlan.length > 0 && (
            <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5">
              <h3 className="font-display text-base font-semibold text-white mb-3 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#60A5FA]" />
                Step-by-step progression
              </h3>
              <ol className="flex flex-col gap-2.5 text-sm text-slate-200 leading-relaxed">
                {feedback.progressionPlan.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="font-mono text-xs font-bold text-[#39FF88] tabular-nums mt-0.5 shrink-0">
                      0{idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-3">
            <h3 className="font-display text-base font-semibold text-white">
              Ask your coach a follow-up
            </h3>

            {session.followUps.length > 0 && (
              <div className="flex flex-col gap-2.5 max-h-64 overflow-y-auto pr-1">
                {session.followUps.map((msg: FollowUpMessage) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      msg.role === 'student'
                        ? 'bg-[#3B82F6] text-white self-end max-w-[88%]'
                        : 'bg-[#12264A] text-slate-100 border border-[#39FF88]/30 self-start max-w-[92%]'
                    }`}
                  >
                    {msg.text}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleSubmitQuestion} className="flex items-center gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. Why does my foot slide off early?"
                maxLength={320}
                className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
              />
              <button
                type="submit"
                disabled={!question.trim() || askingFollowUp}
                className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] disabled:bg-[#1A315B] disabled:text-[#6E86A8] text-[#042312] flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
                aria-label="Send question to coach"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>

            {followUpError && (
              <p className="text-xs text-rose-300 font-medium" role="alert">
                {followUpError}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
