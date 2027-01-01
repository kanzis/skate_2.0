import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_SPORTS = new Set([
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

const ALLOWED_TONES: Record<string, string> = {
  encouraging:
    'Warm, supportive, and steady—like a favorite coach at the park who believes in the student and keeps them motivated without sugarcoating the real mistake.',
  direct:
    'Honest, sharp, and concise—like a veteran trainer who respects their time and calls out the main fix straight away while still sounding human and respectful.',
  'step-by-step':
    'Patient, calm, and methodical—like a great private instructor breaking the movement down one body cue at a time so the student can feel it on the very next try.',
};

const BASE_TEACHER_RULES = `You are a real, experienced human movement coach watching a student's phone clip right beside them.
Voice rules (strict):
- Talk naturally like a real teacher speaking face to face. Use contractions ("you're", "don't", "let's", "that's").
- NEVER sound like software, a chatbot, or a textbook. Never say "As an AI", "I analyzed the provided frames", "Great question!", "Certainly!", or "It's important to note".
- Reference exact moments from the clip timestamps (for example, "Right around 1.2s...").
- If the clip is blurry, cut off, dark, or doesn't clearly show the trick, say so kindly and honestly just like a coach would ("I lost your feet for a second around 1.5s, so film a step back next time"), while still giving your best grounded tip for that trick.
- Keep every sentence practical, clear, and easy to picture in your body (hips, shoulders, knees, eyes, timing, weight shift).
- Do NOT use markdown symbols, emojis, or bullet characters inside text fields.`;

const SPORT_FOCUS_HINTS: Record<string, string> = {
  Skateboard:
    'Focus on pop timing, front-foot flick/drag, shoulder alignment over the bolts, knee tuck height at peak, and landing weight distribution.',
  Soccer:
    'Focus on plant-foot distance, ankle lock, hip opening, upper-body lean over the ball, touch softness, and follow-through.',
  Basketball:
    'Focus on base width, knee load, shooting pocket consistency, elbow tuck under the ball, release height, wrist snap, and landing balance.',
  Calisthenics:
    'Focus on hollow body tension, scapular engagement, shoulder stacking over wrists, transition speed, elbow lockout, and controlled descent.',
  Gymnastics:
    'Focus on tight core line, arm-by-ear shape, blocking/rebound power, hip rotation speed, head neutrality, and stuck landing alignment.',
  'Jump Rope':
    'Focus on relaxed low shoulders, elbows pinned near ribs, wrist-driven rotation, low efficient bounce height, and ball-of-foot contact.',
  Dance:
    'Focus on weight transfer smoothness, chest/head isolation, timing on the beat, grounded knees, clean arm lines, and finish hold.',
  Parkour:
    'Focus on takeoff angle, gaze target, chest height over obstacle, arm drive, quiet midfoot absorption, and momentum control into the exit.',
  Other:
    'Focus on balanced base, hip/shoulder alignment, timing between takeoff and peak, gaze direction, and controlled absorption on landing.',
};

const VOICE_STYLE_BY_TONE: Record<string, { voice: 'Puck' | 'Charon' | 'Kore'; style: string }> = {
  encouraging: {
    voice: 'Puck',
    style:
      'warm, natural, encouraging human coach speaking right beside the student, relaxed conversational pace with friendly energy',
  },
  direct: {
    voice: 'Charon',
    style:
      'grounded, calm, direct veteran trainer giving clear honest feedback, steady natural pace, respectful and crisp',
  },
  'step-by-step': {
    voice: 'Kore',
    style:
      'patient, clear, encouraging private instructor walking through one cue at a time, calm unhurried pace with natural pauses',
  },
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error('Server API key is not configured. Check Settings > Secrets.'),
      { status: 500 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getAudioGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error('Server API key is not configured. Check Settings > Secrets.'),
      { status: 500 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusHint =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;

  if (statusHint === 403 || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Please check your GEMINI_API_KEY in Settings > Secrets and try again.',
    };
  }
  if (statusHint === 429 || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Coaching requests are temporarily rate-limited. Wait a moment and try again.',
    };
  }
  if (raw.includes('Server API key is not configured')) {
    return {
      status: 500,
      message: 'Server API key is not configured. Check Settings > Secrets.',
    };
  }
  console.error('Backend coaching error:', raw.slice(0, 400));
  return {
    status: statusHint >= 400 && statusHint < 600 ? statusHint : 500,
    message: 'Could not reach your coach right now. Please try again in a moment.',
  };
}

function getSafeBody(req: express.Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

function parseJsonResponse(rawText: string): Record<string, unknown> | null {
  try {
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const LANDMARK_KEYS = [
  'head',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftWrist',
  'rightWrist',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
] as const;

type LandmarkKey = (typeof LANDMARK_KEYS)[number];

function sanitizePose(
  rawPose: unknown,
  maxFrameIndex: number,
  fallbackIndex: number
): Record<string, unknown> | null {
  if (!rawPose || typeof rawPose !== 'object') return null;
  const poseObj = rawPose as Record<string, unknown>;
  const rawIdx = typeof poseObj.frameIndex === 'number' ? Math.round(poseObj.frameIndex) : fallbackIndex;
  const safeIdx = Math.max(0, Math.min(maxFrameIndex, Number.isFinite(rawIdx) ? rawIdx : fallbackIndex));

  const out: Record<string, unknown> = { frameIndex: safeIdx };
  let validPointCount = 0;

  for (const key of LANDMARK_KEYS) {
    const pt = poseObj[key as LandmarkKey];
    if (pt && typeof pt === 'object') {
      const p = pt as { x?: unknown; y?: unknown };
      if (
        typeof p.x === 'number' &&
        typeof p.y === 'number' &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        p.x >= 0 &&
        p.x <= 1 &&
        p.y >= 0 &&
        p.y <= 1
      ) {
        out[key] = {
          x: Number(p.x.toFixed(3)),
          y: Number(p.y.toFixed(3)),
        };
        validPointCount++;
      }
    }
  }

  return validPointCount >= 4 ? out : null;
}

const ALLOWED_APK_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

const app = express();
app.disable('x-powered-by');

// Apply CORS before body parsing so preflights and 413/400 errors stay readable in the APK WebView
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && ALLOWED_APK_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '24mb' }));

interface IncomingFrame {
  timestampSec?: unknown;
  base64?: unknown;
}

const LANDMARK_POINT_SCHEMA = {
  type: 'object',
  properties: {
    x: { type: 'number', description: 'Normalized horizontal coordinate from 0.0 (left) to 1.0 (right).' },
    y: { type: 'number', description: 'Normalized vertical coordinate from 0.0 (top) to 1.0 (bottom).' },
  },
  required: ['x', 'y'],
};

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    mapsKeyConfigured: Boolean(process.env.VITE_GOOGLE_MAPS_API_KEY),
  });
});

app.get('/api/maps-config', (_req, res) => {
  const apiKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  res.json({ apiKey });
});

app.post('/api/analyze-clip', async (req, res) => {
  try {
    const body = getSafeBody(req) as {
      trickName?: unknown;
      sport?: unknown;
      tone?: unknown;
      note?: unknown;
      frames?: unknown;
      peakIndex?: unknown;
      deepCoaching?: unknown;
      previousAttempt?: unknown;
    };

    const trickName = typeof body.trickName === 'string' ? body.trickName.trim() : '';
    if (!trickName || trickName.length > 80) {
      res.status(400).json({ error: 'Enter the name of the trick you are practicing (up to 80 characters).' });
      return;
    }

    const sportRaw = typeof body.sport === 'string' ? body.sport.trim() : 'Other';
    const sport = ALLOWED_SPORTS.has(sportRaw) ? sportRaw : 'Other';
    const sportFocus = SPORT_FOCUS_HINTS[sport] ?? SPORT_FOCUS_HINTS.Other;

    const toneRaw = typeof body.tone === 'string' ? body.tone.trim() : 'encouraging';
    const toneStyle = ALLOWED_TONES[toneRaw] ?? ALLOWED_TONES.encouraging;

    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const deepCoaching = body.deepCoaching !== false;

    if (!Array.isArray(body.frames) || body.frames.length < 2 || body.frames.length > 12) {
      res.status(400).json({ error: 'Please provide between 2 and 12 frames from your clip.' });
      return;
    }

    const cleanFrames: Array<{ timestampSec: number; base64: string }> = [];
    for (const rawFrame of body.frames as IncomingFrame[]) {
      if (
        !rawFrame ||
        typeof rawFrame.base64 !== 'string' ||
        rawFrame.base64.length < 20 ||
        rawFrame.base64.length > 3_000_000
      ) {
        res.status(400).json({ error: 'One of the video frames is invalid or too large.' });
        return;
      }
      if (!/^[A-Za-z0-9+/=]+$/.test(rawFrame.base64)) {
        res.status(400).json({ error: 'Invalid frame encoding.' });
        return;
      }
      const ts =
        typeof rawFrame.timestampSec === 'number' && Number.isFinite(rawFrame.timestampSec)
          ? Math.max(0, Math.min(300, rawFrame.timestampSec))
          : cleanFrames.length * 0.5;
      cleanFrames.push({ timestampSec: Number(ts.toFixed(1)), base64: rawFrame.base64 });
    }

    const defaultPeak = Math.floor(cleanFrames.length / 2);
    const peakIndex =
      typeof body.peakIndex === 'number' && Number.isFinite(body.peakIndex)
        ? Math.max(0, Math.min(cleanFrames.length - 1, Math.round(body.peakIndex)))
        : defaultPeak;

    // Optional sanitized previous attempt for before-and-after coaching
    let prevAttempt: {
      trickName: string;
      readinessScore: number;
      headline: string;
      fixesSummary: string;
      thumbnailBase64?: string;
    } | null = null;

    if (body.previousAttempt && typeof body.previousAttempt === 'object') {
      const pa = body.previousAttempt as Record<string, unknown>;
      const prevTrick = typeof pa.trickName === 'string' ? pa.trickName.trim().slice(0, 80) : trickName;
      const prevScore =
        typeof pa.readinessScore === 'number' && Number.isFinite(pa.readinessScore)
          ? Math.max(1, Math.min(10, Math.round(pa.readinessScore)))
          : 5;
      const prevHeadline = typeof pa.headline === 'string' ? pa.headline.trim().slice(0, 180) : '';
      const prevFixes = typeof pa.fixesSummary === 'string' ? pa.fixesSummary.trim().slice(0, 360) : '';
      let thumbB64: string | undefined;
      if (
        typeof pa.thumbnailBase64 === 'string' &&
        pa.thumbnailBase64.length >= 20 &&
        pa.thumbnailBase64.length <= 1_500_000 &&
        /^[A-Za-z0-9+/=]+$/.test(pa.thumbnailBase64)
      ) {
        thumbB64 = pa.thumbnailBase64;
      }
      prevAttempt = {
        trickName: prevTrick,
        readinessScore: prevScore,
        headline: prevHeadline,
        fixesSummary: prevFixes,
        thumbnailBase64: thumbB64,
      };
    }

    const ai = getGeminiClient();

    const frameSummary = cleanFrames
      .map((f, i) => `Frame ${i} (${f.timestampSec.toFixed(1)}s${i === peakIndex ? ', PEAK MOTION' : ''})`)
      .join(', ');

    const studentContext = [
      `Trick they're working on: ${trickName} (${sport}).`,
      `Sport-specific focus: ${sportFocus}`,
      `Frames attached in chronological order (0-based indices): ${frameSummary}.`,
      note ? `What they said feels off: "${note}"` : '',
      prevAttempt
        ? `Previous attempt context for before-and-after comparison: last try of "${prevAttempt.trickName}" scored ${prevAttempt.readinessScore}/10. Previous note: "${prevAttempt.headline}". Previous main fixes: ${prevAttempt.fixesSummary}. Explicitly compare this new clip to that last try in comparisonNote (what improved and what still needs work).`
        : 'No previous attempt is attached; leave comparisonNote as an empty string.',
      `For peakPose, locate the athlete's approximate visible joints on Frame ${peakIndex} (the peak motion frame) using normalized 0.0 to 1.0 coordinates relative to that image. Omit any joint that is clearly cut off or hidden.`,
      'Watch closely from setup through takeoff, peak, and landing, then coach them like a real teacher beside them.',
    ]
      .filter(Boolean)
      .join('\n');

    const inputBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [{ type: 'text', text: studentContext }];

    if (prevAttempt?.thumbnailBase64) {
      inputBlocks.push({
        type: 'text',
        text: `[PREVIOUS ATTEMPT SNAPSHOT - scored ${prevAttempt.readinessScore}/10]`,
      });
      inputBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data: prevAttempt.thumbnailBase64,
      });
    }

    for (let i = 0; i < cleanFrames.length; i++) {
      const f = cleanFrames[i];
      inputBlocks.push({
        type: 'text',
        text: `[NEW CLIP Frame ${i} · ${f.timestampSec.toFixed(1)}s${i === peakIndex ? ' · PEAK' : ''}]`,
      });
      inputBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data: f.base64,
      });
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `${BASE_TEACHER_RULES}\nCoaching tone: ${toneStyle}`,
      input: inputBlocks,
      generation_config: {
        thinking_level: deepCoaching ? 'high' : 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            headline: {
              type: 'string',
              description: 'One natural, punchy coach takeaway line (under 18 words).',
            },
            spokenFeedback: {
              type: 'string',
              description:
                'A single natural paragraph (50-90 words) written as if spoken aloud to the student right after watching their clip.',
            },
            whatWentWell: {
              type: 'array',
              items: { type: 'string' },
              description: '2 short genuine things the student did well in this clip.',
            },
            fixes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  timestamp: {
                    type: 'string',
                    description: 'Moment in the clip like "1.2s" or "Takeoff".',
                  },
                  issue: {
                    type: 'string',
                    description: 'Plain-language description of what went wrong.',
                  },
                  howToFix: {
                    type: 'string',
                    description: 'One concrete physical cue to fix it on the next rep.',
                  },
                },
                required: ['timestamp', 'issue', 'howToFix'],
              },
              description: '2 to 3 specific fixes ordered by highest impact first.',
            },
            nextDrill: {
              type: 'string',
              description: 'One simple 2-minute drill to practice right now before filming again.',
            },
            readinessScore: {
              type: 'integer',
              description: 'Honest coach readiness rating from 1 (just starting) to 10 (landed clean).',
            },
            safetyNote: {
              type: 'string',
              description: 'Optional brief safety reminder for this trick, or empty string if unnecessary.',
            },
            comparisonNote: {
              type: 'string',
              description:
                'If a previous attempt was provided, 1-2 encouraging plain-language sentences noting what changed vs last try; otherwise empty string.',
            },
            progressionPlan: {
              type: 'array',
              items: { type: 'string' },
              description:
                '2 to 3 short sport-specific progression steps moving from this attempt toward mastering the trick.',
            },
            angleCallouts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: {
                    type: 'string',
                    description: 'Body alignment cue like "Front knee bend" or "Torso lean".',
                  },
                  value: {
                    type: 'string',
                    description: 'Short estimate like "~115 deg" or "Slightly back".',
                  },
                  note: {
                    type: 'string',
                    description: 'Brief teacher tip on what target feels stronger.',
                  },
                },
                required: ['label', 'value', 'note'],
              },
              description: '2 to 3 observed body-angle cues from the peak/takeoff frames.',
            },
            peakPose: {
              type: 'object',
              description: `Estimated visible body joint coordinates on Frame ${peakIndex} (0.0 to 1.0 normalized). Omit hidden joints.`,
              properties: {
                frameIndex: { type: 'integer' },
                head: LANDMARK_POINT_SCHEMA,
                leftShoulder: LANDMARK_POINT_SCHEMA,
                rightShoulder: LANDMARK_POINT_SCHEMA,
                leftElbow: LANDMARK_POINT_SCHEMA,
                rightElbow: LANDMARK_POINT_SCHEMA,
                leftWrist: LANDMARK_POINT_SCHEMA,
                rightWrist: LANDMARK_POINT_SCHEMA,
                leftHip: LANDMARK_POINT_SCHEMA,
                rightHip: LANDMARK_POINT_SCHEMA,
                leftKnee: LANDMARK_POINT_SCHEMA,
                rightKnee: LANDMARK_POINT_SCHEMA,
                leftAnkle: LANDMARK_POINT_SCHEMA,
                rightAnkle: LANDMARK_POINT_SCHEMA,
              },
              required: ['frameIndex'],
            },
          },
          required: [
            'headline',
            'spokenFeedback',
            'whatWentWell',
            'fixes',
            'nextDrill',
            'readinessScore',
            'safetyNote',
            'comparisonNote',
            'progressionPlan',
            'angleCallouts',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Coach returned an empty note. Please try sending the clip again.' });
      return;
    }

    const parsedRaw = parseJsonResponse(rawText);
    if (!parsedRaw) {
      res.status(502).json({ error: 'Coach note got cut off. Please send the clip again.' });
      return;
    }

    const parsed = parsedRaw as {
      headline?: string;
      spokenFeedback?: string;
      whatWentWell?: string[];
      fixes?: Array<{ timestamp?: string; issue?: string; howToFix?: string }>;
      nextDrill?: string;
      readinessScore?: number;
      safetyNote?: string;
      comparisonNote?: string;
      progressionPlan?: string[];
      angleCallouts?: Array<{ label?: string; value?: string; note?: string }>;
      peakPose?: unknown;
    };

    const score = Math.max(1, Math.min(10, Math.round(Number(parsed.readinessScore) || 5)));
    const safePose = sanitizePose(parsed.peakPose, cleanFrames.length - 1, peakIndex);

    res.json({
      feedback: {
        headline: String(parsed.headline ?? 'Good rep — here is what to tweak next.'),
        spokenFeedback: String(parsed.spokenFeedback ?? ''),
        whatWentWell: Array.isArray(parsed.whatWentWell)
          ? parsed.whatWentWell.slice(0, 3).map(String)
          : [],
        fixes: Array.isArray(parsed.fixes)
          ? parsed.fixes.slice(0, 3).map((fx) => ({
              timestamp: String(fx.timestamp ?? 'Clip'),
              issue: String(fx.issue ?? ''),
              howToFix: String(fx.howToFix ?? ''),
            }))
          : [],
        nextDrill: String(parsed.nextDrill ?? ''),
        readinessScore: score,
        safetyNote: String(parsed.safetyNote ?? ''),
        comparisonNote: prevAttempt ? String(parsed.comparisonNote ?? '') : '',
        progressionPlan: Array.isArray(parsed.progressionPlan)
          ? parsed.progressionPlan.slice(0, 3).map(String)
          : [],
        angleCallouts: Array.isArray(parsed.angleCallouts)
          ? parsed.angleCallouts.slice(0, 3).map((ac) => ({
              label: String(ac.label ?? 'Posture'),
              value: String(ac.value ?? ''),
              note: String(ac.note ?? ''),
            }))
          : [],
        peakPose: safePose,
      },
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post('/api/coach-voice', async (req, res) => {
  try {
    const body = getSafeBody(req) as {
      text?: unknown;
      tone?: unknown;
    };

    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 900) {
      res.status(400).json({ error: 'Provide between 1 and 900 characters of coach feedback to speak.' });
      return;
    }

    const toneRaw = typeof body.tone === 'string' ? body.tone.trim() : 'encouraging';
    const voiceConfig = VOICE_STYLE_BY_TONE[toneRaw] ?? VOICE_STYLE_BY_TONE.encouraging;

    const audioAi = getAudioGeminiClient();
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [
            {
              type: 'speech_metadata',
              style: voiceConfig.style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'en-US', voice: voiceConfig.voice }],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'Coach voice audio came back empty. Please try again.' });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post('/api/ask-coach', async (req, res) => {
  try {
    const body = getSafeBody(req) as {
      trickName?: unknown;
      sport?: unknown;
      tone?: unknown;
      headline?: unknown;
      spokenFeedback?: unknown;
      question?: unknown;
    };

    const trickName = typeof body.trickName === 'string' ? body.trickName.trim().slice(0, 80) : '';
    const sport = typeof body.sport === 'string' && ALLOWED_SPORTS.has(body.sport) ? body.sport : 'Other';
    const toneRaw = typeof body.tone === 'string' ? body.tone.trim() : 'encouraging';
    const toneStyle = ALLOWED_TONES[toneRaw] ?? ALLOWED_TONES.encouraging;
    const headline = typeof body.headline === 'string' ? body.headline.trim().slice(0, 200) : '';
    const spokenFeedback =
      typeof body.spokenFeedback === 'string' ? body.spokenFeedback.trim().slice(0, 800) : '';
    const question = typeof body.question === 'string' ? body.question.trim() : '';

    if (!question || question.length > 320) {
      res.status(400).json({ error: 'Ask a short question (up to 320 characters).' });
      return;
    }

    const ai = getGeminiClient();

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `${BASE_TEACHER_RULES}\nCoaching tone: ${toneStyle}\nAnswer in 2 to 4 short conversational sentences like a coach replying right away.`,
      input: [
        `Trick: ${trickName} (${sport})`,
        headline ? `My previous note: ${headline}` : '',
        spokenFeedback ? `Context: ${spokenFeedback}` : '',
        `Student asks: "${question}"`,
      ]
        .filter(Boolean)
        .join('\n'),
      store: false,
    });

    const answer = interaction.output_text?.trim();
    if (!answer) {
      res.status(502).json({ error: 'No reply came back. Try asking again.' });
      return;
    }

    res.json({ answer });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post('/api/check-spot', async (req, res) => {
  try {
    const body = getSafeBody(req) as {
      name?: unknown;
      description?: unknown;
      surface?: unknown;
      lat?: unknown;
      lng?: unknown;
      photoBase64?: unknown;
    };

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : 'Marked Spot';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const surface = typeof body.surface === 'string' ? body.surface.trim().slice(0, 80) : '';
    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;

    if (!description && !surface && typeof body.photoBase64 !== 'string') {
      res.status(400).json({
        error: 'Tell the coach a little about the spot (surface, stairs, traffic, cracks) or add a photo.',
      });
      return;
    }

    let photoBase64: string | undefined;
    if (typeof body.photoBase64 === 'string' && body.photoBase64.length >= 20) {
      if (body.photoBase64.length > 2_500_000 || !/^[A-Za-z0-9+/=]+$/.test(body.photoBase64)) {
        res.status(400).json({ error: 'The spot photo is invalid or too large.' });
        return;
      }
      photoBase64 = body.photoBase64;
    }

    const ai = getGeminiClient();

    const promptText = [
      `Spot name: ${name || 'Marked Spot'}`,
      surface ? `Surface / obstacle type: ${surface}` : '',
      description ? `Skater notes: "${description}"` : '',
      lat !== null && lng !== null ? `Approximate coordinates provided by user: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '',
      photoBase64 ? 'A photo of the spot is attached. Inspect the ground smoothness, cracks, stairs, rails, drop height, traffic proximity, and landing space closely.' : 'No photo was attached, so evaluate honestly based on the skater description and remind them to inspect the ground in person.',
      'Assign a strict traffic-light safety rating:',
      '- "green" (Beginner Friendly): Smooth flat ground, open run-out, low curb or small bank, away from cars/pedestrian collisions, low fall risk.',
      '- "yellow" (Intermediate): Moderate obstacles (medium ledge, hip, rough patches, bank, small gap, 2-4 stairs) needing solid board control.',
      '- "red" (Pro & Legend Only): High risk—tall stairs (5+), handrails, steep drops, active road traffic, badly cracked/wet/loose debris, blind corners, heavy pedestrian traffic, or unskateable hazards.',
      'Be honest, realistic, and never pretend you physically inspected hidden hazards.',
    ]
      .filter(Boolean)
      .join('\n');

    const inputBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [{ type: 'text', text: promptText }];

    if (photoBase64) {
      inputBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data: photoBase64,
      });
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `${BASE_TEACHER_RULES}\nYou are evaluating a street/park skate spot for safety and skateability. Err on the side of caution when hazards, traffic, height, or unknown ground conditions are mentioned.`,
      input: inputBlocks,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            skateable: {
              type: 'boolean',
              description: 'True if reasonably skateable for the right skill level, false if unsafe/unskateable.',
            },
            rating: {
              type: 'string',
              enum: ['green', 'yellow', 'red'],
              description: 'Traffic-light risk rating: green for beginners, yellow for intermediate, red for risky pro/legend only.',
            },
            levelLabel: {
              type: 'string',
              description: 'Short label like "Beginner Friendly", "Intermediate", or "Pro & Legend Only".',
            },
            summary: {
              type: 'string',
              description: '2-3 natural sentences explaining why the spot got this light and who should skate it.',
            },
            hazards: {
              type: 'array',
              items: { type: 'string' },
              description: '2 to 4 short specific hazards or things to check in person.',
            },
            recommendedTricks: {
              type: 'array',
              items: { type: 'string' },
              description: '2 to 3 tricks suited to this spot.',
            },
            coachTip: {
              type: 'string',
              description: 'One short practical safety or setup tip before skating it.',
            },
          },
          required: [
            'skateable',
            'rating',
            'levelLabel',
            'summary',
            'hazards',
            'recommendedTricks',
            'coachTip',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Coach could not check that spot right now. Try again.' });
      return;
    }

    const parsedRaw = parseJsonResponse(rawText);
    if (!parsedRaw) {
      res.status(502).json({ error: 'Spot report got cut off. Try checking again.' });
      return;
    }

    const rawRating = String(parsedRaw.rating ?? 'yellow');
    const rating: 'green' | 'yellow' | 'red' =
      rawRating === 'green' || rawRating === 'red' ? rawRating : 'yellow';

    const defaultLabel =
      rating === 'green'
        ? 'Beginner Friendly'
        : rating === 'red'
          ? 'Pro & Legend Only'
          : 'Intermediate';

    res.json({
      result: {
        skateable: Boolean(parsedRaw.skateable ?? rating !== 'red'),
        rating,
        levelLabel: String(parsedRaw.levelLabel ?? defaultLabel).slice(0, 40),
        summary: String(parsedRaw.summary ?? '').slice(0, 600),
        hazards: Array.isArray(parsedRaw.hazards)
          ? parsedRaw.hazards.slice(0, 5).map((h) => String(h).slice(0, 140))
          : [],
        recommendedTricks: Array.isArray(parsedRaw.recommendedTricks)
          ? parsedRaw.recommendedTricks.slice(0, 4).map((t) => String(t).slice(0, 80))
          : [],
        coachTip: String(parsedRaw.coachTip ?? '').slice(0, 260),
      },
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

// Return JSON 404 for unknown /api/* routes instead of falling through to index.html
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Return friendly JSON errors for malformed or oversized request bodies
app.use(
  (
    err: { type?: string; status?: number },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      res.status(413).json({
        error: 'That clip is too large to send. Try a shorter clip under 15 seconds.',
      });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  }
);

async function startServer() {
  const httpServer = http.createServer(app);
  const enableHmr = process.env.ENABLE_HMR === 'true';

  if (!IS_PROD) {
    if (!enableHmr) {
      // Vite 8 still injects /@vite/client even when server.hmr and server.ws are false,
      // causing unconditional WebSocket attempts and unhandled rejections in proxied previews.
      // Keep style injection, injectQuery, and HMR context APIs intact with zero WebSockets.
      const viteClientShim = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`.trimStart();
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(viteClientShim);
      });
    }

    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        ...(enableHmr
          ? { hmr: { server: httpServer } }
          : { hmr: false, ws: false }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kanzis server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
