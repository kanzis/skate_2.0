import type { PoseFrameData, PoseLandmarkPoint } from '../types';

interface PoseOverlayProps {
  pose: PoseFrameData;
}

const BONE_CONNECTIONS: Array<[keyof PoseFrameData, keyof PoseFrameData]> = [
  ['head', 'leftShoulder'],
  ['head', 'rightShoulder'],
  ['leftShoulder', 'rightShoulder'],
  ['leftShoulder', 'leftElbow'],
  ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'],
  ['rightElbow', 'rightWrist'],
  ['leftShoulder', 'leftHip'],
  ['rightShoulder', 'rightHip'],
  ['leftHip', 'rightHip'],
  ['leftHip', 'leftKnee'],
  ['leftKnee', 'leftAnkle'],
  ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'],
];

const JOINT_KEYS: Array<keyof PoseFrameData> = [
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
];

function getPoint(pose: PoseFrameData, key: keyof PoseFrameData): PoseLandmarkPoint | null {
  const val = pose[key];
  if (val && typeof val === 'object' && 'x' in val && 'y' in val) {
    return val;
  }
  return null;
}

function calcJointAngle(
  a: PoseLandmarkPoint | null,
  b: PoseLandmarkPoint | null,
  c: PoseLandmarkPoint | null
): number | null {
  if (!a || !b || !c) return null;
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 < 0.02 || mag2 < 0.02) return null;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

export function PoseOverlay({ pose }: PoseOverlayProps) {
  const angleBadges: Array<{ x: number; y: number; text: string }> = [];

  const leftKneeAngle = calcJointAngle(
    getPoint(pose, 'leftHip'),
    getPoint(pose, 'leftKnee'),
    getPoint(pose, 'leftAnkle')
  );
  const lk = getPoint(pose, 'leftKnee');
  if (leftKneeAngle !== null && lk) {
    angleBadges.push({ x: lk.x * 100, y: lk.y * 100, text: `${leftKneeAngle}°` });
  }

  const rightKneeAngle = calcJointAngle(
    getPoint(pose, 'rightHip'),
    getPoint(pose, 'rightKnee'),
    getPoint(pose, 'rightAnkle')
  );
  const rk = getPoint(pose, 'rightKnee');
  if (rightKneeAngle !== null && rk) {
    angleBadges.push({ x: rk.x * 100, y: rk.y * 100, text: `${rightKneeAngle}°` });
  }

  const leftElbowAngle = calcJointAngle(
    getPoint(pose, 'leftShoulder'),
    getPoint(pose, 'leftElbow'),
    getPoint(pose, 'leftWrist')
  );
  const le = getPoint(pose, 'leftElbow');
  if (leftElbowAngle !== null && le) {
    angleBadges.push({ x: le.x * 100, y: le.y * 100, text: `${leftElbowAngle}°` });
  }

  const rightElbowAngle = calcJointAngle(
    getPoint(pose, 'rightShoulder'),
    getPoint(pose, 'rightElbow'),
    getPoint(pose, 'rightWrist')
  );
  const re = getPoint(pose, 'rightElbow');
  if (rightElbowAngle !== null && re) {
    angleBadges.push({ x: re.x * 100, y: re.y * 100, text: `${rightElbowAngle}°` });
  }

  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none"
      aria-hidden="true"
    >
      {/* Subtle dark under-stroke for contrast over any background */}
      {BONE_CONNECTIONS.map(([fromKey, toKey]) => {
        const a = getPoint(pose, fromKey);
        const b = getPoint(pose, toKey);
        if (!a || !b) return null;
        return (
          <line
            key={`bg-${fromKey}-${toKey}`}
            x1={a.x * 100}
            y1={a.y * 100}
            x2={b.x * 100}
            y2={b.y * 100}
            stroke="rgba(7,18,38,0.85)"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        );
      })}

      {/* Luminous green skeleton lines */}
      {BONE_CONNECTIONS.map(([fromKey, toKey]) => {
        const a = getPoint(pose, fromKey);
        const b = getPoint(pose, toKey);
        if (!a || !b) return null;
        return (
          <line
            key={`fg-${fromKey}-${toKey}`}
            x1={a.x * 100}
            y1={a.y * 100}
            x2={b.x * 100}
            y2={b.y * 100}
            stroke="#39FF88"
            strokeWidth={0.85}
            strokeLinecap="round"
          />
        );
      })}

      {/* Joint dots */}
      {JOINT_KEYS.map((key) => {
        const pt = getPoint(pose, key);
        if (!pt) return null;
        const isHead = key === 'head';
        return (
          <circle
            key={key}
            cx={pt.x * 100}
            cy={pt.y * 100}
            r={isHead ? 1.8 : 1.15}
            fill={isHead ? 'rgba(57,255,136,0.22)' : '#FFFFFF'}
            stroke="#39FF88"
            strokeWidth={0.55}
          />
        );
      })}

      {/* Computed knee / elbow angle callouts */}
      {angleBadges.map((badge, i) => {
        const offsetX = badge.x > 78 ? -11 : 2.5;
        const offsetY = Math.max(6, Math.min(94, badge.y));
        return (
          <g key={i}>
            <rect
              x={badge.x + offsetX}
              y={offsetY - 3.6}
              width={9.5}
              height={4.8}
              rx={1.2}
              fill="rgba(7,18,38,0.88)"
              stroke="#39FF88"
              strokeWidth={0.35}
            />
            <text
              x={badge.x + offsetX + 4.75}
              y={offsetY - 0.35}
              textAnchor="middle"
              fill="#39FF88"
              fontSize="2.7"
              fontFamily="IBM Plex Mono, monospace"
              fontWeight="700"
            >
              {badge.text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
