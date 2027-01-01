export type Sport =
  | 'Skateboard'
  | 'Soccer'
  | 'Basketball'
  | 'Calisthenics'
  | 'Gymnastics'
  | 'Jump Rope'
  | 'Dance'
  | 'Parkour'
  | 'Other';

export type CoachTone = 'encouraging' | 'direct' | 'step-by-step';

export interface ExtractedFrame {
  timestampSec: number;
  dataUrl: string; // data:image/jpeg;base64,...
  base64: string; // raw base64 payload without prefix
  motionScore?: number;
}

export interface PoseLandmarkPoint {
  x: number; // normalized 0..1 relative to frame width
  y: number; // normalized 0..1 relative to frame height
}

export interface PoseFrameData {
  frameIndex: number; // 0-based index into extracted frames
  head?: PoseLandmarkPoint;
  leftShoulder?: PoseLandmarkPoint;
  rightShoulder?: PoseLandmarkPoint;
  leftElbow?: PoseLandmarkPoint;
  rightElbow?: PoseLandmarkPoint;
  leftWrist?: PoseLandmarkPoint;
  rightWrist?: PoseLandmarkPoint;
  leftHip?: PoseLandmarkPoint;
  rightHip?: PoseLandmarkPoint;
  leftKnee?: PoseLandmarkPoint;
  rightKnee?: PoseLandmarkPoint;
  leftAnkle?: PoseLandmarkPoint;
  rightAnkle?: PoseLandmarkPoint;
}

export interface AngleCallout {
  label: string;
  value: string;
  note: string;
}

export interface CoachFix {
  timestamp: string;
  issue: string;
  howToFix: string;
}

export interface CoachFeedback {
  headline: string;
  spokenFeedback: string;
  whatWentWell: string[];
  fixes: CoachFix[];
  nextDrill: string;
  readinessScore: number; // 1-10
  safetyNote: string;
  comparisonNote?: string;
  progressionPlan?: string[];
  angleCallouts?: AngleCallout[];
  peakPose?: PoseFrameData | null;
}

export interface FollowUpMessage {
  id: string;
  role: 'student' | 'coach';
  text: string;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  trickName: string;
  sport: Sport;
  tone: CoachTone;
  note: string;
  durationSec: number;
  thumbnailUrl: string;
  frameTimestamps: number[];
  peakFrameIndex?: number;
  previousSessionId?: string;
  comparedTrickName?: string;
  deepCoaching?: boolean;
  feedback: CoachFeedback;
  followUps: FollowUpMessage[];
  createdAt: string;
}

export interface UserProfile {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  preferredSport: Sport;
}

export interface TrimRange {
  startSec: number;
  endSec: number;
}

export type SpotRating = 'green' | 'yellow' | 'red';

export interface SpotCheckResult {
  skateable: boolean;
  rating: SpotRating;
  levelLabel: string; // e.g. "Beginner Friendly", "Intermediate", "Pro & Legend Only"
  summary: string;
  hazards: string[];
  recommendedTricks: string[];
  coachTip: string;
}

export interface SkateSpot {
  id: string;
  name: string;
  lat: number;
  lng: number;
  description: string;
  surface: string;
  rating: SpotRating;
  levelLabel: string;
  skateable: boolean;
  summary: string;
  hazards: string[];
  recommendedTricks: string[];
  coachTip: string;
  createdAt: string;
}

export type CoachTab = 'coach' | 'feedback' | 'log' | 'map' | 'profile';
