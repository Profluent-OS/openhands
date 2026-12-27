import {
  FilesetResolver,
  HandLandmarker,
} from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs';
import { classifyAsl, SUPPORTED_ASL_LABELS, ASL_LESSON } from './sign-classifier.js';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const STABLE_FRAMES = 8;
const MIN_CONFIDENCE = 0.65;
const COOLDOWN_MS = 1200;

const $ = (id) => document.getElementById(id);
const app = window.OpenHandsAccess;

let landmarker = null;
let lastVideoTime = -1;
let stableLabel = null;
let stableCount = 0;
let lastEmitAt = 0;

function setSignStatus(text) {
  $('signStatus').textContent = text;
}

function render(classification) {
  const label = classification.label || '—';
  const confidence = Math.round((classification.confidence || 0) * 100);
  $('signGuess').textContent = label;
  $('signConfidence').textContent = `${confidence}%`;
  $('signMeter').style.width = `${confidence}%`;
  $('signMeter').style.background = confidence >= MIN_CONFIDENCE * 100 ? 'var(--ok)' : 'var(--amber)';

  if (label === 'OPEN') {
    setSignStatus('Open hand detected — not an ASL letter in this set.');
  } else if (classification.label && SUPPORTED_ASL_LABELS.includes(label)) {
    setSignStatus(`${label}: ${ASL_LESSON[label] || 'constrained ASL letter'}`);
  } else if (classification.reason === 'no-hand') {
    setSignStatus('Show one hand to the camera.');
  } else {
    setSignStatus('Hold steady; not confident enough yet.');
  }
}

function maybeEmit(classification) {
  const label = classification.label;
  const usable =
    label &&
    SUPPORTED_ASL_LABELS.includes(label) &&
    classification.confidence >= MIN_CONFIDENCE;

  if (!usable) {
    stableLabel = null;
    stableCount = 0;
    return;
  }

  if (label === stableLabel) {
    stableCount += 1;
  } else {
    stableLabel = label;
    stableCount = 1;
  }

  const now = performance.now();
  if (stableCount >= STABLE_FRAMES && now - lastEmitAt >= COOLDOWN_MS) {
    const input = $('signText');
    input.value = `${input.value}${label}`;
    lastEmitAt = now;
    stableCount = 0;
    setSignStatus(`Added “${label}”. Edit the text, then send.`);
  }
}

function frame() {
  const video = $('localVideo');
  if (landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const result = landmarker.detectForVideo(video, performance.now());
    const classification = classifyAsl(result.landmarks && result.landmarks[0]);
    render(classification);
    maybeEmit(classification);
  }
  requestAnimationFrame(frame);
}

async function startDetection() {
  const button = $('startSign');
  button.disabled = true;
  setSignStatus('Loading hand model…');

  try {
    if (!app || !app.state.joined) {
      setSignStatus('Join a room first so the camera is active.');
      button.disabled = false;
      return;
    }

    const vision = await FilesetResolver.forVisionTasks(WASM_URL);
    landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    setSignStatus('Model ready. Show one hand; hold steady to add a letter.');
    requestAnimationFrame(frame);
  } catch (error) {
    setSignStatus(`Model failed: ${error.message}`);
    button.disabled = false;
  }
}

async function sendSignText() {
  const input = $('signText');
  const text = input.value.trim();
  if (!text) return;
  if (!app || !app.state.joined) {
    setSignStatus('Join a room before sending.');
    return;
  }
  await app.postEvent('message', text);
  input.value = '';
  setSignStatus(`Sent: ${text}`);
}

$('startSign').addEventListener('click', () => {
  startDetection().catch((error) => setSignStatus(error.message));
});
$('sendSignText').addEventListener('click', () => {
  sendSignText().catch((error) => setSignStatus(error.message));
});
$('backspaceSignText').addEventListener('click', () => {
  const input = $('signText');
  input.value = input.value.slice(0, -1);
});
$('clearSignText').addEventListener('click', () => {
  $('signText').value = '';
});
