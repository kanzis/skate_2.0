import type { ExtractedFrame, TrimRange } from '../types';

export interface ExtractionResult {
  frames: ExtractedFrame[];
  durationSec: number;
  peakIndex: number;
}

/**
 * Computes average absolute luminance difference between two tiny grayscale buffers.
 * Used to bias frame selection toward the takeoff, peak, and landing action.
 */
function computeMotionDiff(prev: Uint8ClampedArray, curr: Uint8ClampedArray): number {
  let diff = 0;
  const len = Math.min(prev.length, curr.length);
  for (let i = 0; i < len; i += 4) {
    const l1 = prev[i] * 0.299 + prev[i + 1] * 0.587 + prev[i + 2] * 0.114;
    const l2 = curr[i] * 0.299 + curr[i + 1] * 0.587 + curr[i + 2] * 0.114;
    diff += Math.abs(l1 - l2);
  }
  return len > 0 ? diff / (len / 4) : 0;
}

async function seekVideo(video: HTMLVideoElement, targetTime: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 2500);
    const onSeeked = () => {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    video.addEventListener('seeked', onSeeked);
    try {
      video.currentTime = targetTime;
    } catch {
      window.clearTimeout(timer);
      resolve();
    }
  });
}

/**
 * Extracts up to 12 motion-weighted JPEG keyframes from any video Blob/File using an offscreen
 * HTMLVideoElement + Canvas. Scans extra candidates to cluster frames around peak movement
 * while always preserving the setup (first) and landing (last) moments.
 */
export async function extractVideoFrames(
  file: Blob,
  frameCount = 12,
  maxWidth = 512,
  trimRange?: TrimRange | null
): Promise<ExtractionResult> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  const cleanup = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('This video took too long to load. Try a shorter clip under 15 seconds.'));
      }, 10000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Could not read that video format. Try recording directly or uploading an MP4/WebM clip.'));
      };
    });

    // Some MediaRecorder webm blobs report Infinity duration until sought
    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      await new Promise<void>((resolve) => {
        const handleEnd = () => {
          video.removeEventListener('timeupdate', handleEnd);
          resolve();
        };
        video.addEventListener('timeupdate', handleEnd);
        video.currentTime = 1e6;
        window.setTimeout(resolve, 600);
      });
      duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
    }

    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 480;
    const scale = Math.min(1, maxWidth / srcW);
    const width = Math.max(160, Math.round(srcW * scale));
    const height = Math.max(120, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not prepare frame extractor on this device.');
    }

    // Tiny offscreen canvas for fast frame-diff motion scoring
    const diffCanvas = document.createElement('canvas');
    diffCanvas.width = 64;
    diffCanvas.height = 48;
    const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });

    const rangeStart = trimRange
      ? Math.max(0, Math.min(Math.max(0, duration - 0.3), trimRange.startSec))
      : 0;
    const rangeEnd = trimRange
      ? Math.max(rangeStart + 0.3, Math.min(duration, trimRange.endSec))
      : duration;
    const windowDur = Math.max(0.3, rangeEnd - rangeStart);

    const safeCount = Math.max(2, Math.min(12, frameCount));
    const candidateCount = Math.min(18, Math.max(safeCount, safeCount + 6));
    const startPad = Math.min(0.08, windowDur * 0.04);
    const endPad = Math.min(0.08, windowDur * 0.04);
    const usable = Math.max(0.15, windowDur - startPad - endPad);

    const candidates: Array<{
      timestampSec: number;
      dataUrl: string;
      base64: string;
      motionScore: number;
    }> = [];

    let prevPixels: Uint8ClampedArray | null = null;

    for (let i = 0; i < candidateCount; i++) {
      const ratio = candidateCount === 1 ? 0.5 : i / (candidateCount - 1);
      const absoluteTime = Math.min(rangeEnd - 0.04, Math.max(rangeStart, rangeStart + startPad + usable * ratio));
      const relativeTime = Math.max(0, absoluteTime - rangeStart);

      await seekVideo(video, absoluteTime);
      ctx.drawImage(video, 0, 0, width, height);

      let motionScore = 0;
      if (diffCtx) {
        diffCtx.drawImage(video, 0, 0, diffCanvas.width, diffCanvas.height);
        const currPixels = diffCtx.getImageData(0, 0, diffCanvas.width, diffCanvas.height).data;
        if (prevPixels) {
          motionScore = computeMotionDiff(prevPixels, currPixels);
        }
        prevPixels = new Uint8ClampedArray(currPixels);
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      if (base64.length > 20) {
        candidates.push({
          timestampSec: Number(relativeTime.toFixed(1)),
          dataUrl,
          base64,
          motionScore: Number(motionScore.toFixed(2)),
        });
      }
    }

    if (candidates.length < 2) {
      throw new Error('Could not capture enough frames from this video. Try a slightly longer clip (2–15 seconds).');
    }

    // Select first (setup), last (landing), plus the highest-motion interior candidates
    let selectedIndices: number[];
    if (candidates.length <= safeCount) {
      selectedIndices = candidates.map((_, i) => i);
    } else {
      const keep = new Set<number>([0, candidates.length - 1]);
      const middleRanked = candidates
        .slice(1, -1)
        .map((c, idx) => ({ idx: idx + 1, score: c.motionScore }))
        .sort((a, b) => b.score - a.score);

      for (const item of middleRanked) {
        if (keep.size >= safeCount) break;
        keep.add(item.idx);
      }
      selectedIndices = Array.from(keep).sort((a, b) => a - b);
    }

    const frames: ExtractedFrame[] = selectedIndices.map((idx) => candidates[idx]);

    // Determine peak frame index (highest motion among interior frames, fallback to midpoint)
    let peakIndex = Math.floor(frames.length / 2);
    let maxMotion = -1;
    for (let i = 1; i < frames.length - 1; i++) {
      const score = frames[i].motionScore ?? 0;
      if (score > maxMotion) {
        maxMotion = score;
        peakIndex = i;
      }
    }

    return {
      frames,
      durationSec: Number(windowDur.toFixed(1)),
      peakIndex,
    };
  } finally {
    cleanup();
  }
}
