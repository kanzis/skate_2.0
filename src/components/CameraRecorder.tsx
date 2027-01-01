import {
  Camera,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Square,
  Timer,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrimRange } from '../types';

interface CameraRecorderProps {
  clipUrl: string | null;
  trimRange: TrimRange | null;
  onTrimChange: (range: TrimRange | null) => void;
  onClipReady: (blob: Blob, previewUrl: string) => void;
  onClearClip: () => void;
  disabled?: boolean;
}

const PREVIEW_PHOTO = '/src/assets/images/coach_practice_preview_1798757807284.jpg';
const MAX_RECORD_SECONDS = 15;

export function CameraRecorder({
  clipUrl,
  trimRange,
  onTrimChange,
  onClipReady,
  onClearClip,
  disabled = false,
}: CameraRecorderProps) {
  const [mode, setMode] = useState<'idle' | 'camera' | 'countdown' | 'recording'>('idle');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [useCountdown, setUseCountdown] = useState(true);
  const [countdownVal, setCountdownVal] = useState(3);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [clipDuration, setClipDuration] = useState(0);
  const [showTrimmer, setShowTrimmer] = useState(false);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setClipDuration(0);
    setShowTrimmer(false);
  }, [clipUrl]);

  const stopStream = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user') => {
      setCameraError(null);
      stopStream();
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera is unavailable here — tap Upload Clip to pick a video from your phone.');
        setMode('idle');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        streamRef.current = stream;
        setMode('camera');
        window.requestAnimationFrame(() => {
          if (liveVideoRef.current) {
            liveVideoRef.current.srcObject = stream;
            liveVideoRef.current.play().catch(() => {});
          }
        });
      } catch {
        setCameraError('Camera access was blocked. Allow camera permission or tap Upload Clip instead.');
        setMode('idle');
      }
    },
    [stopStream]
  );

  const stopRecording = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  }, []);

  const beginRecordingNow = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;

    chunksRef.current = [];
    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ];
    let selectedMime = '';
    if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
      selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    }

    try {
      const recorder = selectedMime
        ? new MediaRecorder(stream, { mimeType: selectedMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const blobType = recorder.mimeType || selectedMime || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: blobType });
        stopStream();
        setMode('idle');
        setElapsedSec(0);
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          onClipReady(blob, url);
        } else {
          setCameraError('The clip came out empty. Give it another quick take.');
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setElapsedSec(0);
      setMode('recording');

      let sec = 0;
      timerRef.current = window.setInterval(() => {
        sec += 1;
        setElapsedSec(sec);
        if (sec >= MAX_RECORD_SECONDS) {
          stopRecording();
        }
      }, 1000);
    } catch {
      setCameraError('Recording is not supported in this browser. Tap Upload Clip to choose a video.');
      stopStream();
      setMode('idle');
    }
  }, [onClipReady, stopRecording, stopStream]);

  const handleRecordPress = () => {
    if (mode === 'recording') {
      stopRecording();
      return;
    }
    if (mode !== 'camera') return;
    if (!useCountdown) {
      beginRecordingNow();
      return;
    }
    setCountdownVal(3);
    setMode('countdown');
    let left = 3;
    timerRef.current = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        beginRecordingNow();
      } else {
        setCountdownVal(left);
      }
    }, 1000);
  };

  const handleFlipCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    startCamera(next);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setCameraError('Please select a video file (.mp4, .mov, or .webm).');
      return;
    }
    if (file.size > 120 * 1024 * 1024) {
      setCameraError('Pick a shorter clip under 120 MB so your coach can review it fast.');
      return;
    }
    setCameraError(null);
    stopStream();
    setMode('idle');
    const url = URL.createObjectURL(file);
    onClipReady(file, url);
  };

  const triggerUpload = () => {
    fileInputRef.current?.click();
  };

  if (clipUrl) {
    const activeStart = trimRange ? Math.max(0, Math.min(trimRange.startSec, Math.max(0, clipDuration - 0.6))) : 0;
    const activeEnd = trimRange && clipDuration > 0
      ? Math.max(activeStart + 0.6, Math.min(clipDuration, trimRange.endSec))
      : clipDuration;
    const trimmedLen = clipDuration > 0 ? Math.max(0, activeEnd - activeStart) : 0;
    const isTrimmed = Boolean(clipDuration > 0 && (activeStart > 0.1 || activeEnd < clipDuration - 0.1));
    const isLongClip = clipDuration > 15 && !isTrimmed;

    const handleLoadedMetadata = () => {
      const v = previewVideoRef.current;
      if (!v) return;
      const d = v.duration;
      if (Number.isFinite(d) && d > 0) {
        setClipDuration(d);
        if (d > 15) setShowTrimmer(true);
      }
    };

    const handleTimeUpdate = () => {
      const v = previewVideoRef.current;
      if (!v || !isTrimmed) return;
      if (v.currentTime >= activeEnd) {
        v.pause();
        v.currentTime = activeStart;
      }
    };

    const handleStartSlider = (val: number) => {
      if (clipDuration <= 0) return;
      const clampedStart = Math.max(0, Math.min(val, Math.max(0, activeEnd - 0.6)));
      onTrimChange({ startSec: Number(clampedStart.toFixed(1)), endSec: Number(activeEnd.toFixed(1)) });
      if (previewVideoRef.current) {
        previewVideoRef.current.pause();
        previewVideoRef.current.currentTime = clampedStart;
      }
    };

    const handleEndSlider = (val: number) => {
      if (clipDuration <= 0) return;
      const clampedEnd = Math.min(clipDuration, Math.max(val, Math.min(clipDuration, activeStart + 0.6)));
      onTrimChange({ startSec: Number(activeStart.toFixed(1)), endSec: Number(clampedEnd.toFixed(1)) });
      if (previewVideoRef.current) {
        previewVideoRef.current.pause();
        previewVideoRef.current.currentTime = clampedEnd;
      }
    };

    const handlePreviewTrim = () => {
      const v = previewVideoRef.current;
      if (!v) return;
      v.currentTime = activeStart;
      void v.play().catch(() => {});
    };

    return (
      <div className="rounded-2xl overflow-hidden border border-[#1E3A6B] bg-[#0D1D3A] flex flex-col">
        <div className="relative aspect-[4/3] sm:aspect-[16/10] w-full bg-[#040B18] flex items-center justify-center">
          <video
            ref={previewVideoRef}
            src={clipUrl}
            controls
            playsInline
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            className="w-full h-full object-contain"
          />
        </div>

        {/* Inline Video Trimmer */}
        {clipDuration > 1.2 && (showTrimmer || isTrimmed || isLongClip) && (
          <div className="px-4 py-3.5 bg-[#0A1730] border-t border-[#1E3A6B] flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Scissors className="w-3.5 h-3.5 text-[#39FF88]" />
                <span>Trim trick part</span>
              </div>
              <span className={`font-mono text-[11px] font-semibold tabular-nums ${trimmedLen > 15 ? 'text-amber-300' : 'text-[#39FF88]'}`}>
                {trimmedLen.toFixed(1)}s selected
              </span>
            </div>

            {isLongClip && (
              <p className="text-[11px] text-amber-200 leading-snug">
                This clip is {clipDuration.toFixed(0)}s long — drag the sliders to isolate just your trick for sharper coaching.
              </p>
            )}

            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px] text-[#9DB2CE] font-mono tabular-nums">
                  <span>Start</span>
                  <span className="text-white">{activeStart.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={clipDuration}
                  step={0.1}
                  value={activeStart}
                  onChange={(e) => handleStartSlider(Number(e.target.value))}
                  disabled={disabled}
                  className="w-full accent-[#39FF88] cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px] text-[#9DB2CE] font-mono tabular-nums">
                  <span>End</span>
                  <span className="text-white">{activeEnd.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={clipDuration}
                  step={0.1}
                  value={activeEnd}
                  onChange={(e) => handleEndSlider(Number(e.target.value))}
                  disabled={disabled}
                  className="w-full accent-[#3B82F6] cursor-pointer"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePreviewTrim}
                disabled={disabled}
                className="min-h-[36px] px-3 rounded-lg bg-[#12264A] hover:bg-[#193360] border border-[#244680] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 text-[#39FF88] fill-current" />
                Preview trim
              </button>
              {isTrimmed && (
                <button
                  type="button"
                  onClick={() => onTrimChange(null)}
                  disabled={disabled}
                  className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-[#9DB2CE] hover:text-white cursor-pointer disabled:opacity-50"
                >
                  Reset trim
                </button>
              )}
            </div>
          </div>
        )}

        <div className="px-4 py-3 bg-[#0D1D3A] border-t border-[#1E3A6B] flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#39FF88]">
            {isTrimmed ? `Trimmed ${trimmedLen.toFixed(1)}s ready` : 'Clip ready for review'}
          </span>
          <div className="flex items-center gap-2">
            {clipDuration > 1.2 && !showTrimmer && !isTrimmed && !isLongClip && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setShowTrimmer(true)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#244680] bg-[#12264A] hover:bg-[#193360] text-xs font-medium text-[#39FF88] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Scissors className="w-3.5 h-3.5" />
                Trim
              </button>
            )}
            <button
              type="button"
              disabled={disabled}
              onClick={triggerUpload}
              className="min-h-[40px] px-3 rounded-xl border border-[#244680] bg-[#12264A] hover:bg-[#193360] text-xs font-medium text-slate-100 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Swap video
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onTrimChange(null);
                onClearClip();
                setCameraError(null);
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#244680] bg-[#12264A] hover:bg-[#193360] text-xs font-medium text-slate-100 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retake
            </button>
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    );
  }

  if (mode !== 'idle') {
    return (
      <div className="rounded-2xl overflow-hidden border border-[#2B5294] bg-[#0D1D3A] flex flex-col">
        <div className="relative aspect-[3/4] sm:aspect-[16/10] w-full bg-[#040B18] overflow-hidden">
          <video
            ref={liveVideoRef}
            muted
            playsInline
            autoPlay
            className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
          />

          {mode === 'recording' && (
            <div className="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-red-600 text-white font-mono text-xs font-semibold tabular-nums flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-white" />
              {elapsedSec}s / {MAX_RECORD_SECONDS}s
            </div>
          )}

          {mode === 'countdown' && (
            <div className="absolute inset-0 bg-[#071226]/55 flex flex-col items-center justify-center text-white">
              <span className="font-display text-7xl font-bold tabular-nums text-[#39FF88]">
                {countdownVal}
              </span>
              <span className="text-sm mt-2 text-slate-200">Step into frame</span>
            </div>
          )}

          {mode === 'camera' && (
            <div className="absolute top-3 right-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setUseCountdown((c) => !c)}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-semibold backdrop-blur-md transition-colors cursor-pointer ${
                  useCountdown
                    ? 'bg-[#39FF88] text-[#042312]'
                    : 'bg-[#071226]/75 text-white border border-white/20'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                {useCountdown ? '3s timer' : 'Instant'}
              </button>
              <button
                type="button"
                onClick={handleFlipCamera}
                aria-label="Flip camera"
                className="w-10 h-10 rounded-full bg-[#071226]/75 text-white border border-white/20 flex items-center justify-center backdrop-blur-md cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="px-4 py-4 bg-[#0D1D3A] border-t border-[#1E3A6B] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              stopStream();
              setMode('idle');
            }}
            className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-300 hover:bg-[#162C55] cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={mode === 'countdown'}
            onClick={handleRecordPress}
            className={`min-h-[48px] px-6 rounded-full inline-flex items-center gap-2 text-sm font-bold transition-all cursor-pointer active:scale-[0.98] disabled:opacity-60 ${
              mode === 'recording'
                ? 'bg-[#39FF88] hover:bg-[#22E574] text-[#042312]'
                : 'bg-red-600 hover:bg-red-700 text-white'
            }`}
          >
            {mode === 'recording' ? (
              <>
                <Square className="w-4 h-4 fill-current" />
                Stop Clip
              </>
            ) : (
              <>
                <span className="w-3 h-3 rounded-full bg-white" />
                {mode === 'countdown' ? 'Get ready...' : 'Start Recording'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={triggerUpload}
            className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-slate-300 hover:bg-[#162C55] cursor-pointer whitespace-nowrap"
          >
            Upload
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    );
  }

  return (
    <div className="rounded-2xl overflow-hidden border border-[#1E3A6B] bg-[#0D1D3A] flex flex-col">
      <div className="relative aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden bg-[#040B18]">
        <img
          src={PREVIEW_PHOTO}
          alt="Athlete mid-air performing a clean skateboard ollie"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#071226]/95 via-[#071226]/45 to-transparent flex flex-col justify-end p-5 text-white">
          <h2 className="font-display text-xl sm:text-2xl font-bold leading-tight">
            Film one quick attempt.
          </h2>
          <p className="text-sm text-slate-200 mt-1 max-w-[44ch]">
            Keep your whole body in frame for 3–15 seconds so your coach can spot timing and weight shifts clearly.
          </p>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() => startCamera(facingMode)}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#39FF88] hover:bg-[#22E574] text-[#042312] text-sm font-bold transition-colors cursor-pointer active:scale-[0.98] disabled:opacity-50 shadow-[0_0_20px_rgba(57,255,136,0.22)]"
          >
            <Camera className="w-4 h-4" />
            Record Clip
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={triggerUpload}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-[#2B5294] bg-[#12264A] hover:bg-[#193360] text-slate-100 text-sm font-semibold transition-colors cursor-pointer active:scale-[0.98] disabled:opacity-50"
          >
            <Upload className="w-4 h-4 text-[#60A5FA]" />
            Upload Clip
          </button>
        </div>

        {cameraError && (
          <p className="text-xs text-rose-300 font-medium leading-snug" role="alert">
            {cameraError}
          </p>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  );
}
