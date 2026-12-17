const EXTENDED_THRESHOLD = 1.12;
const FOLDED_THRESHOLD = 1.06;
const MARGIN = 0.12;

const FINGERS = [
  { name: 'thumb', tip: 4, pip: 3 },
  { name: 'index', tip: 8, pip: 6 },
  { name: 'middle', tip: 12, pip: 10 },
  { name: 'ring', tip: 16, pip: 14 },
  { name: 'pinky', tip: 20, pip: 18 },
];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function distance3(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z || 0) - (b.z || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function fingerRatios(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return null;
  const wrist = landmarks[0];
  const ratios = {};
  for (const finger of FINGERS) {
    const tipDistance = distance3(landmarks[finger.tip], wrist);
    const jointDistance = distance3(landmarks[finger.pip], wrist);
    ratios[finger.name] = tipDistance / Math.max(jointDistance, 1e-6);
  }
  return ratios;
}

export function classifyAsl(landmarks) {
  const ratios = fingerRatios(landmarks);
  if (!ratios) return { label: null, confidence: 0, reason: 'no-hand' };

  const extended = {};
  for (const finger of FINGERS) {
    extended[finger.name] = ratios[finger.name] > EXTENDED_THRESHOLD;
  }

  const only = (...names) =>
    names.every((name) => extended[name]) &&
    FINGERS.every((finger) => names.includes(finger.name) || !extended[finger.name]);

  let label = null;
  if (only()) label = 'A';
  else if (only('index', 'middle', 'ring', 'pinky')) label = 'B';
  else if (only('index')) label = 'D';
  else if (only('pinky')) label = 'I';
  else if (only('thumb', 'index')) label = 'L';
  else if (only('index', 'middle')) label = 'U';
  else if (only('index', 'middle', 'ring')) label = 'W';
  else if (FINGERS.every((finger) => extended[finger.name])) label = 'OPEN';

  if (!label) return { label: null, confidence: 0, reason: 'unmapped', ratios };

  let marginTotal = 0;
  for (const finger of FINGERS) {
    const ratio = ratios[finger.name];
    if (extended[finger.name]) {
      marginTotal += clamp((ratio - FOLDED_THRESHOLD) / MARGIN, 0, 1);
    } else {
      marginTotal += clamp((EXTENDED_THRESHOLD - ratio) / MARGIN, 0, 1);
    }
  }

  const confidence = Math.round((marginTotal / FINGERS.length) * 100) / 100;
  return { label, confidence, ratios, extended };
}

export const SUPPORTED_ASL_LABELS = ['A', 'B', 'D', 'I', 'L', 'U', 'W'];

export const ASL_LESSON = Object.freeze({
  A: 'closed fist, thumb to side',
  B: 'four fingers up, thumb folded',
  D: 'index up, other fingers closed',
  I: 'pinky up, other fingers closed',
  L: 'thumb and index open, others closed',
  U: 'index and middle up, others closed',
  W: 'index, middle and ring up, others closed',
});
